import { imageDistance, jointAngle, midpoint } from "../geometry/angles";
import { LM, SIDE, type Side } from "../pose/landmarks";
import type { Landmark, PoseFrame } from "../pose/types";
import { allVisible, fault, FaultTracker, isVisible, pushHistory, round } from "./common";
import { COMMON_CONFIG, PULLUP_CONFIG, type CommonConfig, type PullupConfig } from "./config";
import type { ActiveFault, AnalysisResult, AngleReading, ExerciseAnalyzer, FaultDef, RepRecord } from "./types";

export type PullupPhase = "SETUP" | "HANG" | "PULL" | "TOP" | "LOWER";

export const PULLUP_FAULTS = {
  chinNotOver: {
    id: "pullup.chin_not_over",
    label: "Cằm chưa qua xà",
    cue: "Kéo cao hơn tới khi cằm vượt qua xà",
    severity: "error",
  },
  noLockout: {
    id: "pullup.no_lockout",
    label: "Chưa duỗi hết tay",
    cue: "Hạ người xuống tới khi tay duỗi thẳng ở cuối mỗi rep",
    severity: "error",
  },
  swing: {
    id: "pullup.swing",
    label: "Đu người",
    cue: "Siết core và mông, giữ thân người không lắc",
    severity: "warn",
  },
  kip: {
    id: "pullup.kip",
    label: "Co gối lấy đà",
    cue: "Không dùng chân hay hông để lấy đà",
    severity: "warn",
  },
  asymmetry: {
    id: "pullup.asymmetry",
    label: "Kéo lệch tay",
    cue: "Kéo đều lực hai tay",
    severity: "warn",
  },
} as const satisfies Record<string, FaultDef>;

const FLASH_MS = 1500;

const armIdx = (s: Side) => [SIDE[s].shoulder, SIDE[s].elbow, SIDE[s].wrist];

/**
 * Estimate chin height (image y, y-down). With a visible face the chin sits
 * roughly one nose→mouth distance below the mouth. Seen from behind, fall back
 * to the ears.
 */
function chinY(im: Landmark[], minVis: number): { y: number; source: string } | null {
  const mouthOk = isVisible(im[LM.MOUTH_LEFT], minVis) && isVisible(im[LM.MOUTH_RIGHT], minVis);
  if (mouthOk && isVisible(im[LM.NOSE], minVis)) {
    const mouth = (im[LM.MOUTH_LEFT].y + im[LM.MOUTH_RIGHT].y) / 2;
    return { y: mouth + Math.max(0, mouth - im[LM.NOSE].y), source: "mouth" };
  }
  const ears = [LM.LEFT_EAR, LM.RIGHT_EAR].filter((i) => isVisible(im[i], minVis));
  if (ears.length) return { y: ears.reduce((s, i) => s + im[i].y, 0) / ears.length, source: "ears" };
  if (isVisible(im[LM.NOSE], minVis)) return { y: im[LM.NOSE].y, source: "nose" };
  return null;
}

export class PullupAnalyzer implements ExerciseAnalyzer {
  readonly id = "pullup" as const;
  private cfg: PullupConfig;
  private common: CommonConfig;
  private tracker: FaultTracker;

  private phase: PullupPhase = "SETUP";
  private reps = 0;
  private partialReps = 0;
  private history: RepRecord[] = [];

  // per-rep state
  private repStart = 0;
  private minElbow = Infinity;
  private maxElbowInLower = 0;
  private reachedTop = false;
  private hipXMin = Infinity;
  private hipXMax = -Infinity;
  private minHipAngle = Infinity;
  private flash: { faults: ActiveFault[]; until: number } | null = null;

  constructor(cfg: Partial<PullupConfig> = {}, common: Partial<CommonConfig> = {}) {
    this.cfg = { ...PULLUP_CONFIG, ...cfg };
    this.common = { ...COMMON_CONFIG, ...common };
    this.tracker = new FaultTracker(this.common.faultMinFrames);
  }

  reset(): void {
    this.phase = "SETUP";
    this.reps = 0;
    this.partialReps = 0;
    this.history = [];
    this.flash = null;
    this.resetRep(0);
    this.tracker.reset();
  }

  private resetRep(t: number) {
    this.repStart = t;
    this.minElbow = Infinity;
    this.maxElbowInLower = 0;
    this.reachedTop = false;
    this.hipXMin = Infinity;
    this.hipXMax = -Infinity;
    this.minHipAngle = Infinity;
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
    const leftOk = allVisible(im, armIdx("left"), minVis);
    const rightOk = allVisible(im, armIdx("right"), minVis);
    const chin = chinY(im, minVis);

    if ((!leftOk && !rightOk) || !chin) {
      this.tracker.clearLive();
      return this.snapshot({
        tracking: false,
        trackingMessage: "Cần thấy rõ đầu, vai, khuỷu tay và cổ tay. Đặt camera thấy được cả thanh xà.",
      });
    }

    // ---- measurements -------------------------------------------------------
    const elbowOf = (s: Side) => jointAngle(w[SIDE[s].shoulder], w[SIDE[s].elbow], w[SIDE[s].wrist]);
    const elbowL = leftOk ? elbowOf("left") : NaN;
    const elbowR = rightOk ? elbowOf("right") : NaN;
    const elbow = leftOk && rightOk ? (elbowL + elbowR) / 2 : leftOk ? elbowL : elbowR;

    const sides: Side[] = [...(leftOk ? (["left"] as const) : []), ...(rightOk ? (["right"] as const) : [])];
    const avgY = (pick: (s: Side) => number) => sides.reduce((sum, s) => sum + im[pick(s)].y, 0) / sides.length;
    const barY = avgY((s) => SIDE[s].wrist);
    const shoulderY = avgY((s) => SIDE[s].shoulder);
    // Hanging from a bar: wrists clearly above the head, not just above the shoulders
    // (arms held out sideways would otherwise pass).
    const hanging = barY < chin.y - (shoulderY - chin.y);
    const chinOver = chin.y < barY - this.cfg.chinOverBarMargin;

    const hipsOk = allVisible(im, [LM.LEFT_HIP, LM.RIGHT_HIP], minVis);
    const hipMidI = midpoint(im[LM.LEFT_HIP], im[LM.RIGHT_HIP]);
    const torsoLenI = imageDistance(midpoint(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER]), hipMidI, aspect);

    const hipAngleOf = (s: Side) =>
      allVisible(im, [SIDE[s].shoulder, SIDE[s].hip, SIDE[s].knee], minVis)
        ? jointAngle(w[SIDE[s].shoulder], w[SIDE[s].hip], w[SIDE[s].knee])
        : NaN;
    const hipAngles = [hipAngleOf("left"), hipAngleOf("right")].filter(Number.isFinite);
    const hipAngle = hipAngles.length ? Math.min(...hipAngles) : NaN;

    // ---- state machine -------------------------------------------------------
    let finished: RepRecord | null = null;
    const startRep = () => {
      this.resetRep(t);
      this.phase = "PULL";
    };

    switch (this.phase) {
      case "SETUP":
        if (hanging && elbow >= this.cfg.hangAngle) this.phase = "HANG";
        break;
      case "HANG":
        if (elbow < this.cfg.pullStartAngle) startRep();
        break;
      case "PULL":
        if (chinOver) {
          this.reachedTop = true;
          this.phase = "TOP";
        } else if (elbow > this.minElbow + this.cfg.reboundDeg) {
          this.phase = "LOWER"; // gave up before reaching the bar
          this.maxElbowInLower = elbow;
        }
        break;
      case "TOP":
        if (!chinOver) {
          this.phase = "LOWER";
          this.maxElbowInLower = elbow;
        }
        break;
      case "LOWER":
        this.maxElbowInLower = Math.max(this.maxElbowInLower, elbow);
        if (elbow >= this.cfg.hangAngle) {
          finished = this.finishRep(t, true);
          this.phase = "HANG";
        } else if (elbow < this.maxElbowInLower - this.cfg.reboundDeg) {
          // Started the next pull without straightening the arms.
          finished = this.finishRep(t, false);
          startRep();
        }
        break;
    }

    const inRep = this.phase === "PULL" || this.phase === "TOP" || this.phase === "LOWER";
    if (inRep) {
      this.minElbow = Math.min(this.minElbow, elbow);
      if (hipsOk) {
        this.hipXMin = Math.min(this.hipXMin, hipMidI.x * aspect);
        this.hipXMax = Math.max(this.hipXMax, hipMidI.x * aspect);
      }
      if (Number.isFinite(hipAngle)) this.minHipAngle = Math.min(this.minHipAngle, hipAngle);
    }
    const hipSwing = torsoLenI > 0 && this.hipXMax > this.hipXMin ? (this.hipXMax - this.hipXMin) / torsoLenI : 0;

    // ---- faults --------------------------------------------------------------
    const detected: ActiveFault[] = [];
    if (inRep) {
      if (hipSwing > this.cfg.maxHipSwing) {
        detected.push(fault(PULLUP_FAULTS.swing, [LM.LEFT_HIP, LM.RIGHT_HIP]));
      }
      if (hipAngle < this.cfg.minHipAngle) {
        detected.push(fault(PULLUP_FAULTS.kip, [LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_KNEE, LM.RIGHT_KNEE]));
      }
      if (leftOk && rightOk && elbow < 150 && Math.abs(elbowL - elbowR) > this.cfg.asymmetryDeg) {
        detected.push(fault(PULLUP_FAULTS.asymmetry, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW]));
      }
      if (this.phase === "LOWER" && !this.reachedTop) {
        detected.push(fault(PULLUP_FAULTS.chinNotOver, [LM.NOSE]));
      }
    }
    const live = this.tracker.frame(detected);

    if (finished) {
      this.flash = {
        faults: finished.faults.map((f) => fault(f, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW])),
        until: t + FLASH_MS,
      };
    }
    const flashing = this.flash && t <= this.flash.until ? this.flash.faults : [];
    const liveFaults = [...live, ...flashing.filter((f) => !live.some((l) => l.id === f.id))];

    // ---- output --------------------------------------------------------------
    const angles: AngleReading[] = [];
    if (leftOk) angles.push({ key: "elbowL", label: "Khuỷu trái", value: elbowL, joint: LM.LEFT_ELBOW });
    if (rightOk) angles.push({ key: "elbowR", label: "Khuỷu phải", value: elbowR, joint: LM.RIGHT_ELBOW });
    if (Number.isFinite(hipAngle)) angles.push({ key: "hip", label: "Hông", value: hipAngle, joint: LM.LEFT_HIP });

    return this.snapshot({
      angles,
      liveFaults,
      debug: {
        elbow: round(elbow),
        minElbow: round(this.minElbow),
        hanging,
        chinOver,
        chinSource: chin.source,
        "chinY - barY": round(chin.y - barY, 3),
        reachedTop: this.reachedTop,
        hipSwing: round(hipSwing, 2),
        hipAngle: round(hipAngle),
      },
    });
  }

  private finishRep(t: number, lockedOut: boolean): RepRecord {
    if (!this.reachedTop) this.tracker.addRepFault(PULLUP_FAULTS.chinNotOver);
    if (!lockedOut) this.tracker.addRepFault(PULLUP_FAULTS.noLockout);
    const faults = this.tracker.takeRepFaults();
    const counted = this.reachedTop;
    if (counted) this.reps++;
    else this.partialReps++;
    const rec: RepRecord = {
      index: this.reps + this.partialReps,
      counted,
      durationMs: t - this.repStart,
      faults,
      metrics: {
        minElbow: round(this.minElbow),
        minHipAngle: Number.isFinite(this.minHipAngle) ? round(this.minHipAngle) : NaN,
      },
    };
    this.history = pushHistory(this.history, rec, this.common.historyLimit);
    return rec;
  }
}
