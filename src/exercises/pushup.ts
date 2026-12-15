import { jointAngle } from "../geometry/angles";
import { LM, SIDE, type Side } from "../pose/landmarks";
import type { Landmark, PoseFrame } from "../pose/types";
import { baseContext, clipView, framesFor, levelFrame } from "./calibrate";
import {
  allVisible,
  failsOf,
  fault,
  FaultTracker,
  HiddenTurn,
  hiddenTurnVerdict,
  isVisible,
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
import { COMMON_CONFIG, PUSHUP_CONFIG, type CommonConfig, type PushupConfig } from "./config";
import { handElevationDeg, kneeLift, measurePushup, type PushupMeasures, type V } from "./pushupGeometry";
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

export type PushupPhase = "SETUP" | "TOP" | "DESCENT" | "BOTTOM" | "ASCENT";

export const PUSHUP_FAULTS = {
  shallow: {
    id: "pushup.shallow",
    label: "Chưa đủ sâu",
    cue: "Hạ ngực thấp hơn: tới khi khuỷu tay vuông góc (hoặc ngực gần chạm sàn)",
    severity: "error",
  },
  noLockout: {
    id: "pushup.no_lockout",
    label: "Chưa duỗi thẳng tay",
    cue: "Duỗi hết khuỷu tay ở đỉnh trước khi xuống rep tiếp",
    severity: "error",
  },
  hipSag: {
    id: "pushup.hip_sag",
    label: "Võng hông",
    cue: "Siết bụng và mông, giữ người thẳng một đường từ vai tới gót",
    severity: "error",
  },
  hipPike: {
    id: "pushup.hip_pike",
    label: "Đẩy hông lên cao",
    cue: "Hạ hông xuống cho thẳng hàng với vai và gót",
    severity: "warn",
  },
  head: {
    id: "pushup.head",
    label: "Đầu cúi / ngửa",
    cue: "Giữ cổ thẳng hàng với thân, mắt nhìn sàn hơi trước tay",
    severity: "warn",
  },
  hipLag: {
    id: "pushup.hip_lag",
    label: "Hông lên sau ngực",
    cue: "Đẩy cả người lên cùng lúc, siết bụng để hông lên cùng ngực",
    severity: "warn",
  },
  asymmetry: {
    id: "pushup.asymmetry",
    label: "Lệch trái/phải",
    cue: "Đẩy đều hai tay",
    severity: "warn",
  },
} as const satisfies Record<string, FaultDef>;

/** Names of the variants as the app shows them (for the variant warning). */
export const PUSHUP_VARIANT_LABELS = {
  standard: "Tiêu chuẩn",
  knee: "Chống gối",
  incline: "Tay trên ghế",
} as const;

const FLASH_MS = 1500;

const armIdx = (s: Side) => [SIDE[s].shoulder, SIDE[s].elbow, SIDE[s].wrist];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const elbowOf = (w: Landmark[], s: Side) => jointAngle(w[SIDE[s].shoulder], w[SIDE[s].elbow], w[SIDE[s].wrist]);

/** Per-rep measurements, reset when a new rep starts. */
class RepStats {
  minElbow = Infinity;
  maxElbowInAscent = 0;
  reachedDepth = false;
  frames = 0;
  bodyFrames = 0;
  headFrames = 0;
  armFrames = 0;
  bothArmsFrames = 0;
  elbowFlexion: SustainedMax;
  upperArm: SustainedMax;
  /** Negated: the sustained minimum of shoulder-above-hands. */
  shoulderLow: SustainedMax;
  sag: SustainedMax;
  pike: SustainedMax;
  headDrop: SustainedMax;
  headCrane: SustainedMax;
  armDiff: SustainedMax;
  /** (elbow, hip offset) of every frame, for the hip lag after the rep. */
  track: { elbow: number; hip: number }[] = [];

  constructor(
    readonly start: number,
    n: number,
  ) {
    this.elbowFlexion = new SustainedMax(n);
    this.upperArm = new SustainedMax(n);
    this.shoulderLow = new SustainedMax(n);
    this.sag = new SustainedMax(n);
    this.pike = new SustainedMax(n);
    this.headDrop = new SustainedMax(n);
    this.headCrane = new SustainedMax(n);
    this.armDiff = new SustainedMax(n);
  }
}

/** After a rep ends, watch the top until the next rep (or a short hold) to judge lockout. */
interface PendingLockout {
  repIndex: number;
  since: number;
  elbow: SustainedMax;
}

/** The body points one frame gives, in the frame the measures are taken in. */
interface BodyPoints {
  shoulder: V | null;
  elbow: V | null;
  wrist: V | null;
  hip: V | null;
  knee: V | null;
  ankle: V | null;
  toe: V | null;
  ear: V | null;
  lateral: V | null;
}

export class PushupAnalyzer implements ExerciseAnalyzer {
  readonly id = "pushup" as const;
  private cfg: PushupConfig;
  private common: CommonConfig;
  private tracker: FaultTracker;
  private viewTracker: ViewTracker;
  /** The bottom of a rep may happen while someone passes in front. */
  private turn = new HiddenTurn();

  private phase: PushupPhase = "SETUP";
  private reps = 0;
  private partialReps = 0;
  private history: RepRecord[] = [];
  private rep: RepStats;
  private pending: PendingLockout | null = null;
  private lastT = 0;
  private lastView: CameraView = "side";
  private ctx: ClipContext | null = null;
  private minFrames: number;
  /** Poses from a fitted 3D body model: depth is real, so the body-line checks work from any angle. */
  private bodyModel = false;
  /** Steady L − R elbow reading at the top of the clip (prepare), removed before comparing the arms. */
  private topOffset = 0;
  private topOffsetFrames = 0;
  /** Highest the shoulders were above the hands in this stay at the top (image, torso-free units). */
  private topHeight = NaN;
  /** Straightest the arms got at the top over the set (lockout excuse, MediaPipe). */
  private bestTop: SustainedMax;

  private flash: { faults: ActiveFault[]; until: number } | null = null;

  constructor(cfg: Partial<PushupConfig> = {}, common: Partial<CommonConfig> = {}) {
    this.cfg = { ...PUSHUP_CONFIG, ...cfg };
    this.common = { ...COMMON_CONFIG, ...common };
    this.minFrames = this.common.faultMinFrames;
    this.tracker = new FaultTracker(this.minFrames);
    this.viewTracker = new ViewTracker(this.cfg.frontMaxYaw, this.cfg.sideMinYaw);
    this.bestTop = new SustainedMax(this.minFrames);
    this.rep = this.newRep(0);
  }

  // -------------------------------------------------------------------------
  // Whole clip
  // -------------------------------------------------------------------------

  prepare(frames: ReadonlyArray<PoseFrame | null>, scene: ClipScene = {}): ClipContext {
    const c = this.cfg;
    const minVis = this.common.minVisibility;
    this.bodyModel = !!scene.bodyModel;
    const { view } = clipView(frames, c.frontMaxYaw, c.sideMinYaw);
    const floorEnd = c.variant === "knee" ? [LM.LEFT_KNEE, LM.RIGHT_KNEE] : [LM.LEFT_FOOT_INDEX, LM.RIGHT_FOOT_INDEX];
    const meanOf = (im: Landmark[], idx: number[]) => {
      const seen = idx.filter((i) => isVisible(im[i], minVis)).map((i) => im[i]);
      return seen.length ? { x: seen.reduce((a, p) => a + p.x, 0) / seen.length, y: seen.reduce((a, p) => a + p.y, 0) / seen.length } : null;
    };
    // The camera roll from what is level in the scene: hands → toes side-on (not
    // on a bench: that line rises), the two hands front-on.
    const level =
      view === "side" && c.variant !== "incline"
        ? (f: PoseFrame) => {
            const a = meanOf(f.image, [LM.LEFT_WRIST, LM.RIGHT_WRIST]);
            const b = meanOf(f.image, floorEnd) ?? (c.variant === "knee" ? null : meanOf(f.image, [LM.LEFT_ANKLE, LM.RIGHT_ANKLE]));
            return a && b ? { a, b } : null;
          }
        : view === "front"
          ? (f: PoseFrame) =>
              allVisible(f.image, [LM.LEFT_WRIST, LM.RIGHT_WRIST], minVis) ? { a: f.image[LM.LEFT_WRIST], b: f.image[LM.RIGHT_WRIST] } : null
          : undefined;
    const ctx = baseContext(frames, { frontMaxYaw: c.frontMaxYaw, sideMinYaw: c.sideMinYaw, joints: armIdx, level });
    this.ctx = ctx;
    this.minFrames = framesFor(this.common.sustainMs, ctx.frameMs);
    this.tracker = new FaultTracker(this.minFrames);
    this.bestTop = new SustainedMax(this.minFrames);
    this.rep = this.newRep(0);
    this.measureTop(frames);
    const warning = this.variantCheck(frames);
    if (warning) ctx.variantWarning = warning;
    return ctx;
  }

  /** Frames at the top of the clip: arms within `topOffsetWindow` of the straightest (90th percentile). */
  private topFrames(frames: ReadonlyArray<PoseFrame | null>): { f: PoseFrame; raw: PoseFrame; l: number; r: number; mean: number }[] {
    const minVis = this.common.minVisibility;
    const rows: { f: PoseFrame; raw: PoseFrame; l: number; r: number; mean: number }[] = [];
    for (const raw of frames) {
      if (!raw) continue;
      const f = levelFrame(raw, this.ctx!.rollDeg);
      const okL = allVisible(f.image, armIdx("left"), minVis);
      const okR = allVisible(f.image, armIdx("right"), minVis);
      if (!okL && !okR) continue;
      const l = okL ? elbowOf(f.world, "left") : NaN;
      const r = okR ? elbowOf(f.world, "right") : NaN;
      rows.push({ f, raw, l, r, mean: okL && okR ? (l + r) / 2 : okL ? l : r });
    }
    if (!rows.length) return [];
    const means = rows.map((x) => x.mean).sort((a, b) => a - b);
    const straightest = means[Math.floor(0.9 * (means.length - 1))];
    return rows.filter((x) => x.mean >= Math.max(this.cfg.descentStartAngle, straightest - this.cfg.topOffsetWindow));
  }

  /** The steady L − R elbow difference the pose model reads at the top. */
  private measureTop(frames: ReadonlyArray<PoseFrame | null>) {
    const both = this.topFrames(frames).filter((x) => Number.isFinite(x.l) && Number.isFinite(x.r));
    this.topOffsetFrames = both.length;
    this.topOffset = both.length >= this.minFrames ? median(both.map((x) => x.l - x.r)) : 0;
  }

  /**
   * Does the pose look like the variant the user picked? Knees on the floor or
   * not, hands on the floor or on a bench, from the top frames. Only a warning:
   * the verdicts stay as for the picked variant.
   */
  private variantCheck(frames: ReadonlyArray<PoseFrame | null>): string | null {
    const c = this.cfg;
    const ctx = this.ctx!;
    // A 2D view from the front or a diagonal can't show knee or hand height.
    if (!this.bodyModel && ctx.view !== "side") return null;
    const lifts: number[] = [];
    const rises: number[] = [];
    for (const { f, raw } of this.topFrames(frames)) {
      const p = this.points(f, this.bodyModel);
      // Hand height from the picture as filmed: levelling by the floor line would flatten a bench.
      const pr = this.points(raw, this.bodyModel);
      if (p.wrist && p.toe && p.shoulder && p.knee && p.ankle) {
        lifts.push(kneeLift({ wrist: p.wrist, toe: p.toe, shoulder: p.shoulder, knee: p.knee, ankle: p.ankle, lateral: p.lateral }));
      }
      const foot = c.variant === "knee" ? pr.knee : (pr.toe ?? pr.ankle);
      if (pr.wrist && foot) rises.push(handElevationDeg(pr.wrist, foot));
    }
    const enough = (xs: number[]) => xs.filter(Number.isFinite).length >= this.minFrames;
    const lift = enough(lifts) ? median(lifts.filter(Number.isFinite)) : NaN;
    const rise = enough(rises) ? median(rises.filter(Number.isFinite)) : NaN;
    const L = PUSHUP_VARIANT_LABELS;
    if (c.variant === "incline") {
      if (rise < c.floorMaxDeg) return `Tay có vẻ đặt trên sàn, không trên ghế — hãy chọn biến thể “${L.standard}” hoặc “${L.knee}”.`;
      return null;
    }
    if (rise > c.inclineMinDeg) return `Tay có vẻ đặt cao hơn chân (trên ghế/bục) — hãy chọn biến thể “${L.incline}”.`;
    if (c.variant === "standard" && lift < c.kneeDownMax) return `Có vẻ bạn đang chống gối — hãy chọn biến thể “${L.knee}”.`;
    if (c.variant === "knee" && lift > c.kneeUpMin) return `Có vẻ bạn đang chống mũi chân, không chống gối — hãy chọn biến thể “${L.standard}”.`;
    return null;
  }

  finish(): RepRecord[] {
    this.resolveLockout();
    // Clip ended on the way up: the bottom was seen, the top was not — lockout can't be judged.
    if (this.phase === "ASCENT") {
      this.finishRep(this.lastT, this.lastView, uncertain(PUSHUP_FAULTS.noLockout, "low_quality"));
      this.phase = "TOP";
    }
    this.excuseUnreachableLockout();
    return this.history;
  }

  reset(): void {
    this.phase = "SETUP";
    this.reps = 0;
    this.partialReps = 0;
    this.history = [];
    this.flash = null;
    this.pending = null;
    this.lastT = 0;
    this.lastView = "side";
    this.ctx = null;
    this.bodyModel = false;
    this.topOffset = 0;
    this.topOffsetFrames = 0;
    this.topHeight = NaN;
    this.minFrames = this.common.faultMinFrames;
    this.tracker = new FaultTracker(this.minFrames);
    this.bestTop = new SustainedMax(this.minFrames);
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

  // -------------------------------------------------------------------------
  // Frame by frame
  // -------------------------------------------------------------------------

  /**
   * Body points for the measures. `threeD`: world, left/right averaged (3D body
   * model). Otherwise image points of the side facing the camera (a side view).
   */
  private points(f: PoseFrame, threeD: boolean): BodyPoints {
    const minVis = this.common.minVisibility;
    const { image: im, world: w, aspect } = f;
    const seen = (i: number) => isVisible(im[i], minVis);
    const primary: Side = this.ctx?.primarySide ?? (meanVisibility(im, armIdx("left")) >= meanVisibility(im, armIdx("right")) ? "left" : "right");
    const other: Side = primary === "left" ? "right" : "left";
    const pick = (key: keyof (typeof SIDE)["left"]): V | null => {
      const a = SIDE[primary][key];
      const b = SIDE[other][key];
      if (threeD) {
        const pts = [a, b].filter(seen).map((i) => w[i]);
        if (!pts.length) return null;
        return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length, z: pts.reduce((s, p) => s + p.z, 0) / pts.length };
      }
      const i = seen(a) ? a : seen(b) ? b : -1;
      return i < 0 ? null : { x: im[i].x * aspect, y: im[i].y, z: 0 };
    };
    const lateralOf = (l: number, r: number): V | null =>
      seen(l) && seen(r) ? { x: w[l].x - w[r].x, y: w[l].y - w[r].y, z: w[l].z - w[r].z } : null;
    return {
      shoulder: pick("shoulder"),
      elbow: pick("elbow"),
      wrist: pick("wrist"),
      hip: pick("hip"),
      knee: pick("knee"),
      ankle: pick("ankle"),
      toe: pick("foot") ?? pick("ankle"),
      ear: pick("ear"),
      lateral: threeD ? (lateralOf(LM.LEFT_WRIST, LM.RIGHT_WRIST) ?? lateralOf(LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER)) : null,
    };
  }

  private measure(p: BodyPoints): PushupMeasures {
    const knee = this.cfg.variant === "knee";
    const floorEnd = knee ? p.knee : p.toe;
    if (!p.shoulder || !p.wrist || !floorEnd) {
      return { upperArmDeg: NaN, shoulderAboveHands: NaN, hipOffset: NaN, headDeg: NaN, hipBend: NaN };
    }
    return measurePushup({
      shoulder: p.shoulder,
      wrist: p.wrist,
      floorEnd,
      elbow: p.elbow,
      hip: p.hip,
      anchor: knee ? p.knee : p.ankle,
      ear: p.ear,
      lateral: p.lateral,
    });
  }

  update(input: PoseFrame | null, info: { hidden?: boolean } = {}): AnalysisResult {
    const inRepPhase = () => this.phase === "DESCENT" || this.phase === "BOTTOM" || this.phase === "ASCENT";
    if (!input) {
      if (info.hidden) this.turn.hide(inRepPhase());
      this.tracker.clearLive();
      return this.snapshot({ tracking: false, trackingMessage: "Không phát hiện người trong khung hình" });
    }
    const frame = this.ctx ? levelFrame(input, this.ctx.rollDeg) : input;
    const { image: im, world: w, timestamp: t } = frame;
    const minVis = this.common.minVisibility;
    const leftOk = allVisible(im, armIdx("left"), minVis);
    const rightOk = allVisible(im, armIdx("right"), minVis);
    if (!leftOk && !rightOk) {
      this.tracker.clearLive();
      return this.snapshot({
        tracking: false,
        trackingMessage: "Cần thấy rõ vai, khuỷu và cổ tay. Đặt camera ngang sàn, nhìn ngang người.",
      });
    }

    // ---- measurements -------------------------------------------------------
    const c = this.cfg;
    const view = this.ctx ? this.ctx.view : this.viewTracker.update(frame);
    this.lastT = t;
    this.lastView = view;
    const sagittal = view === "side" || this.bodyModel;
    const elbowL = leftOk ? elbowOf(w, "left") : NaN;
    const elbowR = rightOk ? elbowOf(w, "right") : NaN;
    const elbow = leftOk && rightOk ? (elbowL + elbowR) / 2 : leftOk ? elbowL : elbowR;
    const elbowFlexion = 180 - elbow;

    const pts = this.points(frame, this.bodyModel);
    const m = sagittal ? this.measure(pts) : { upperArmDeg: NaN, shoulderAboveHands: NaN, hipOffset: NaN, headDeg: NaN, hipBend: NaN };
    const bodySeen = Number.isFinite(m.hipOffset);
    const headSeen = Number.isFinite(m.headDeg);

    // Shoulders above the hands in the picture (the rep must bring them down, not just bend the elbows).
    const mean = (idx: number[]) => {
      const ys = idx.filter((i) => isVisible(im[i], minVis)).map((i) => im[i].y);
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : NaN;
    };
    const height = mean([LM.LEFT_WRIST, LM.RIGHT_WRIST]) - mean([LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER]);

    // Arms compared against the steady difference at the top.
    const asymScope = this.asymmetryScope(view);
    const armDiff = leftOk && rightOk && elbow < c.topAngle ? Math.abs(elbowL - elbowR - this.topOffset) : NaN;

    // ---- state machine -------------------------------------------------------
    let finished: RepRecord | null = null;
    let lockoutResolved: FaultVerdict | null = null;
    this.turn.see(t);
    switch (this.phase) {
      case "SETUP":
        if (elbow >= c.topAngle) {
          this.phase = "TOP";
          this.topHeight = height;
        }
        break;
      case "TOP": {
        if (Number.isFinite(height)) this.topHeight = Number.isFinite(this.topHeight) ? Math.max(this.topHeight, height) : height;
        const dropped = !Number.isFinite(height) || !Number.isFinite(this.topHeight) || height <= (1 - c.startDrop) * this.topHeight;
        if (elbow < c.descentStartAngle && dropped) {
          lockoutResolved = this.resolveLockout();
          this.rep = this.newRep(this.turn.resumedFrom ?? t);
          this.turn.newRep();
          this.phase = "DESCENT";
        }
        break;
      }
      case "DESCENT":
      case "BOTTOM":
        if (elbow > this.rep.minElbow + c.reboundDeg) {
          this.phase = "ASCENT";
          this.rep.maxElbowInAscent = elbow;
        }
        break;
      case "ASCENT":
        this.rep.maxElbowInAscent = Math.max(this.rep.maxElbowInAscent, elbow);
        if (elbow >= c.topAngle) {
          finished = this.finishRep(t, view, null);
          this.pending = { repIndex: finished.index, since: t, elbow: new SustainedMax(this.minFrames) };
          this.phase = "TOP";
          this.topHeight = height;
        } else if (elbow < this.rep.maxElbowInAscent - c.reboundDeg) {
          this.phase = "DESCENT"; // went back down without pushing all the way up — same rep
        }
        break;
    }

    const inRep = inRepPhase();
    const r = this.rep;
    if (inRep) {
      r.minElbow = Math.min(r.minElbow, elbow);
      this.turn.push(elbow);
      r.frames++;
      r.elbowFlexion.push(elbowFlexion);
      r.upperArm.push(m.upperArmDeg);
      r.shoulderLow.push(-m.shoulderAboveHands);
      if (bodySeen) r.bodyFrames++;
      if (headSeen) r.headFrames++;
      r.sag.push(m.hipOffset);
      r.pike.push(-m.hipOffset);
      r.headDrop.push(m.headDeg);
      r.headCrane.push(-m.headDeg);
      r.track.push({ elbow, hip: m.hipOffset });
      if (elbow < c.topAngle) {
        r.armFrames++;
        if (leftOk && rightOk) r.bothArmsFrames++;
      }
      r.armDiff.push(armDiff);
      if (this.deepNow(view, m, elbowFlexion)) r.reachedDepth = true;
      if (this.phase !== "ASCENT") this.phase = r.reachedDepth ? "BOTTOM" : "DESCENT";
    }

    if (this.phase === "TOP") {
      this.bestTop.push(elbow);
      if (this.pending) {
        this.pending.elbow.push(elbow);
        if (t - this.pending.since >= c.lockoutHoldMs) lockoutResolved = this.resolveLockout();
      }
    } else {
      this.bestTop.push(NaN);
    }

    // ---- live faults (only clear-cut ones, beyond the uncertainty band) ------
    const P = SIDE[this.ctx?.primarySide ?? "left"];
    const detected: ActiveFault[] = [];
    if (inRep) {
      if (sagittal && m.hipOffset > c.maxHipSag + c.hipSagBand) detected.push(fault(PUSHUP_FAULTS.hipSag, [P.shoulder, P.hip, P.ankle]));
      if (sagittal && -m.hipOffset > c.maxHipPike + c.hipPikeBand) detected.push(fault(PUSHUP_FAULTS.hipPike, [P.shoulder, P.hip, P.ankle]));
      if (sagittal && Math.abs(m.headDeg) > c.maxHeadAngle + c.headBand) detected.push(fault(PUSHUP_FAULTS.head, [P.ear, P.shoulder]));
      if (asymScope.band !== null && armDiff > c.asymmetryDeg + asymScope.band) {
        detected.push(fault(PUSHUP_FAULTS.asymmetry, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW]));
      }
      if (this.phase === "ASCENT" && !this.turn.atGap && this.depthVerdict(view).status === "fail") {
        detected.push(fault(PUSHUP_FAULTS.shallow, [P.shoulder, P.elbow]));
      }
    }
    const live = this.tracker.frame(detected);

    const flashNow: ActiveFault[] = [];
    if (finished) flashNow.push(...finished.faults.map((f) => fault(f, [P.shoulder, P.elbow])));
    if (lockoutResolved?.status === "fail") flashNow.push(fault(lockoutResolved.fault, [P.elbow]));
    if (flashNow.length) this.flash = { faults: flashNow, until: t + FLASH_MS };
    const flashing = this.flash && t <= this.flash.until ? this.flash.faults : [];
    const liveFaults = [...live, ...flashing.filter((f) => !live.some((l) => l.id === f.id))];

    // ---- output --------------------------------------------------------------
    const angles: AngleReading[] = [];
    if (leftOk) angles.push({ key: "elbowL", label: "Khuỷu trái", value: elbowL, joint: LM.LEFT_ELBOW });
    if (rightOk) angles.push({ key: "elbowR", label: "Khuỷu phải", value: elbowR, joint: LM.RIGHT_ELBOW });
    if (Number.isFinite(m.hipBend)) angles.push({ key: "hipBend", label: "Gập hông", value: m.hipBend, joint: P.hip });

    return this.snapshot({
      angles,
      liveFaults,
      view,
      debug: {
        variant: c.variant,
        depthMode: c.depth,
        elbow: round(elbow),
        minElbow: round(r.minElbow),
        reachedDepth: r.reachedDepth,
        upperArmDeg: round(m.upperArmDeg),
        shoulderAboveHands: round(m.shoulderAboveHands, 2),
        hipOffset: round(m.hipOffset, 3),
        headDeg: round(m.headDeg),
        shoulderHeight: round(height, 3),
        topHeight: round(this.topHeight, 3),
        viewYaw: round(this.ctx ? this.ctx.yaw : this.viewTracker.yaw),
        rollDeg: this.ctx ? round(this.ctx.rollDeg) : "—",
        measuredRollDeg: this.ctx ? round(this.ctx.measuredRollDeg) : "—",
        topOffset: round(this.topOffset),
        topOffsetFrames: this.topOffsetFrames,
        bodyModel: this.bodyModel,
        lockoutPending: this.pending !== null,
        variantWarning: this.ctx?.variantWarning ?? "—",
      },
    });
  }

  private deepNow(view: CameraView, m: PushupMeasures, elbowFlexion: number): boolean {
    const c = this.cfg;
    const sagittal = view === "side" || this.bodyModel;
    if (c.depth === "chest") return sagittal ? m.shoulderAboveHands <= c.chestShoulderAboveHands : elbowFlexion >= c.depthElbowFlexion;
    if (sagittal && c.variant !== "incline" && Number.isFinite(m.upperArmDeg)) return m.upperArmDeg >= c.depthUpperArmDeg;
    return elbowFlexion >= c.depthElbowFlexion;
  }

  // -------------------------------------------------------------------------
  // Verdicts
  // -------------------------------------------------------------------------

  /**
   * Depth. elbow90: the upper arm vs the hand→toe line decides side-on (or 3D);
   * elsewhere, and on a bench (that line rises), elbow flexion. chest: shoulder
   * above the hand level, sagittal only.
   */
  private depthVerdict(view: CameraView): FaultVerdict {
    const r = this.rep;
    const c = this.cfg;
    const F = PUSHUP_FAULTS.shallow;
    const sagittal = view === "side" || this.bodyModel;
    if (c.depth === "chest") {
      if (!sagittal) return notApplicable(F, "wrong_view");
      return judge(F, -r.shoulderLow.value, c.chestShoulderAboveHands, c.chestBand, true);
    }
    if (sagittal && c.variant !== "incline" && Number.isFinite(r.upperArm.value)) {
      return judge(F, r.upperArm.value, c.depthUpperArmDeg, c.depthUpperArmBand, false);
    }
    return judge(F, r.elbowFlexion.value, c.depthElbowFlexion, c.depthElbowFlexionBand, false);
  }

  /** A body-line check needs the hip (and ankle / knee, ear) seen through most of the rep. */
  private seenEnough(frames: number): boolean {
    const r = this.rep;
    return r.frames > 0 && frames / r.frames >= this.cfg.minVisibleFraction;
  }

  /** Hips lagging ("worm"): the hip sinks further on the way up than it sat at the bottom. */
  private hipLagValue(): number {
    const c = this.cfg;
    const track = this.rep.track;
    if (!track.length) return NaN;
    let bottomAt = 0;
    track.forEach((x, i) => {
      if (x.elbow < track[bottomAt].elbow) bottomAt = i;
    });
    const min = track[bottomAt].elbow;
    const bottom = track.filter((x) => x.elbow <= min + c.hipLagBottomWindow && Number.isFinite(x.hip)).map((x) => x.hip);
    if (!bottom.length) return NaN;
    const base = bottom.reduce((a, b) => a + b, 0) / bottom.length;
    // The first half of the push: where the chest leads and the hips are left behind.
    const half = (min + c.topAngle) / 2;
    const lag = new SustainedMax(this.minFrames);
    for (const x of track.slice(bottomAt)) {
      if (x.elbow >= half) break;
      lag.push(x.hip - base);
    }
    return lag.value;
  }

  /**
   * Can the two arms be compared, and with what margin? Front view; with a 3D
   * body model from any angle up to `maxAsymmetryYaw` (the far arm is measured
   * less well the more side-on, so the margin grows with the yaw).
   */
  private asymmetryScope(view: CameraView): { band: number } | { band: null; reason: "wrong_view" | "low_quality" } {
    const c = this.cfg;
    if (Math.abs(this.topOffset) > c.maxTopOffset) return { band: null, reason: "low_quality" };
    if (this.bodyModel && this.ctx) {
      const yaw = Number.isFinite(this.ctx.yaw) ? this.ctx.yaw : 0;
      if (yaw > c.maxAsymmetryYaw) return { band: null, reason: "wrong_view" };
      return { band: c.asymmetryBand + yaw * c.farArmBandPerDeg };
    }
    return view === "front" ? { band: c.asymmetryBand } : { band: null, reason: "wrong_view" };
  }

  private asymmetryVerdict(view: CameraView): FaultVerdict {
    const r = this.rep;
    const c = this.cfg;
    const F = PUSHUP_FAULTS.asymmetry;
    const scope = this.asymmetryScope(view);
    if (scope.band === null) return scope.reason === "wrong_view" ? notApplicable(F, "wrong_view") : uncertain(F, "low_quality", r.armDiff.value);
    if (r.armFrames > 0 && r.bothArmsFrames / r.armFrames < c.minBothArmsShare) return uncertain(F, "occluded", r.armDiff.value);
    return judge(F, r.armDiff.value, c.asymmetryDeg, scope.band, true);
  }

  private repVerdicts(view: CameraView): FaultVerdict[] {
    const r = this.rep;
    const c = this.cfg;
    const F = PUSHUP_FAULTS;
    const sagittal = view === "side" || this.bodyModel;
    const bodyCheck = (def: FaultDef, value: number, threshold: number, band: number) =>
      !sagittal ? notApplicable(def, "wrong_view") : !this.seenEnough(r.bodyFrames) ? uncertain(def, "occluded") : judge(def, value, threshold, band, true);
    const head = !sagittal
      ? notApplicable(F.head, "wrong_view")
      : !this.seenEnough(r.headFrames)
        ? uncertain(F.head, "occluded")
        : worstVerdict(judge(F.head, r.headDrop.value, c.maxHeadAngle, c.headBand, true), judge(F.head, r.headCrane.value, c.maxHeadAngle, c.headBand, true));
    // The lowest point may have been while hidden: we can't say it was too shallow.
    const depth = this.turn.atGap ? hiddenTurnVerdict(this.depthVerdict(view)) : this.depthVerdict(view);
    return [
      depth,
      bodyCheck(F.hipSag, r.sag.value, c.maxHipSag, c.hipSagBand),
      bodyCheck(F.hipPike, r.pike.value, c.maxHipPike, c.hipPikeBand),
      head,
      bodyCheck(F.hipLag, this.hipLagValue(), c.maxHipLag, c.hipLagBand),
      this.asymmetryVerdict(view),
    ];
  }

  /** `lockout`: known now (clip ended before the top), or null = judged later from the top hold. */
  private finishRep(t: number, view: CameraView, lockout: FaultVerdict | null): RepRecord {
    const c = this.cfg;
    const r = this.rep;
    const seenDeep = 180 - r.minElbow >= c.partialMinFlexion;
    const hiddenBottom = !seenDeep && this.turn.atGap && r.minElbow <= c.hiddenBottomMaxElbow;
    const counted = seenDeep || hiddenBottom;
    const verdicts = [...this.repVerdicts(view), ...(lockout ? [lockout] : [])];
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
        maxElbowFlexion: round(r.elbowFlexion.value),
        upperArmDeg: round(r.upperArm.value),
        minShoulderAboveHands: round(-r.shoulderLow.value, 2),
        maxHipSag: round(r.sag.value, 3),
        maxHipPike: round(r.pike.value, 3),
        maxHeadDrop: round(r.headDrop.value),
        maxHeadCrane: round(r.headCrane.value),
        hipLag: round(this.hipLagValue(), 3),
        armDiff: round(r.armDiff.value),
        ...(hiddenBottom ? { bottomHidden: 1 } : {}),
      },
    };
    this.history = pushHistory(this.history, rec, this.common.historyLimit);
    return rec;
  }

  /** Judge how straight the arms got at the top after the last rep and attach it to that rep. */
  private resolveLockout(): FaultVerdict | null {
    const p = this.pending;
    this.pending = null;
    if (!p) return null;
    const c = this.cfg;
    const v = Number.isFinite(p.elbow.value)
      ? judge(PUSHUP_FAULTS.noLockout, 180 - p.elbow.value, c.lockoutElbowFlexion, c.lockoutBand, true)
      : uncertain(PUSHUP_FAULTS.noLockout, "low_quality");
    this.history = this.history.map((rec) => {
      if (rec.index !== p.repIndex) return rec;
      const verdicts = [...rec.verdicts, v];
      return { ...rec, verdicts, faults: failsOf(verdicts) };
    });
    return v;
  }

  /**
   * If even the straightest top of the whole set does not read as locked out,
   * this camera + MediaPipe cannot show straight arms (it often tops out near
   * 150°): "not locked out" there is no evidence, so it becomes "uncertain".
   * Not with a 3D body model, which does read straight arms.
   */
  private excuseUnreachableLockout(): void {
    if (this.bodyModel) return;
    const c = this.cfg;
    const best = this.bestTop.value;
    if (!Number.isFinite(best)) return;
    if (judge(PUSHUP_FAULTS.noLockout, 180 - best, c.lockoutElbowFlexion, c.lockoutBand, true).status === "pass") return;
    const id = PUSHUP_FAULTS.noLockout.id;
    this.history = this.history.map((rec) => {
      if (!rec.verdicts.some((v) => v.fault.id === id && v.status === "fail")) return rec;
      const verdicts = rec.verdicts.map((v) => (v.fault.id === id && v.status === "fail" ? { ...v, status: "uncertain" as const, reason: "low_quality" as const } : v));
      return { ...rec, verdicts, faults: failsOf(verdicts), metrics: { ...rec.metrics, bestTopElbow: round(best) } };
    });
  }
}
