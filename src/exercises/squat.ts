import { angleFromVertical, imageDistance, imageDx, jointAngle, midpoint, signedFppa } from "../geometry/angles";
import { LM, SIDE, type Side } from "../pose/landmarks";
import type { PoseFrame } from "../pose/types";
import { baseContext, framesFor, levelFrame } from "./calibrate";
import {
  allVisible,
  failsOf,
  fault,
  FaultTracker,
  HiddenTurn,
  hiddenTurnVerdict,
  judge,
  meanVisibility,
  notApplicable,
  pushHistory,
  round,
  SustainedMax,
  uncertain,
  ViewTracker,
  worstVerdict,
} from "./common";
import { COMMON_CONFIG, SQUAT_CONFIG, type CommonConfig, type SquatConfig } from "./config";
import type {
  ActiveFault,
  AnalysisResult,
  AngleReading,
  CameraView,
  ClipContext,
  ClipScene,
  ExerciseAnalyzer,
  FaultDef,
  FaultVerdict,
  RepRecord,
} from "./types";

export type SquatPhase = "SETUP" | "TOP" | "DESCENT" | "BOTTOM" | "ASCENT";

export const SQUAT_FAULTS = {
  shallow: {
    id: "squat.shallow",
    label: "Chưa đủ sâu",
    cue: "Hạ hông thấp hơn, tới khi nếp hông xuống dưới đỉnh gối",
    severity: "error",
  },
  noLockout: {
    id: "squat.no_lockout",
    label: "Chưa đứng thẳng hẳn",
    cue: "Duỗi hết gối và hông ở đỉnh trước khi xuống rep tiếp",
    severity: "warn",
  },
  torsoLean: {
    id: "squat.torso_lean",
    label: "Thân đổ hơn cẳng chân",
    cue: "Giữ ngực mở, thân song song với cẳng chân",
    severity: "warn",
  },
  valgus: {
    id: "squat.knee_valgus",
    label: "Có dấu hiệu gối chụm",
    cue: "Đẩy gối ra ngoài theo hướng mũi chân",
    severity: "warn",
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

const mean2 = (pts: { x: number; y: number }[]) => ({
  x: pts.reduce((a, p) => a + p.x, 0) / pts.length,
  y: pts.reduce((a, p) => a + p.y, 0) / pts.length,
});

/** Per-rep measurements, reset when a new rep starts. */
class RepStats {
  minKnee = Infinity;
  maxKneeInAscent = 0;
  reachedDepth = false;
  /** Side view: (hip.y − knee.y) / thigh length; ≥ 0 = hip below knee. */
  hipBelowKnee: SustainedMax;
  kneeFlexion: SustainedMax;
  torsoMinusShin: SustainedMax;
  heelRise: SustainedMax;
  heelFrames = 0;
  heelVisibleFrames = 0;
  valgusFppa: SustainedMax;
  kneeDiff: SustainedMax;

  constructor(
    readonly start: number,
    n: number,
  ) {
    this.hipBelowKnee = new SustainedMax(n);
    this.kneeFlexion = new SustainedMax(n);
    this.torsoMinusShin = new SustainedMax(n);
    this.heelRise = new SustainedMax(n);
    this.valgusFppa = new SustainedMax(n);
    this.kneeDiff = new SustainedMax(n);
  }
}

/** After a rep ends, watch the top position until the next rep (or a short hold) to judge lockout. */
interface PendingLockout {
  repIndex: number;
  since: number;
  knee: SustainedMax;
  hip: SustainedMax;
  view: CameraView;
}

export class SquatAnalyzer implements ExerciseAnalyzer {
  readonly id = "squat" as const;
  private cfg: SquatConfig;
  private common: CommonConfig;
  private tracker: FaultTracker;
  private viewTracker: ViewTracker;
  /** The bottom of a rep may happen while someone passes in front. */
  private turn = new HiddenTurn();

  private phase: SquatPhase = "SETUP";
  private reps = 0;
  private partialReps = 0;
  private history: RepRecord[] = [];
  private rep: RepStats;
  private pending: PendingLockout | null = null;
  private lastT = 0;
  private lastView: CameraView = "front";
  /** Set by prepare() (offline): view, side facing the camera, camera roll and frame rate of the clip. */
  private ctx: ClipContext | null = null;
  /**
   * Poses from a fitted 3D body model (ClipScene.bodyModel): their depth is real,
   * so the checks that look along the body's side (depth, torso lean, lockout)
   * are judged from any camera angle, on the 3D joints.
   */
  private bodyModel = false;
  /** Frames a per-rep extreme / live fault must last (from the frame rate once known). */
  private minFrames: number;

  // standing baselines, learned at the top
  private heelBaseline: number | null = null;
  private fppaBaseline: Record<Side, number | null> = { left: null, right: null };

  private flash: { faults: ActiveFault[]; until: number } | null = null;

  constructor(cfg: Partial<SquatConfig> = {}, common: Partial<CommonConfig> = {}) {
    this.cfg = { ...SQUAT_CONFIG, ...cfg };
    this.common = { ...COMMON_CONFIG, ...common };
    this.minFrames = this.common.faultMinFrames;
    this.tracker = new FaultTracker(this.minFrames);
    this.viewTracker = new ViewTracker(this.cfg.frontMaxYaw, this.cfg.sideMinYaw);
    this.rep = this.newRep(0);
  }

  prepare(frames: ReadonlyArray<PoseFrame | null>, scene?: ClipScene): ClipContext {
    const minVis = this.common.minVisibility;
    this.bodyModel = !!scene?.bodyModel;
    this.ctx = baseContext(frames, {
      frontMaxYaw: this.cfg.frontMaxYaw,
      sideMinYaw: this.cfg.sideMinYaw,
      joints: legIdx,
      // Standing straight: ankles → shoulders is close to vertical.
      upright: (f) => {
        const { image: im, world: w } = f;
        const legs = (["left", "right"] as const).filter((s) => allVisible(im, legIdx(s), minVis));
        if (!legs.length) return null;
        const knee = legs.reduce((a, s) => a + jointAngle(w[SIDE[s].hip], w[SIDE[s].knee], w[SIDE[s].ankle]), 0) / legs.length;
        if (!(knee >= this.cfg.standAngle)) return null;
        const ankles = [LM.LEFT_ANKLE, LM.RIGHT_ANKLE].filter((i) => im[i].visibility >= minVis).map((i) => im[i]);
        const shoulders = [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER].filter((i) => im[i].visibility >= minVis).map((i) => im[i]);
        return ankles.length && shoulders.length ? { bottom: mean2(ankles), top: mean2(shoulders) } : null;
      },
    });
    this.minFrames = framesFor(this.common.sustainMs, this.ctx.frameMs);
    this.tracker = new FaultTracker(this.minFrames);
    this.rep = this.newRep(0);
    return this.ctx;
  }

  finish(): RepRecord[] {
    this.resolveLockout();
    // Clip ended on the way up: the bottom was seen, so the rep is closed with it.
    // Standing up was not seen — lockout can't be judged. (Ended still going down: not a rep yet.)
    if (this.phase === "ASCENT") {
      const rec = this.finishRep(this.lastT, this.lastView);
      const lockout =
        this.sagittal(this.lastView) ? uncertain(SQUAT_FAULTS.noLockout, "low_quality") : notApplicable(SQUAT_FAULTS.noLockout, "wrong_view");
      const verdicts = [...rec.verdicts, lockout];
      this.history = this.history.map((r) => (r === rec ? { ...rec, verdicts, faults: failsOf(verdicts) } : r));
      this.phase = "TOP";
    }
    return this.history;
  }

  reset(): void {
    this.phase = "SETUP";
    this.reps = 0;
    this.partialReps = 0;
    this.history = [];
    this.heelBaseline = null;
    this.fppaBaseline = { left: null, right: null };
    this.flash = null;
    this.pending = null;
    this.lastT = 0;
    this.lastView = "front";
    this.ctx = null;
    this.bodyModel = false;
    this.minFrames = this.common.faultMinFrames;
    this.tracker = new FaultTracker(this.minFrames);
    this.rep = this.newRep(0);
    this.viewTracker.reset();
    this.turn.reset();
  }

  private newRep(t: number) {
    return new RepStats(t, this.minFrames);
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

  update(input: PoseFrame | null, info: { hidden?: boolean } = {}): AnalysisResult {
    if (!input) {
      if (info.hidden) this.turn.hide(this.phase === "DESCENT" || this.phase === "BOTTOM" || this.phase === "ASCENT");
      this.tracker.clearLive();
      return this.snapshot({ tracking: false, trackingMessage: "Không phát hiện người trong khung hình" });
    }
    // A rolled camera tilts "down" in the image: level the frame first (offline, when the roll is known).
    const frame = this.ctx ? levelFrame(input, this.ctx.rollDeg) : input;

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
    // Offline the view is fixed for the clip; frame by frame it is tracked.
    const view = this.ctx ? this.ctx.view : this.viewTracker.update(frame);
    this.lastT = frame.timestamp;
    this.lastView = view;
    const kneeOf = (s: Side) => jointAngle(w[SIDE[s].hip], w[SIDE[s].knee], w[SIDE[s].ankle]);
    const kneeL = leftOk ? kneeOf("left") : NaN;
    const kneeR = rightOk ? kneeOf("right") : NaN;

    const preferred = this.ctx?.primarySide;
    const primary: Side =
      leftOk && rightOk
        ? preferred ?? (meanVisibility(im, legIdx("left")) >= meanVisibility(im, legIdx("right")) ? "left" : "right")
        : leftOk
          ? "left"
          : "right";
    const P = SIDE[primary];
    // Both legs averaged even side-on: on noisy poses that halves the jitter that
    // could fake a rep; whether the far leg's guessed pose is worse is for the eval set to show.
    const knee = leftOk && rightOk ? (kneeL + kneeR) / 2 : leftOk ? kneeL : kneeR;
    const kneeFlexion = 180 - knee;

    const shoulderMidW = midpoint(w[LM.LEFT_SHOULDER], w[LM.RIGHT_SHOULDER]);
    const hipMidW = midpoint(w[LM.LEFT_HIP], w[LM.RIGHT_HIP]);
    const torsoLean = angleFromVertical(hipMidW, shoulderMidW);
    const shinLean = angleFromVertical(w[P.ankle], w[P.knee]);
    const torsoMinusShin = torsoLean - shinLean;
    const hipAngle = jointAngle(w[P.shoulder], w[P.hip], w[P.knee]);

    // Depth: hip joint centre vs knee joint centre, in thigh lengths (y points down).
    // Side view: in the picture. A 3D body model seen from elsewhere: on its 3D joints, both legs averaged.
    const hipBelowKnee = (() => {
      if (view === "side") {
        const thighI = imageDistance(im[P.hip], im[P.knee], aspect);
        return thighI > 0 ? (im[P.hip].y - im[P.knee].y) / thighI : NaN;
      }
      if (!this.bodyModel) return NaN;
      const legs = (["left", "right"] as const).filter((s) => (s === "left" ? leftOk : rightOk));
      const per = legs.map((s) => {
        const hip = w[SIDE[s].hip];
        const kn = w[SIDE[s].knee];
        const thigh = Math.hypot(hip.x - kn.x, hip.y - kn.y, hip.z - kn.z);
        return thigh > 0 ? (hip.y - kn.y) / thigh : NaN;
      });
      return per.length ? per.reduce((a, v) => a + v, 0) / per.length : NaN;
    })();
    const sagittal = this.sagittal(view);

    // Heel rise in shin lengths: positive = heel higher than toes.
    const heelVisible = allVisible(im, [P.heel, P.foot], minVis);
    const heelRise = (() => {
      if (!heelVisible) return NaN;
      const shin = imageDistance(im[P.knee], im[P.ankle], aspect);
      return shin > 0 ? (im[P.foot].y - im[P.heel].y) / shin : NaN;
    })();

    // Front view: per-leg FPPA (2D), relative to the standing baseline.
    const midX = (im[LM.LEFT_HIP].x + im[LM.RIGHT_HIP].x) / 2;
    const fppaOf = (s: Side) =>
      (s === "left" ? leftOk : rightOk) ? signedFppa(im[SIDE[s].hip], im[SIDE[s].knee], im[SIDE[s].ankle], midX, aspect) : NaN;
    const fppa = { left: fppaOf("left"), right: fppaOf("right") };
    const fppaIncrease = Math.max(
      ...(["left", "right"] as const).map((s) => {
        const base = this.fppaBaseline[s];
        return base === null || !Number.isFinite(fppa[s]) ? -Infinity : fppa[s] - base;
      }),
    );
    const [winLo, winHi] = this.cfg.valgusKneeWindow;
    const inValgusWindow = knee >= winLo && knee <= winHi;

    const kneeWidthRatio =
      leftOk && rightOk
        ? imageDx(im[LM.LEFT_KNEE], im[LM.RIGHT_KNEE], aspect) /
          Math.max(imageDx(im[LM.LEFT_ANKLE], im[LM.RIGHT_ANKLE], aspect), 1e-6)
        : NaN;

    // ---- state machine -------------------------------------------------------
    let finished: RepRecord | null = null;
    let lockoutResolved: FaultVerdict | null = null;
    this.turn.see(t);
    switch (this.phase) {
      case "SETUP":
        if (knee >= this.cfg.standAngle) this.phase = "TOP";
        break;
      case "TOP":
        if (knee < this.cfg.descentStartAngle) {
          lockoutResolved = this.resolveLockout();
          // Seen first right after being hidden: the descent started while hidden.
          this.rep = this.newRep(this.turn.resumedFrom ?? t);
          this.turn.newRep();
          this.phase = "DESCENT";
        }
        break;
      case "DESCENT":
      case "BOTTOM":
        if (knee > this.rep.minKnee + this.cfg.reboundDeg) {
          this.phase = "ASCENT";
          this.rep.maxKneeInAscent = knee;
        }
        break;
      case "ASCENT":
        this.rep.maxKneeInAscent = Math.max(this.rep.maxKneeInAscent, knee);
        if (knee >= this.cfg.standAngle) {
          finished = this.finishRep(t, view);
          this.pending = {
            repIndex: finished.index,
            since: t,
            knee: new SustainedMax(this.minFrames),
            hip: new SustainedMax(this.minFrames),
            view,
          };
          this.phase = "TOP";
        } else if (knee < this.rep.maxKneeInAscent - this.cfg.reboundDeg) {
          this.phase = "DESCENT"; // went back down without standing up — same rep
        }
        break;
    }

    const inRep = this.phase === "DESCENT" || this.phase === "BOTTOM" || this.phase === "ASCENT";
    const r = this.rep;
    if (inRep) {
      r.minKnee = Math.min(r.minKnee, knee);
      this.turn.push(knee);
      r.kneeFlexion.push(kneeFlexion);
      r.torsoMinusShin.push(torsoMinusShin);
      if (sagittal) r.hipBelowKnee.push(hipBelowKnee);
      r.heelFrames++;
      if (heelVisible) r.heelVisibleFrames++;
      if (this.heelBaseline !== null) r.heelRise.push(heelRise - this.heelBaseline);
      r.valgusFppa.push(inValgusWindow ? fppaIncrease : NaN);
      r.kneeDiff.push(leftOk && rightOk && knee < 130 ? Math.abs(kneeL - kneeR) : NaN);

      const deepNow =
        sagittal && Number.isFinite(hipBelowKnee)
          ? hipBelowKnee >= this.cfg.depthHipBelowKnee
          : kneeFlexion >= this.cfg.depthKneeFlexion;
      if (deepNow) r.reachedDepth = true;
      if (this.phase !== "ASCENT") this.phase = r.reachedDepth ? "BOTTOM" : "DESCENT";
    }

    // Standing: learn baselines and watch the lockout of the rep that just ended.
    if (this.phase === "TOP") {
      if (Number.isFinite(heelRise)) {
        this.heelBaseline = this.heelBaseline === null ? heelRise : this.heelBaseline * 0.9 + heelRise * 0.1;
      }
      for (const s of ["left", "right"] as const) {
        const base = this.fppaBaseline[s];
        if (Number.isFinite(fppa[s])) this.fppaBaseline[s] = base === null ? fppa[s] : base * 0.9 + fppa[s] * 0.1;
      }
      if (this.pending) {
        this.pending.knee.push(knee);
        this.pending.hip.push(hipAngle);
        if (t - this.pending.since >= this.cfg.lockoutHoldMs) lockoutResolved = this.resolveLockout();
      }
    }

    // ---- live faults (only clear-cut ones, beyond the uncertainty band) ------
    const c = this.cfg;
    const detected: ActiveFault[] = [];
    if (inRep) {
      if (sagittal && torsoMinusShin > c.maxTorsoMinusShin + c.torsoAllowance[c.barPosition] + c.torsoBand) {
        detected.push(fault(SQUAT_FAULTS.torsoLean, [P.shoulder, P.hip, P.knee, P.ankle]));
      }
      if (view === "front" && inValgusWindow && fppaIncrease > c.valgusFppaIncrease + c.valgusBand) {
        detected.push(fault(SQUAT_FAULTS.valgus, [LM.LEFT_KNEE, LM.RIGHT_KNEE]));
      }
      if (view === "side" && this.heelBaseline !== null && heelRise - this.heelBaseline > c.heelLiftDelta + c.heelLiftBand) {
        detected.push(fault(SQUAT_FAULTS.heelLift, [P.heel, P.foot]));
      }
      if (view === "front" && leftOk && rightOk && knee < 130 && Math.abs(kneeL - kneeR) > c.asymmetryDeg + c.asymmetryBand) {
        detected.push(fault(SQUAT_FAULTS.asymmetry, [LM.LEFT_KNEE, LM.RIGHT_KNEE]));
      }
      if (this.phase === "ASCENT" && !this.turn.atGap && this.depthVerdict(view).status === "fail") {
        detected.push(fault(SQUAT_FAULTS.shallow, [P.hip, P.knee]));
      }
    }
    const live = this.tracker.frame(detected);

    const flashNow: ActiveFault[] = [];
    if (finished) flashNow.push(...finished.faults.map((f) => fault(f, [P.hip, P.knee])));
    if (lockoutResolved?.status === "fail") flashNow.push(fault(lockoutResolved.fault, [P.hip, P.knee]));
    if (flashNow.length) this.flash = { faults: flashNow, until: t + FLASH_MS };
    const flashing = this.flash && t <= this.flash.until ? this.flash.faults : [];
    const liveFaults = [...live, ...flashing.filter((f) => !live.some((l) => l.id === f.id))];

    // ---- output --------------------------------------------------------------
    const angles: AngleReading[] = [];
    if (leftOk) angles.push({ key: "kneeL", label: "Gối trái", value: kneeL, joint: LM.LEFT_KNEE });
    if (rightOk) angles.push({ key: "kneeR", label: "Gối phải", value: kneeR, joint: LM.RIGHT_KNEE });
    angles.push({ key: "hip", label: "Hông", value: hipAngle, joint: P.hip });
    angles.push({ key: "torso", label: "Thân nghiêng", value: torsoLean, joint: P.shoulder });
    if (sagittal) angles.push({ key: "torsoVsShin", label: "Thân − cẳng chân", value: torsoMinusShin, joint: P.hip });

    return this.snapshot({
      angles,
      liveFaults,
      view,
      debug: {
        knee: round(knee),
        minKnee: round(r.minKnee),
        reachedDepth: r.reachedDepth,
        hipBelowKnee: round(hipBelowKnee, 3),
        torsoLean: round(torsoLean),
        shinLean: round(shinLean),
        torsoMinusShin: round(torsoMinusShin),
        viewYaw: round(this.ctx ? this.ctx.yaw : this.viewTracker.yaw),
        rollDeg: this.ctx ? round(this.ctx.rollDeg) : "—",
        fppaL: round(fppa.left),
        fppaR: round(fppa.right),
        fppaIncrease: Number.isFinite(fppaIncrease) ? round(fppaIncrease) : "—",
        kneeWidthRatio: round(kneeWidthRatio, 2),
        heelRise: round(heelRise, 3),
        heelBaseline: this.heelBaseline === null ? "—" : round(this.heelBaseline, 3),
        lockoutPending: this.pending !== null,
        primarySide: primary,
      },
    });
  }

  /** Side view, or any view on a 3D body model: the checks that look along the body's side apply. */
  private sagittal(view: CameraView): boolean {
    return view === "side" || this.bodyModel;
  }

  /** Depth: hip-vs-knee decides in side view (any view on a 3D body model); knee flexion is the fallback elsewhere. */
  private depthVerdict(view: CameraView): FaultVerdict {
    const r = this.rep;
    const c = this.cfg;
    if (this.sagittal(view) && Number.isFinite(r.hipBelowKnee.value)) {
      return judge(SQUAT_FAULTS.shallow, r.hipBelowKnee.value, c.depthHipBelowKnee, c.depthHipBelowKneeBand, false);
    }
    return judge(SQUAT_FAULTS.shallow, r.kneeFlexion.value, c.depthKneeFlexion, c.depthKneeFlexionBand, false);
  }

  private repVerdicts(view: CameraView): FaultVerdict[] {
    const r = this.rep;
    const c = this.cfg;
    const F = SQUAT_FAULTS;
    const side = view === "side";
    const front = view === "front";

    const heel = !side
      ? notApplicable(F.heelLift, "wrong_view")
      : r.heelFrames === 0 || r.heelVisibleFrames / r.heelFrames < c.minVisibleFraction
        ? uncertain(F.heelLift, "occluded")
        : judge(F.heelLift, r.heelRise.value, c.heelLiftDelta, c.heelLiftBand, true);

    // The lowest point may have been while hidden: we can't say it was too shallow.
    const depth = this.turn.atGap ? hiddenTurnVerdict(this.depthVerdict(view)) : this.depthVerdict(view);
    return [
      depth,
      this.sagittal(view)
        ? judge(F.torsoLean, r.torsoMinusShin.value, c.maxTorsoMinusShin + c.torsoAllowance[c.barPosition], c.torsoBand, true)
        : notApplicable(F.torsoLean, "wrong_view"),
      heel,
      front ? judge(F.valgus, r.valgusFppa.value, c.valgusFppaIncrease, c.valgusBand, true) : notApplicable(F.valgus, "wrong_view"),
      front ? judge(F.asymmetry, r.kneeDiff.value, c.asymmetryDeg, c.asymmetryBand, true) : notApplicable(F.asymmetry, "wrong_view"),
    ];
  }

  private finishRep(t: number, view: CameraView): RepRecord {
    const seenDeep = this.rep.minKnee <= this.cfg.partialMaxAngle;
    const hiddenBottom = !seenDeep && this.turn.atGap && this.rep.minKnee <= this.cfg.hiddenBottomMaxKnee;
    const counted = seenDeep || hiddenBottom;
    const verdicts = this.repVerdicts(view);
    if (counted) this.reps++;
    else this.partialReps++;
    const r = this.rep;
    const rec: RepRecord = {
      index: this.reps + this.partialReps,
      counted,
      startMs: r.start,
      durationMs: t - r.start,
      faults: failsOf(verdicts),
      verdicts,
      metrics: {
        minKnee: round(r.minKnee),
        maxKneeFlexion: round(r.kneeFlexion.value),
        hipBelowKnee: round(r.hipBelowKnee.value, 3),
        maxTorsoMinusShin: round(r.torsoMinusShin.value),
        valgusFppa: round(r.valgusFppa.value),
        ...(hiddenBottom ? { bottomHidden: 1 } : {}),
      },
    };
    this.history = pushHistory(this.history, rec, this.common.historyLimit);
    return rec;
  }

  /** Judge how fully the user stood up after the last rep and attach it to that rep. */
  private resolveLockout(): FaultVerdict | null {
    const p = this.pending;
    this.pending = null;
    if (!p) return null;
    const c = this.cfg;
    let v: FaultVerdict;
    if (!this.sagittal(p.view)) {
      // Knee/hip extension mostly happens along the camera axis from the front (and partly from a diagonal).
      v = notApplicable(SQUAT_FAULTS.noLockout, "wrong_view");
    } else if (!Number.isFinite(p.knee.value) || !Number.isFinite(p.hip.value)) {
      v = uncertain(SQUAT_FAULTS.noLockout, "low_quality");
    } else {
      v = worstVerdict(
        judge(SQUAT_FAULTS.noLockout, 180 - p.knee.value, c.lockoutKneeFlexion, c.lockoutBand, true),
        judge(SQUAT_FAULTS.noLockout, 180 - p.hip.value, c.lockoutHipFlexion, c.lockoutBand, true),
      );
    }
    this.history = this.history.map((rec) => {
      if (rec.index !== p.repIndex) return rec;
      const verdicts = [...rec.verdicts, v];
      return { ...rec, verdicts, faults: failsOf(verdicts) };
    });
    return v;
  }
}
