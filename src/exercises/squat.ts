import { angleFromVertical, imageDistance, imageDx, jointAngle, midpoint } from "../geometry/angles";
import { LM, SIDE, type Side } from "../pose/landmarks";
import type { PoseFrame } from "../pose/types";
import { allVisible, fault, FaultTracker, meanVisibility, pushHistory, round } from "./common";
import { COMMON_CONFIG, SQUAT_CONFIG, type CommonConfig, type SquatConfig } from "./config";
import type { ActiveFault, AnalysisResult, AngleReading, ExerciseAnalyzer, FaultDef, RepRecord } from "./types";

export type SquatPhase = "SETUP" | "TOP" | "DESCENT" | "BOTTOM" | "ASCENT";

export const SQUAT_FAULTS = {
  shallow: {
    id: "squat.shallow",
    label: "Chưa đủ sâu",
    cue: "Hạ hông thấp hơn, tới khi đùi song song sàn",
    severity: "error",
  },
  torsoLean: {
    id: "squat.torso_lean",
    label: "Gập người quá nhiều",
    cue: "Giữ ngực mở, lưng thẳng hơn",
    severity: "warn",
  },
  valgus: {
    id: "squat.knee_valgus",
    label: "Gối chụm vào",
    cue: "Đẩy gối ra ngoài theo hướng mũi chân",
    severity: "error",
  },
  heelLift: {
    id: "squat.heel_lift",
    label: "Nhấc gót",
    cue: "Giữ cả bàn chân, nhất là gót, bám sàn",
    severity: "warn",
  },
  asymmetry: {
    id: "squat.asymmetry",
    label: "Lệch trái/phải",
    cue: "Dồn lực đều lên hai chân",
    severity: "warn",
  },
} as const satisfies Record<string, FaultDef>;

const FLASH_MS = 1500;

const legIdx = (s: Side) => [SIDE[s].hip, SIDE[s].knee, SIDE[s].ankle];

export class SquatAnalyzer implements ExerciseAnalyzer {
  readonly id = "squat" as const;
  private cfg: SquatConfig;
  private common: CommonConfig;
  private tracker: FaultTracker;

  private phase: SquatPhase = "SETUP";
  private reps = 0;
  private partialReps = 0;
  private history: RepRecord[] = [];

  // per-rep state
  private repStart = 0;
  private minKnee = Infinity;
  private maxKneeInAscent = 0;
  private reachedDepth = false;
  private maxLean = 0;
  private heelBaseline: number | null = null;
  private flash: { faults: ActiveFault[]; until: number } | null = null;

  constructor(cfg: Partial<SquatConfig> = {}, common: Partial<CommonConfig> = {}) {
    this.cfg = { ...SQUAT_CONFIG, ...cfg };
    this.common = { ...COMMON_CONFIG, ...common };
    this.tracker = new FaultTracker(this.common.faultMinFrames);
  }

  reset(): void {
    this.phase = "SETUP";
    this.reps = 0;
    this.partialReps = 0;
    this.history = [];
    this.heelBaseline = null;
    this.flash = null;
    this.resetRep(0);
    this.tracker.reset();
  }

  private resetRep(t: number) {
    this.repStart = t;
    this.minKnee = Infinity;
    this.maxKneeInAscent = 0;
    this.reachedDepth = false;
    this.maxLean = 0;
  }

  private snapshot(partial: Partial<AnalysisResult>): AnalysisResult {
    return {
      exercise: this.id,
      phase: this.phase,
      reps: this.reps,
      partialReps: this.partialReps,
      angles: [],
      liveFaults: [],
      history: this.history,
      tracking: true,
      debug: {},
      ...partial,
    };
  }

  update(frame: PoseFrame | null): AnalysisResult {
    if (!frame) {
      this.tracker.clearLive();
      return this.snapshot({ tracking: false, trackingMessage: "Không phát hiện người trong khung hình" });
    }

    const { image: im, world: w, aspect, timestamp: t } = frame;
    const minVis = this.common.minVisibility;
    const leftOk = allVisible(im, legIdx("left"), minVis);
    const rightOk = allVisible(im, legIdx("right"), minVis);

    if (!leftOk && !rightOk) {
      this.tracker.clearLive();
      return this.snapshot({
        tracking: false,
        trackingMessage: "Cần thấy rõ hông, gối và cổ chân. Hãy lùi ra xa camera.",
      });
    }

    // ---- measurements -------------------------------------------------------
    const kneeOf = (s: Side) => jointAngle(w[SIDE[s].hip], w[SIDE[s].knee], w[SIDE[s].ankle]);
    const kneeL = leftOk ? kneeOf("left") : NaN;
    const kneeR = rightOk ? kneeOf("right") : NaN;
    const knee = leftOk && rightOk ? (kneeL + kneeR) / 2 : leftOk ? kneeL : kneeR;

    const primary: Side =
      leftOk && rightOk
        ? meanVisibility(im, legIdx("left")) >= meanVisibility(im, legIdx("right"))
          ? "left"
          : "right"
        : leftOk
          ? "left"
          : "right";
    const P = SIDE[primary];

    const shoulderMidW = midpoint(w[LM.LEFT_SHOULDER], w[LM.RIGHT_SHOULDER]);
    const hipMidW = midpoint(w[LM.LEFT_HIP], w[LM.RIGHT_HIP]);
    const torsoLean = angleFromVertical(hipMidW, shoulderMidW);
    const hipAngle = jointAngle(w[P.shoulder], w[P.hip], w[P.knee]);

    const shoulderMidI = midpoint(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER]);
    const hipMidI = midpoint(im[LM.LEFT_HIP], im[LM.RIGHT_HIP]);
    const torsoLenI = imageDistance(shoulderMidI, hipMidI, aspect);
    const viewRatio = torsoLenI > 0 ? imageDx(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER], aspect) / torsoLenI : 0;
    const view: "front" | "side" = viewRatio > this.cfg.frontViewRatio ? "front" : "side";

    const hipBelowKnee = im[P.hip].y >= im[P.knee].y - this.cfg.hipBelowKneeTolerance;

    // Heel rise in shin lengths: positive = heel higher than toes.
    const heelRise = (() => {
      if (!allVisible(im, [P.heel, P.foot], minVis)) return NaN;
      const shin = imageDistance(im[P.knee], im[P.ankle], aspect);
      return shin > 0 ? (im[P.foot].y - im[P.heel].y) / shin : NaN;
    })();

    const kneeWidthRatio =
      leftOk && rightOk
        ? imageDx(im[LM.LEFT_KNEE], im[LM.RIGHT_KNEE], aspect) /
          Math.max(imageDx(im[LM.LEFT_ANKLE], im[LM.RIGHT_ANKLE], aspect), 1e-6)
        : NaN;

    // ---- state machine -------------------------------------------------------
    let finished: RepRecord | null = null;
    switch (this.phase) {
      case "SETUP":
        if (knee >= this.cfg.standAngle) this.phase = "TOP";
        break;
      case "TOP":
        if (knee < this.cfg.descentStartAngle) {
          this.resetRep(t);
          this.tracker.takeRepFaults();
          this.phase = "DESCENT";
        }
        break;
      case "DESCENT":
      case "BOTTOM":
        if (knee > this.minKnee + this.cfg.reboundDeg) {
          this.phase = "ASCENT";
          this.maxKneeInAscent = knee;
        }
        break;
      case "ASCENT":
        this.maxKneeInAscent = Math.max(this.maxKneeInAscent, knee);
        if (knee >= this.cfg.standAngle) {
          finished = this.finishRep(t);
          this.phase = "TOP";
        } else if (knee < this.maxKneeInAscent - this.cfg.reboundDeg) {
          this.phase = "DESCENT"; // went back down without standing up — same rep
        }
        break;
    }

    const inRep = this.phase === "DESCENT" || this.phase === "BOTTOM" || this.phase === "ASCENT";
    if (inRep) {
      this.minKnee = Math.min(this.minKnee, knee);
      this.maxLean = Math.max(this.maxLean, torsoLean);
      if (knee <= this.cfg.depthAngle || (view === "side" && hipBelowKnee)) this.reachedDepth = true;
      if (this.phase !== "ASCENT") this.phase = this.reachedDepth ? "BOTTOM" : "DESCENT";
    }

    // Learn how the foot looks while standing so heel lift is relative to it.
    if (this.phase === "TOP" && Number.isFinite(heelRise)) {
      this.heelBaseline = this.heelBaseline === null ? heelRise : this.heelBaseline * 0.9 + heelRise * 0.1;
    }

    // ---- faults --------------------------------------------------------------
    const detected: ActiveFault[] = [];
    if (inRep) {
      if (torsoLean > this.cfg.maxTorsoLean) {
        detected.push(fault(SQUAT_FAULTS.torsoLean, [P.shoulder, P.hip]));
      }
      if (view === "front" && knee < 140 && kneeWidthRatio < this.cfg.valgusRatio) {
        detected.push(fault(SQUAT_FAULTS.valgus, [LM.LEFT_KNEE, LM.RIGHT_KNEE]));
      }
      if (this.heelBaseline !== null && heelRise - this.heelBaseline > this.cfg.heelLiftDelta) {
        detected.push(fault(SQUAT_FAULTS.heelLift, [P.heel, P.foot]));
      }
      if (view === "front" && leftOk && rightOk && knee < 130 && Math.abs(kneeL - kneeR) > this.cfg.asymmetryDeg) {
        detected.push(fault(SQUAT_FAULTS.asymmetry, [LM.LEFT_KNEE, LM.RIGHT_KNEE]));
      }
      if (this.phase === "ASCENT" && !this.reachedDepth) {
        detected.push(fault(SQUAT_FAULTS.shallow, [P.hip, P.knee]));
      }
    }
    const live = this.tracker.frame(detected);

    if (finished) {
      this.flash = { faults: finished.faults.map((f) => fault(f, [P.hip, P.knee])), until: t + FLASH_MS };
    }
    const flashing = this.flash && t <= this.flash.until ? this.flash.faults : [];
    const liveFaults = [...live, ...flashing.filter((f) => !live.some((l) => l.id === f.id))];

    // ---- output --------------------------------------------------------------
    const angles: AngleReading[] = [];
    if (leftOk) angles.push({ key: "kneeL", label: "Gối trái", value: kneeL, joint: LM.LEFT_KNEE });
    if (rightOk) angles.push({ key: "kneeR", label: "Gối phải", value: kneeR, joint: LM.RIGHT_KNEE });
    angles.push({ key: "hip", label: "Hông", value: hipAngle, joint: P.hip });
    angles.push({ key: "torso", label: "Thân nghiêng", value: torsoLean, joint: P.shoulder });

    return this.snapshot({
      angles,
      liveFaults,
      view,
      debug: {
        knee: round(knee),
        minKnee: round(this.minKnee),
        reachedDepth: this.reachedDepth,
        hipBelowKnee,
        torsoLean: round(torsoLean),
        viewRatio: round(viewRatio, 2),
        kneeWidthRatio: round(kneeWidthRatio, 2),
        heelRise: round(heelRise, 3),
        heelBaseline: this.heelBaseline === null ? "—" : round(this.heelBaseline, 3),
        primarySide: primary,
      },
    });
  }

  private finishRep(t: number): RepRecord {
    const counted = this.minKnee <= this.cfg.partialMaxAngle;
    if (!this.reachedDepth) this.tracker.addRepFault(SQUAT_FAULTS.shallow);
    const faults = this.tracker.takeRepFaults();
    if (counted) this.reps++;
    else this.partialReps++;
    const rec: RepRecord = {
      index: this.reps + this.partialReps,
      counted,
      durationMs: t - this.repStart,
      faults,
      metrics: { minKnee: round(this.minKnee), maxTorsoLean: round(this.maxLean) },
    };
    this.history = pushHistory(this.history, rec, this.common.historyLimit);
    return rec;
  }
}
