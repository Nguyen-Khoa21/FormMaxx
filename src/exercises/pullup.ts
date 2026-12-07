import { imageDistance, jointAngle, midpoint } from "../geometry/angles";
import { LM, SIDE, type Side } from "../pose/landmarks";
import type { Landmark, PoseFrame } from "../pose/types";
import {
  allVisible,
  failsOf,
  fault,
  FaultTracker,
  HiddenTurn,
  hiddenTurnVerdict,
  isVisible,
  judge,
  notApplicable,
  pushHistory,
  round,
  softenVerdict,
  SustainedMax,
  uncertain,
  ViewTracker,
} from "./common";
import { COMMON_CONFIG, PULLUP_CONFIG, type CommonConfig, type PullupConfig } from "./config";
import type {
  ActiveFault,
  AnalysisResult,
  AngleReading,
  CameraView,
  ExerciseAnalyzer,
  FaultDef,
  FaultVerdict,
  RepRecord,
} from "./types";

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
    severity: "error",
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
 * to the ears (a rough proxy — it sits above the real chin).
 */
function chinY(im: Landmark[], minVis: number): { y: number; source: "mouth" | "ears" | "nose" } | null {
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

/** Per-rep measurements, reset when a new pull starts. */
class RepStats {
  minElbow = Infinity;
  maxElbowInLower = 0;
  /** When the arms last got straighter while lowering. */
  maxElbowAt = 0;
  reachedTop = false;
  hipXMin = Infinity;
  hipXMax = -Infinity;
  /** Hip horizontal travel so far, in torso lengths. */
  hipSwing = 0;
  /** (barY − chinY): > 0 = chin above the bar. */
  chinAboveBar: SustainedMax;
  /** Negated hip angle, so the sustained max is the sustained minimum hip angle. */
  negHipAngle: SustainedMax;
  elbowDiff: SustainedMax;
  frames = 0;
  mouthFrames = 0;

  constructor(
    readonly start: number,
    n: number,
  ) {
    this.chinAboveBar = new SustainedMax(n);
    this.negHipAngle = new SustainedMax(n);
    this.elbowDiff = new SustainedMax(n);
  }
}

/** After a full-range rep, watch the dead hang until the next pull (or a short hold) to judge lockout. */
interface PendingLockout {
  repIndex: number;
  since: number;
  elbow: SustainedMax;
  wristVisSum: number;
  frames: number;
}

export class PullupAnalyzer implements ExerciseAnalyzer {
  readonly id = "pullup" as const;
  private cfg: PullupConfig;
  private common: CommonConfig;
  private tracker: FaultTracker;
  private viewTracker: ViewTracker;
  /** The top of a rep may happen while someone passes in front. */
  private turn = new HiddenTurn();

  private phase: PullupPhase = "SETUP";
  private reps = 0;
  private partialReps = 0;
  private history: RepRecord[] = [];
  private rep: RepStats;
  private pending: PendingLockout | null = null;
  /** Consecutive frames seen hanging while in SETUP. */
  private setupHangFrames = 0;
  /** Straightest elbow seen since the current hang began. */
  private hangMaxElbow = 0;
  private lastT = 0;
  private lastView: CameraView = "front";
  private lastElbow = NaN;
  /** Consecutive frames with the hands down by the body (athlete let go of the bar). */
  private offBarFrames = 0;
  /** Straightest elbow seen while hanging anywhere in the set — what this camera + pose model can show as "straight". */
  private bestHang: SustainedMax;
  private flash: { faults: ActiveFault[]; until: number } | null = null;

  constructor(cfg: Partial<PullupConfig> = {}, common: Partial<CommonConfig> = {}) {
    this.cfg = { ...PULLUP_CONFIG, ...cfg };
    this.common = { ...COMMON_CONFIG, ...common };
    this.tracker = new FaultTracker(this.common.faultMinFrames);
    this.viewTracker = new ViewTracker(this.cfg.frontMaxYaw, this.cfg.sideMinYaw);
    this.rep = this.newRep(0);
    this.bestHang = new SustainedMax(this.common.faultMinFrames);
  }

  finish(): RepRecord[] {
    // A rep still going when the clip ends is closed with what was seen of it.
    this.closeOpenRep();
    this.phase = "HANG";
    this.resolveLockout();
    this.excuseUnreachableLockout();
    return this.history;
  }

  /**
   * Close a rep that is cut short (clip ended, athlete let go of the bar) with
   * what was seen of it, if it got to the top. Lockout: from the straightest the arms got while
   * lowering — unless they were still straightening when it was cut.
   */
  private closeOpenRep(): RepRecord | null {
    const c = this.cfg;
    if (this.phase === "LOWER") {
      const v = judge(PULLUP_FAULTS.noLockout, 180 - this.rep.maxElbowInLower, c.lockoutElbowFlexion, c.lockoutBand, true);
      // Cut while the arms were still opening up: the lockout may have come right after.
      const stillStraightening = this.lastElbow >= this.rep.maxElbowInLower - 3 && this.lastT - this.rep.maxElbowAt < c.lockoutHoldMs;
      return this.finishRep(this.lastT, this.lastView, v.status === "fail" && stillStraightening ? uncertain(PULLUP_FAULTS.noLockout, "low_quality", v.measured) : v);
    }
    if (this.phase === "TOP") return this.finishRep(this.lastT, this.lastView, uncertain(PULLUP_FAULTS.noLockout, "low_quality"));
    // A pull cut off before the top: we can't tell how far it would have gone — not a rep, not a partial.
    return null;
  }

  /**
   * If even the straightest hang of the whole set does not read as locked out,
   * this camera angle + pose model cannot show straight arms (MediaPipe often
   * tops out near 150° on a real dead hang): a "not locked out" there is not
   * evidence, so it becomes "uncertain".
   */
  private excuseUnreachableLockout(): void {
    const c = this.cfg;
    const best = this.bestHang.value;
    if (!Number.isFinite(best)) return;
    if (judge(PULLUP_FAULTS.noLockout, 180 - best, c.lockoutElbowFlexion, c.lockoutBand, true).status === "pass") return;
    this.history = this.history.map((rec) => {
      if (!rec.verdicts.some((v) => v.fault.id === PULLUP_FAULTS.noLockout.id && v.status === "fail")) return rec;
      const verdicts = rec.verdicts.map((v) =>
        v.fault.id === PULLUP_FAULTS.noLockout.id && v.status === "fail" ? { ...v, status: "uncertain" as const, reason: "low_quality" as const } : v,
      );
      return { ...rec, verdicts, faults: failsOf(verdicts), metrics: { ...rec.metrics, bestHangElbow: round(best) } };
    });
  }

  reset(): void {
    this.phase = "SETUP";
    this.reps = 0;
    this.partialReps = 0;
    this.history = [];
    this.flash = null;
    this.pending = null;
    this.setupHangFrames = 0;
    this.hangMaxElbow = 0;
    this.lastT = 0;
    this.lastView = "front";
    this.lastElbow = NaN;
    this.offBarFrames = 0;
    this.bestHang.reset();
    this.rep = this.newRep(0);
    this.tracker.reset();
    this.viewTracker.reset();
    this.turn.reset();
  }

  private newRep(t: number) {
    return new RepStats(t, this.common.faultMinFrames);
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

  update(frame: PoseFrame | null, info: { hidden?: boolean } = {}): AnalysisResult {
    if (!frame) {
      if (info.hidden) this.turn.hide(this.phase === "PULL" || this.phase === "TOP" || this.phase === "LOWER");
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
    const view = this.viewTracker.update(frame);
    this.lastT = t;
    this.lastView = view;
    const elbowOf = (s: Side) => jointAngle(w[SIDE[s].shoulder], w[SIDE[s].elbow], w[SIDE[s].wrist]);
    const elbowL = leftOk ? elbowOf("left") : NaN;
    const elbowR = rightOk ? elbowOf("right") : NaN;
    const elbow = leftOk && rightOk ? (elbowL + elbowR) / 2 : leftOk ? elbowL : elbowR;

    const sides: Side[] = [...(leftOk ? (["left"] as const) : []), ...(rightOk ? (["right"] as const) : [])];
    const avgY = (pick: (s: Side) => number) => sides.reduce((sum, s) => sum + im[pick(s)].y, 0) / sides.length;
    // No marked bar yet (docs/technical-plan.md §4.4): the bar is guessed from the wrists.
    const barY = avgY((s) => SIDE[s].wrist);
    const shoulderY = avgY((s) => SIDE[s].shoulder);
    // Hanging from a bar: wrists clearly above the head, not just above the shoulders
    // (arms held out sideways would otherwise pass).
    const hanging = barY < chin.y - (shoulderY - chin.y);
    // Hands down by the body: wrists below the middle of the torso (never true on the bar, even at the top).
    const hipYs = sides.map((s) => SIDE[s].hip).filter((i) => isVisible(im[i], minVis));
    const offBar = hipYs.length > 0 && barY > shoulderY + 0.5 * (hipYs.reduce((sum, i) => sum + im[i].y, 0) / hipYs.length - shoulderY);
    this.offBarFrames = offBar ? this.offBarFrames + 1 : 0;
    const chinAboveBar = barY - chin.y;
    const chinOver = chinAboveBar > this.cfg.chinOverBarMargin;
    const wristVis = (im[LM.LEFT_WRIST].visibility + im[LM.RIGHT_WRIST].visibility) / 2;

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
    let lockoutResolved: FaultVerdict | null = null;
    this.turn.see(t);
    // Seen first right after the athlete was hidden: the pull started while hidden.
    const startAt = this.turn.resumedFrom ?? t;
    const startRep = () => {
      this.rep = this.newRep(startAt);
      this.turn.newRep();
      this.phase = "PULL";
    };

    this.bestHang.push(hanging ? elbow : NaN);
    if (this.offBarFrames >= this.common.faultMinFrames && this.phase !== "SETUP") {
      // Let go of the bar: whatever rep was going ends here, and a new set starts from SETUP.
      finished = this.closeOpenRep();
      lockoutResolved = this.resolveLockout();
      this.phase = "SETUP";
      this.setupHangFrames = 0;
      this.hangMaxElbow = 0;
    }

    switch (this.phase) {
      case "SETUP":
        // Counting must not hinge on a form threshold: a set filmed from mid-hang, or a pose
        // model that under-reads straight arms (MediaPipe often tops out near 150°), still starts.
        // How straight the arms got is judged separately (lockout verdict).
        this.setupHangFrames = hanging ? this.setupHangFrames + 1 : 0;
        this.hangMaxElbow = hanging ? Math.max(this.hangMaxElbow, elbow) : 0;
        if (this.setupHangFrames >= this.common.faultMinFrames) this.phase = "HANG";
        break;
      case "HANG":
        this.hangMaxElbow = Math.max(this.hangMaxElbow, elbow);
        // A pull starts once the elbows bend clearly from this hang, whatever angle it reads as —
        // with the hands still up on the bar (bending the arms after letting go is not a pull).
        if (hanging && elbow < Math.min(this.cfg.pullStartAngle, this.hangMaxElbow - this.cfg.pullStartDrop)) {
          lockoutResolved = this.resolveLockout();
          startRep();
        }
        break;
      case "PULL":
        if (chinOver) {
          this.rep.reachedTop = true;
          this.phase = "TOP";
        } else if (elbow > this.rep.minElbow + this.cfg.reboundDeg) {
          this.phase = "LOWER"; // gave up before reaching the bar
          this.rep.maxElbowInLower = elbow;
          this.rep.maxElbowAt = t;
        }
        break;
      case "TOP":
        if (!chinOver) {
          this.phase = "LOWER";
          this.rep.maxElbowInLower = elbow;
          this.rep.maxElbowAt = t;
        }
        break;
      case "LOWER":
        if (elbow > this.rep.maxElbowInLower + 1) this.rep.maxElbowAt = t;
        this.rep.maxElbowInLower = Math.max(this.rep.maxElbowInLower, elbow);
        if (elbow >= this.cfg.hangAngle) {
          finished = this.finishRep(t, view, null);
          this.pending = {
            repIndex: finished.index,
            since: t,
            elbow: new SustainedMax(this.common.faultMinFrames),
            wristVisSum: 0,
            frames: 0,
          };
          this.phase = "HANG";
          this.hangMaxElbow = elbow;
        } else if (elbow < this.rep.maxElbowInLower - this.cfg.reboundDeg) {
          // Started the next pull without straightening the arms.
          const lockout = judge(
            PULLUP_FAULTS.noLockout,
            180 - this.rep.maxElbowInLower,
            this.cfg.lockoutElbowFlexion,
            this.cfg.lockoutBand,
            true,
          );
          finished = this.finishRep(startAt, view, lockout);
          startRep();
        }
        break;
    }

    this.lastElbow = elbow;
    const inRep = this.phase === "PULL" || this.phase === "TOP" || this.phase === "LOWER";
    const r = this.rep;
    if (inRep) {
      r.minElbow = Math.min(r.minElbow, elbow);
      this.turn.push(elbow);
      if (hipsOk) {
        r.hipXMin = Math.min(r.hipXMin, hipMidI.x * aspect);
        r.hipXMax = Math.max(r.hipXMax, hipMidI.x * aspect);
      }
      r.chinAboveBar.push(chinAboveBar);
      r.negHipAngle.push(-hipAngle);
      r.elbowDiff.push(leftOk && rightOk && elbow < 150 ? Math.abs(elbowL - elbowR) : NaN);
      r.frames++;
      if (chin.source === "mouth") r.mouthFrames++;
    }
    const hipSwing = torsoLenI > 0 && r.hipXMax > r.hipXMin ? (r.hipXMax - r.hipXMin) / torsoLenI : 0;
    if (inRep) r.hipSwing = hipSwing;

    if (this.phase === "HANG" && this.pending) {
      this.pending.elbow.push(elbow);
      this.pending.wristVisSum += wristVis;
      this.pending.frames++;
      if (t - this.pending.since >= this.cfg.lockoutHoldMs) lockoutResolved = this.resolveLockout();
    }

    // ---- live faults (only clear-cut ones, beyond the uncertainty band) ------
    const c = this.cfg;
    const strict = c.mode === "strict";
    const detected: ActiveFault[] = [];
    if (inRep) {
      if (strict && view === "side" && hipSwing > c.maxHipSwing + c.swingBand) {
        detected.push(fault(PULLUP_FAULTS.swing, [LM.LEFT_HIP, LM.RIGHT_HIP]));
      }
      if (strict && view === "side" && hipAngle < c.minHipAngle - c.kipBand) {
        detected.push(fault(PULLUP_FAULTS.kip, [LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_KNEE, LM.RIGHT_KNEE]));
      }
      if (view === "front" && leftOk && rightOk && elbow < 150 && Math.abs(elbowL - elbowR) > c.asymmetryDeg + c.asymmetryBand) {
        detected.push(fault(PULLUP_FAULTS.asymmetry, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW]));
      }
      if (this.phase === "LOWER" && !r.reachedTop && !this.turn.atGap) {
        detected.push(fault(PULLUP_FAULTS.chinNotOver, [LM.NOSE]));
      }
    }
    const live = this.tracker.frame(detected);

    const flashNow: ActiveFault[] = [];
    if (finished) flashNow.push(...finished.faults.map((f) => fault(f, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW])));
    if (lockoutResolved?.status === "fail") flashNow.push(fault(lockoutResolved.fault, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW]));
    if (flashNow.length) this.flash = { faults: flashNow, until: t + FLASH_MS };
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
      view,
      debug: {
        mode: c.mode,
        elbow: round(elbow),
        minElbow: round(r.minElbow),
        hanging,
        chinOver,
        chinSource: chin.source,
        barSource: "wrists",
        "chinY - barY": round(chin.y - barY, 3),
        reachedTop: r.reachedTop,
        hipSwing: round(hipSwing, 2),
        hipAngle: round(hipAngle),
        viewYaw: round(this.viewTracker.yaw),
        wristVis: round(wristVis, 2),
        lockoutPending: this.pending !== null,
      },
    });
  }

  private repVerdicts(view: CameraView, hipSwing: number): FaultVerdict[] {
    const r = this.rep;
    const c = this.cfg;
    const F = PULLUP_FAULTS;
    const strict = c.mode === "strict";

    let chin = judge(F.chinNotOver, r.chinAboveBar.value, c.chinOverBarMargin, c.chinBand, false);
    chin = softenVerdict(chin, c.barFromWristsConfidence);
    // Ears / nose are a rough chin proxy (filmed from behind): trust it less.
    if (r.frames > 0 && r.mouthFrames / r.frames < 0.5) chin = softenVerdict(chin, 0.6);
    if (this.topHidden()) chin = hiddenTurnVerdict(chin);

    const momentum = (def: FaultDef, measured: () => FaultVerdict) =>
      !strict ? notApplicable(def, "mode_disabled") : view !== "side" ? notApplicable(def, "wrong_view") : measured();

    return [
      chin,
      momentum(F.kip, () => judge(F.kip, -r.negHipAngle.value, c.minHipAngle, c.kipBand, false)),
      momentum(F.swing, () => judge(F.swing, hipSwing, c.maxHipSwing, c.swingBand, true)),
      view === "front"
        ? judge(F.asymmetry, r.elbowDiff.value, c.asymmetryDeg, c.asymmetryBand, true)
        : notApplicable(F.asymmetry, "wrong_view"),
    ];
  }

  /** `lockout`: known now (arms never straightened), or null = judged later from the dead hang. */
  private finishRep(t: number, view: CameraView, lockout: FaultVerdict | null): RepRecord {
    const r = this.rep;
    const hipSwing = r.hipSwing;
    const verdicts = [...this.repVerdicts(view, hipSwing), ...(lockout ? [lockout] : [])];
    const hiddenTop = this.topHidden();
    const counted = r.reachedTop || hiddenTop;
    if (counted) this.reps++;
    else this.partialReps++;
    const rec: RepRecord = {
      index: this.reps + this.partialReps,
      counted,
      startMs: r.start,
      durationMs: t - r.start,
      faults: failsOf(verdicts),
      verdicts,
      metrics: {
        minElbow: round(r.minElbow),
        chinAboveBar: round(r.chinAboveBar.value, 3),
        minHipAngle: round(-r.negHipAngle.value),
        hipSwing: round(hipSwing, 2),
        ...(hiddenTop ? { topHidden: 1 } : {}),
      },
    };
    this.history = pushHistory(this.history, rec, this.common.historyLimit);
    return rec;
  }

  /**
   * Top not seen, but the athlete was seen closest to it right before or after
   * being hidden (and already well up): the top most likely happened while hidden.
   */
  private topHidden(): boolean {
    return !this.rep.reachedTop && this.turn.atGap && this.rep.minElbow <= this.cfg.hiddenTopMaxElbow;
  }

  /** Judge the dead hang after the last full rep and attach it to that rep. */
  private resolveLockout(): FaultVerdict | null {
    const p = this.pending;
    this.pending = null;
    if (!p) return null;
    const c = this.cfg;
    let v: FaultVerdict;
    if (p.frames === 0 || !Number.isFinite(p.elbow.value)) v = uncertain(PULLUP_FAULTS.noLockout, "low_quality");
    else if (p.wristVisSum / p.frames < c.lockoutMinWristVisibility) v = uncertain(PULLUP_FAULTS.noLockout, "occluded", 180 - p.elbow.value);
    else v = judge(PULLUP_FAULTS.noLockout, 180 - p.elbow.value, c.lockoutElbowFlexion, c.lockoutBand, true);
    this.history = this.history.map((rec) => {
      if (rec.index !== p.repIndex) return rec;
      const verdicts = [...rec.verdicts, v];
      return { ...rec, verdicts, faults: failsOf(verdicts) };
    });
    return v;
  }
}
