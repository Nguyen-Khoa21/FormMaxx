import { imageDistance, jointAngle, midpoint } from "../geometry/angles";
import { LM, SIDE, type Side } from "../pose/landmarks";
import type { Landmark, PoseFrame } from "../pose/types";
import { baseContext, framesFor, levelFrame, levelPoint } from "./calibrate";
import { barYAt, detectBar, type BarLine, type HandsOnBar } from "../scene/bar";
import { barYawFromImage, correctDepth, elbowPath, fuseBarView, gripAxis, type BarView } from "../scene/barView";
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
  worstVerdict,
} from "./common";
import { COMMON_CONFIG, PULLUP_CONFIG, type CommonConfig, type PullupConfig } from "./config";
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

/** Where the chin estimate came from. "model" and "mouth" are precise; ears and nose are a rough proxy. */
export type ChinSource = "model" | "mouth" | "ears" | "nose";
export const preciseChin = (s: ChinSource) => s === "model" || s === "mouth";

type HeadCfg = Pick<PullupConfig, "chinFromMouth" | "chinBelowEarTorso" | "chinBelowNoseTorso">;

/**
 * Estimate chin height (image y, y-down). A chin given by the pose model (SAM 3D
 * Body: placed from the whole head, within a few mm, from the front or behind)
 * is used as is. Otherwise, with a visible face the chin sits
 * about 1.5 nose→mouth distances below the mouth. Without a mouth (seen from
 * behind; SAM 3D Body has no mouth points) it is a fixed share of the torso
 * below the ears or the nose — a rough proxy (verdicts get a wider band).
 * `torso`: shoulder→hip length in the image (units of image height), NaN if unknown;
 * `shoulderY` scales the fallback then.
 */
export function chinY(
  im: Landmark[],
  minVis: number,
  cfg: HeadCfg,
  torso: number,
  shoulderY: number,
  model?: Landmark,
): { x: number; y: number; source: ChinSource } | null {
  if (model && isVisible(model, minVis)) return { x: model.x, y: model.y, source: "model" };
  const noseOk = isVisible(im[LM.NOSE], minVis);
  const mouthOk = isVisible(im[LM.MOUTH_LEFT], minVis) && isVisible(im[LM.MOUTH_RIGHT], minVis);
  if (mouthOk && noseOk) {
    const mouth = (im[LM.MOUTH_LEFT].y + im[LM.MOUTH_RIGHT].y) / 2;
    const x = (im[LM.MOUTH_LEFT].x + im[LM.MOUTH_RIGHT].x) / 2;
    return { x, y: mouth + cfg.chinFromMouth * Math.max(0, mouth - im[LM.NOSE].y), source: "mouth" };
  }
  const below = (y: number, torsoShare: number) => y + (torso > 0 ? torsoShare * torso : 0.5 * Math.max(0, shoulderY - y));
  const ears = [LM.LEFT_EAR, LM.RIGHT_EAR].filter((i) => isVisible(im[i], minVis));
  const mean = (k: "x" | "y") => ears.reduce((s, i) => s + im[i][k], 0) / ears.length;
  if (ears.length) return { x: mean("x"), y: below(mean("y"), cfg.chinBelowEarTorso), source: "ears" };
  if (noseOk) return { x: im[LM.NOSE].x, y: below(im[LM.NOSE].y, cfg.chinBelowNoseTorso), source: "nose" };
  return null;
}

/**
 * How far the hips are ahead of the hands, along the body's facing direction
 * (horizontal, across the shoulders), in torso lengths — world (3D) landmarks.
 * Its range over a rep is the fore-aft swing, seen from any camera angle.
 */
function hipsAheadOfHands(w: Landmark[]): number {
  const ls = w[LM.LEFT_SHOULDER];
  const rs = w[LM.RIGHT_SHOULDER];
  const ax = ls.x - rs.x;
  const az = ls.z - rs.z;
  const n = Math.hypot(ax, az);
  const hip = midpoint(w[LM.LEFT_HIP], w[LM.RIGHT_HIP]);
  const hands = midpoint(w[LM.LEFT_WRIST], w[LM.RIGHT_WRIST]);
  const sh = midpoint(ls, rs);
  const torso = Math.hypot(sh.x - hip.x, sh.y - hip.y, sh.z - hip.z);
  if (n < 1e-6 || torso < 1e-6) return NaN;
  return ((hip.x - hands.x) * (-az / n) + (hip.z - hands.z) * (ax / n)) / torso;
}

/** Top of the head region (image y): nose, else ears, else eyes. Hands above it = hanging from something overhead. */
function headY(im: Landmark[], minVis: number): number {
  const groups: number[][] = [[LM.NOSE], [LM.LEFT_EAR, LM.RIGHT_EAR], [LM.LEFT_EYE, LM.RIGHT_EYE]];
  for (const group of groups) {
    const seen = group.filter((i) => isVisible(im[i], minVis));
    if (seen.length) return seen.reduce((s, i) => s + im[i].y, 0) / seen.length;
  }
  return NaN;
}

/**
 * Where one hand holds the bar (image x, y). An overhand grip holds it at about the
 * knuckles; the wrist sits a hand's length lower. Knuckle points far from the
 * wrist are misplaced and ignored; without them, the grip is taken a fixed share
 * of the forearm beyond the wrist, along the forearm.
 */
export function gripY(
  im: Landmark[],
  s: Side,
  minVis: number,
  aspect: number,
  cfg: Pick<PullupConfig, "maxKnuckleFromWrist" | "gripFromWrist">,
): { x: number; y: number; source: "knuckles" | "wrist" } {
  const W = im[SIDE[s].wrist];
  const E = im[SIDE[s].elbow];
  const forearm = imageDistance(W, E, aspect);
  const knuckles = [SIDE[s].index, SIDE[s].pinky].filter(
    (i) => isVisible(im[i], minVis) && imageDistance(im[i], W, aspect) <= cfg.maxKnuckleFromWrist * forearm,
  );
  if (knuckles.length) {
    const mean = (k: "x" | "y") => knuckles.reduce((a, i) => a + im[i][k], 0) / knuckles.length;
    return { x: mean("x"), y: mean("y"), source: "knuckles" };
  }
  return { x: W.x + cfg.gripFromWrist * (W.x - E.x), y: W.y + cfg.gripFromWrist * (W.y - E.y), source: "wrist" };
}

const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/**
 * Where the hands hang over the clip: the median grip of each hand and forearm
 * length, over frames where both arms are seen with the hands above the head.
 * That is where to look for the bar in the picture (scene/bar.ts).
 */
export function hangingHands(
  frames: ReadonlyArray<PoseFrame | null>,
  minVis: number,
  cfg: Pick<PullupConfig, "maxKnuckleFromWrist" | "gripFromWrist">,
  minFrames = 5,
): HandsOnBar | null {
  const lx: number[] = [], ly: number[] = [], rx: number[] = [], ry: number[] = [], fa: number[] = [];
  for (const f of frames) {
    if (!f) continue;
    const { image: im, aspect } = f;
    if (!allVisible(im, armIdx("left"), minVis) || !allVisible(im, armIdx("right"), minVis)) continue;
    const l = gripY(im, "left", minVis, aspect, cfg);
    const r = gripY(im, "right", minVis, aspect, cfg);
    const head = headY(im, minVis);
    if (!(l.y < head && r.y < head)) continue;
    lx.push(l.x), ly.push(l.y), rx.push(r.x), ry.push(r.y);
    fa.push((imageDistance(im[LM.LEFT_WRIST], im[LM.LEFT_ELBOW], aspect) + imageDistance(im[LM.RIGHT_WRIST], im[LM.RIGHT_ELBOW], aspect)) / 2);
  }
  if (fa.length < minFrames) return null;
  return { left: { x: median(lx), y: median(ly) }, right: { x: median(rx), y: median(ry) }, forearm: median(fa) };
}

const elbowAngleOf = (w: Landmark[], s: Side) => jointAngle(w[SIDE[s].shoulder], w[SIDE[s].elbow], w[SIDE[s].wrist]);

/** The pose model's L − R readings at the dead hang (see PullupAnalyzer.measureHangArms). */
interface HangArms {
  /** Elbow angle, degrees. */
  angle: number;
  /** Elbow path in the bar's frame, forearm lengths. */
  out: number;
  fore: number;
  /** Dead-hang frames measured (0 = none: no correction). */
  frames: number;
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
  /** Hips ahead of the hands (3D, torso lengths): least and most so far (body models). */
  foreAftMin = Infinity;
  foreAftMax = -Infinity;
  /** Frames those were measured on (both arms seen while hanging). */
  foreAftFrames = 0;
  /** (barY − chinY): > 0 = chin above the bar. */
  chinAboveBar: SustainedMax;
  /** Negated hip angle, so the sustained max is the sustained minimum hip angle. */
  negHipAngle: SustainedMax;
  /** |L − R elbow angle| on the way up, less the dead hang's steady difference (offline). */
  elbowDiff: SustainedMax;
  /** L − R elbow path difference in the bar's frame, less the dead hang's (forearm lengths; offline, bar direction known). */
  pathDiff: SustainedMax;
  /** Frames with at least one arm seen, and with both. */
  armFrames = 0;
  bothArmsFrames = 0;
  frames = 0;
  preciseChinFrames = 0;
  /** Head height above the hands (torso lengths) when the pull started, and the highest since. */
  headFrom = NaN;
  headMax = -Infinity;
  /** The athlete was hidden for part of this rep. */
  sawHidden = false;

  constructor(
    readonly start: number,
    n: number,
  ) {
    this.chinAboveBar = new SustainedMax(n);
    this.negHipAngle = new SustainedMax(n);
    this.elbowDiff = new SustainedMax(n);
    this.pathDiff = new SustainedMax(n);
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
  /** Image y of the hands while hanging: where the bar is (the camera stays put). */
  private barRef: number | null = null;
  /** Lowest head height (chin above the hands, in torso lengths) since the last pull started, and when. */
  private headLow = { h: Infinity, t: 0 };
  /** Torso length in the image (units of height) last seen with the arms: scales head heights while the arms are hidden. */
  private torsoRef = NaN;
  /** Lowest head height seen hanging from the bar with the arms in view (torso lengths): below it, the athlete is off the bar. */
  private hangHeadMin = Infinity;
  /** Straightest elbow seen while hanging anywhere in the set — what this camera + pose model can show as "straight". */
  private bestHang: SustainedMax;
  /** Poses from a fitted 3D body model (prepare, from the clip's engine): straight arms read straight, depth is real. */
  private bodyModel = false;
  private flash: { faults: ActiveFault[]; until: number } | null = null;
  /** Set by prepare() (offline): view, side facing the camera, camera roll and frame rate of the clip. */
  private ctx: ClipContext | null = null;
  /** The bar found in the picture (prepare), levelled like the frames; null = guessed from the hands. */
  private bar: Pick<BarLine, "a" | "b"> | null = null;
  /**
   * How the pose model reads the two arms at the dead hang (prepare): L − R elbow angle and
   * elbow path. A steady difference there is the model's (a far arm reads more bent), not the athlete's.
   */
  private hangArms: HangArms | null = null;
  /** Frames a per-rep extreme / live fault must last (from the frame rate once known). */
  private minFrames: number;

  constructor(cfg: Partial<PullupConfig> = {}, common: Partial<CommonConfig> = {}) {
    this.cfg = { ...PULLUP_CONFIG, ...cfg };
    this.common = { ...COMMON_CONFIG, ...common };
    this.minFrames = this.common.faultMinFrames;
    this.tracker = new FaultTracker(this.minFrames);
    this.viewTracker = new ViewTracker(this.cfg.frontMaxYaw, this.cfg.sideMinYaw);
    this.rep = this.newRep(0);
    this.bestHang = new SustainedMax(this.minFrames);
  }

  prepare(frames: ReadonlyArray<PoseFrame | null>, scene: ClipScene = {}): ClipContext {
    const minVis = this.common.minVisibility;
    this.bodyModel = !!scene.bodyModel;
    this.ctx = baseContext(frames, {
      frontMaxYaw: this.cfg.frontMaxYaw,
      sideMinYaw: this.cfg.sideMinYaw,
      joints: armIdx,
      // Hanging still with straight arms: the body hangs plumb under the bar, hips → shoulders vertical.
      upright: (f) => {
        const { image: im, world: w, aspect } = f;
        const arms = (["left", "right"] as const).filter((s) => allVisible(im, armIdx(s), minVis));
        if (!arms.length || !allVisible(im, [LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER], minVis)) return null;
        const elbow = arms.reduce((a, s) => a + jointAngle(w[SIDE[s].shoulder], w[SIDE[s].elbow], w[SIDE[s].wrist]), 0) / arms.length;
        const bar = arms.reduce((a, s) => a + gripY(im, s, minVis, aspect, this.cfg).y, 0) / arms.length;
        if (!(elbow >= this.cfg.pullStartAngle) || !(bar < headY(im, minVis))) return null;
        return { bottom: midpoint(im[LM.LEFT_HIP], im[LM.RIGHT_HIP]), top: midpoint(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER]) };
      },
    });
    // The bar in the picture, searched where the hands hang (scene/bar.ts). Found on the
    // frames as filmed; the analysis runs on levelled frames, so the bar is levelled alike.
    const hands = scene.background ? hangingHands(frames, minVis, this.cfg) : null;
    const bar = scene.background && hands ? detectBar(scene.background, hands) : null;
    this.ctx.bar = bar;
    const aspect = frames.find((f) => f)?.aspect ?? 1;
    this.bar = bar && {
      a: levelPoint(bar.a, this.ctx.rollDeg, aspect),
      b: levelPoint(bar.b, this.ctx.rollDeg, aspect),
    };
    this.minFrames = framesFor(this.common.sustainMs, this.ctx.frameMs);
    // Which way the bar runs to the camera, then how the model reads the two arms at the dead hang.
    this.ctx.barView = this.findBarView(frames, aspect);
    this.hangArms = this.measureHangArms(frames);
    this.tracker = new FaultTracker(this.minFrames);
    this.bestHang = new SustainedMax(this.minFrames);
    this.rep = this.newRep(0);
    return this.ctx;
  }

  /** A frame as the analysis sees it: levelled, and with MediaPipe, the arms' depth from the bar's direction. */
  private armWorld(f: PoseFrame): Landmark[] {
    const bv = this.ctx?.barView;
    return bv && !this.bodyModel ? correctDepth(f.world, bv) : f.world;
  }

  /** Hanging from the bar with both arms seen (levelled frame). */
  private hangingBoth(f: PoseFrame, minVis: number) {
    const { image: im, aspect } = f;
    if (!allVisible(im, armIdx("left"), minVis) || !allVisible(im, armIdx("right"), minVis)) return null;
    const l = gripY(im, "left", minVis, aspect, this.cfg);
    const r = gripY(im, "right", minVis, aspect, this.cfg);
    const head = headY(im, minVis);
    return l.y < head && r.y < head ? { l, r } : null;
  }

  /** The bar's direction to the camera: from the 3D hands while hanging, and / or the bar's tilt in the picture. */
  private findBarView(frames: ReadonlyArray<PoseFrame | null>, aspect: number): BarView | null {
    const ctx = this.ctx!;
    const minVis = this.common.minVisibility;
    const pairs: { left: Landmark; right: Landmark }[] = [];
    const lx: number[] = [], rx: number[] = [];
    for (const raw of frames) {
      if (!raw) continue;
      const f = levelFrame(raw, ctx.rollDeg);
      const g = this.hangingBoth(f, minVis);
      if (!g) continue;
      pairs.push({ left: f.world[LM.LEFT_WRIST], right: f.world[LM.RIGHT_WRIST] });
      lx.push(g.l.x), rx.push(g.r.x);
    }
    const hands = lx.length ? { left: median(lx), right: median(rx) } : null;
    let imageYawDeg = NaN;
    if (this.bar && hands) {
      const x = (hands.left + hands.right) / 2;
      imageYawDeg = barYawFromImage(this.bar, { x, y: barYAt(this.bar, x) }, aspect);
    }
    return fuseBarView({ imageYawDeg, grip: gripAxis(pairs, this.minFrames), bodyModel: this.bodyModel, leftRightImageX: hands });
  }

  /**
   * The dead hang's L − R readings: median over hanging frames with both arms seen
   * and the arms within `hangOffsetWindow` of the clip's straightest hang.
   */
  private measureHangArms(frames: ReadonlyArray<PoseFrame | null>): HangArms {
    const ctx = this.ctx!;
    const c = this.cfg;
    const minVis = this.common.minVisibility;
    const axis = ctx.barView?.axis;
    const rows: { mean: number; angle: number; out: number; fore: number }[] = [];
    for (const raw of frames) {
      if (!raw) continue;
      const f = levelFrame(raw, ctx.rollDeg);
      if (!this.hangingBoth(f, minVis)) continue;
      const w = this.armWorld(f);
      const l = elbowAngleOf(w, "left");
      const r = elbowAngleOf(w, "right");
      const p = axis ? elbowPath(w, axis) : null;
      rows.push({ mean: (l + r) / 2, angle: l - r, out: p ? p.left.out - p.right.out : 0, fore: p ? p.left.fore - p.right.fore : 0 });
    }
    const none: HangArms = { angle: 0, out: 0, fore: 0, frames: 0 };
    if (!rows.length) return none;
    const means = rows.map((x) => x.mean).sort((a, b) => a - b);
    const straightest = means[Math.floor(0.9 * (means.length - 1))];
    const dead = rows.filter((x) => x.mean >= Math.max(c.pullStartAngle, straightest - c.hangOffsetWindow));
    if (dead.length < this.minFrames) return { ...none, frames: dead.length };
    return {
      angle: median(dead.map((x) => x.angle)),
      out: median(dead.map((x) => x.out)),
      fore: median(dead.map((x) => x.fore)),
      frames: dead.length,
    };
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
   * evidence, so it becomes "uncertain". Not with a model that does read straight
   * arms (SAM 3D Body): there the set never straightening is the athlete's doing.
   */
  private excuseUnreachableLockout(): void {
    if (this.bodyModel) return;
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
    this.barRef = null;
    this.headLow = { h: Infinity, t: 0 };
    this.torsoRef = NaN;
    this.hangHeadMin = Infinity;
    this.ctx = null;
    this.bar = null;
    this.hangArms = null;
    this.minFrames = this.common.faultMinFrames;
    this.bestHang = new SustainedMax(this.minFrames);
    this.bodyModel = false;
    this.tracker = new FaultTracker(this.minFrames);
    this.rep = this.newRep(0);
    this.viewTracker.reset();
    this.turn.reset();
  }

  private newRep(t: number) {
    return new RepStats(t, this.minFrames);
  }

  /** A pull starts at `startAt`; `headNow`: head height now, if the lowest one is unknown. */
  private beginRep(startAt: number, headNow: number) {
    const headFrom = Number.isFinite(this.headLow.h) ? this.headLow.h : headNow;
    this.headLow = { h: Infinity, t: 0 };
    this.rep = this.newRep(startAt);
    this.rep.headFrom = headFrom;
    this.turn.newRep();
    this.phase = "PULL";
  }

  /**
   * A frame with the head seen but neither arm: filmed from behind, the head and
   * back hide the arms near the top of every rep, and the pose model rightly
   * calls them hidden. Once the athlete is on a known bar (found in the picture,
   * or where the hands hung), the chin still shows whether the top was reached,
   * and the head when the next pull starts — so the rep is counted and its chin
   * judged. Only the arm checks (elbows, lockout, asymmetry) wait for the arms.
   * null: not on a known bar yet, or no body scale; the frame is skipped.
   */
  private headOnlyUpdate(chin: { x: number; y: number; source: ChinSource }, t: number): AnalysisResult | null {
    if (this.phase === "SETUP" || this.barRef === null || !(this.torsoRef > 0)) return null;
    const c = this.cfg;
    const chinAboveBar = (this.bar ? barYAt(this.bar, chin.x) : this.barRef) - chin.y;
    const chinBand = c.chinBand * (preciseChin(chin.source) ? 1 : c.roughChinBand);
    const chinReached = chinAboveBar > c.chinOverBarMargin - chinBand;
    const headH = (this.barRef - chin.y) / this.torsoRef;
    // Head well below where it hung: let go of the bar (hands down, out of view), not hanging.
    if (!(headH >= this.hangHeadMin - c.headOnlyBelowHang)) return null;
    if ((this.phase === "HANG" || this.phase === "LOWER") && headH < this.headLow.h) this.headLow = { h: headH, t };
    // Risen from its lowest point, counted from no lower than the dead hang (a stray low reading is not where a pull starts).
    const headFrom = Math.max(this.headLow.h, this.hangHeadMin);
    const headRose = Number.isFinite(headFrom) && headH - headFrom >= c.pullStartRise;
    const view = this.ctx ? this.ctx.view : this.lastView;
    this.turn.see(t);
    this.lastT = t;

    let finished: RepRecord | null = null;
    let lockoutResolved: FaultVerdict | null = null;
    switch (this.phase) {
      case "HANG":
        if (headRose) {
          lockoutResolved = this.resolveLockout();
          this.beginRep(this.headLow.t, headH);
        }
        break;
      case "PULL":
        if (chinReached) {
          this.rep.reachedTop = true;
          this.phase = "TOP";
        }
        break;
      case "TOP":
        if (!chinReached) {
          this.phase = "LOWER";
          this.rep.maxElbowAt = t;
        }
        break;
      case "LOWER":
        // The head rose again before the arms showed: the next pull began without a dead hang in view.
        if (headRose) {
          const lockout =
            this.rep.maxElbowInLower > 0
              ? judge(PULLUP_FAULTS.noLockout, 180 - this.rep.maxElbowInLower, c.lockoutElbowFlexion, c.lockoutBand, true)
              : uncertain(PULLUP_FAULTS.noLockout, "occluded");
          const startAt = this.headLow.t;
          finished = this.finishRep(startAt, view, lockout);
          this.beginRep(startAt, headH);
        }
        break;
    }

    const inRep = this.phase === "PULL" || this.phase === "TOP" || this.phase === "LOWER";
    if (inRep) {
      const r = this.rep;
      r.chinAboveBar.push(chinAboveBar);
      if (headH > r.headMax) r.headMax = headH;
      r.frames++;
      if (preciseChin(chin.source)) r.preciseChinFrames++;
    }
    this.tracker.clearLive();
    const flashNow: ActiveFault[] = [];
    if (finished) flashNow.push(...finished.faults.map((f) => fault(f, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW])));
    if (lockoutResolved?.status === "fail") flashNow.push(fault(lockoutResolved.fault, [LM.LEFT_ELBOW, LM.RIGHT_ELBOW]));
    if (flashNow.length) this.flash = { faults: flashNow, until: t + FLASH_MS };
    return this.snapshot({
      view,
      liveFaults: this.flash && t <= this.flash.until ? this.flash.faults : [],
      debug: {
        armsHidden: true,
        chinReached,
        chinSource: chin.source,
        barSource: this.bar ? "image" : "hands",
        "chinY - barY": round(-chinAboveBar, 3),
        reachedTop: this.rep.reachedTop,
      },
    });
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
      const inRep = this.phase === "PULL" || this.phase === "TOP" || this.phase === "LOWER";
      if (info.hidden) this.turn.hide(inRep);
      if (inRep) this.rep.sawHidden = true;
      this.tracker.clearLive();
      return this.snapshot({ tracking: false, trackingMessage: "Không phát hiện người trong khung hình" });
    }
    // A rolled camera tilts "up" in the image: level the frame first (offline, when the roll is known).
    const frame = this.ctx ? levelFrame(input, this.ctx.rollDeg) : input;

    const { image: im, aspect, timestamp: t } = frame;
    const w = this.armWorld(frame);
    const minVis = this.common.minVisibility;
    const leftOk = allVisible(im, armIdx("left"), minVis);
    const rightOk = allVisible(im, armIdx("right"), minVis);
    const hipsOk = allVisible(im, [LM.LEFT_HIP, LM.RIGHT_HIP], minVis);
    const hipMidI = midpoint(im[LM.LEFT_HIP], im[LM.RIGHT_HIP]);
    const shoulderMidI = midpoint(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER]);
    const torsoLenI = imageDistance(shoulderMidI, hipMidI, aspect);
    const chin = chinY(im, minVis, this.cfg, hipsOk ? torsoLenI : NaN, shoulderMidI.y, frame.chin);

    if ((!leftOk && !rightOk) || !chin) {
      const headOnly = chin ? this.headOnlyUpdate(chin, t) : null;
      if (headOnly) return headOnly;
      this.tracker.clearLive();
      return this.snapshot({
        tracking: false,
        trackingMessage: "Cần thấy rõ đầu, vai, khuỷu tay và cổ tay. Đặt camera thấy được cả thanh xà.",
      });
    }

    // ---- measurements -------------------------------------------------------
    // Offline the view is fixed for the clip; frame by frame it is tracked.
    const view = this.ctx ? this.ctx.view : this.viewTracker.update(frame);
    this.lastT = t;
    this.lastView = view;
    const elbowL = leftOk ? elbowAngleOf(w, "left") : NaN;
    const elbowR = rightOk ? elbowAngleOf(w, "right") : NaN;
    const elbow = leftOk && rightOk ? (elbowL + elbowR) / 2 : leftOk ? elbowL : elbowR;

    const sides: Side[] = [...(leftOk ? (["left"] as const) : []), ...(rightOk ? (["right"] as const) : [])];
    const avgY = (pick: (s: Side) => number) => sides.reduce((sum, s) => sum + im[pick(s)].y, 0) / sides.length;
    // No marked bar yet (docs/technical-plan.md §4.4): the bar is guessed from where the hands grip.
    const grips = sides.map((s) => gripY(im, s, minVis, aspect, this.cfg));
    const barY = grips.reduce((sum, g) => sum + g.y, 0) / grips.length;
    const barSource = grips.some((g) => g.source === "knuckles") ? "knuckles" : "wrist";
    const shoulderY = avgY((s) => SIDE[s].shoulder);
    // Hanging from a bar: hands above the head, not just above the shoulders (arms held out
    // sideways would otherwise pass). Not tied to the chin estimate, which can be rough.
    const hanging = barY < headY(im, minVis);
    // Hands down by the body: wrists below the middle of the torso (never true on the bar, even at the top).
    const hipYs = sides.map((s) => SIDE[s].hip).filter((i) => isVisible(im[i], minVis));
    const offBar = hipYs.length > 0 && barY > shoulderY + 0.5 * (hipYs.reduce((sum, i) => sum + im[i].y, 0) / hipYs.length - shoulderY);
    this.offBarFrames = offBar ? this.offBarFrames + 1 : 0;
    const torsoLenY = hipYs.length ? Math.abs(hipYs.reduce((sum, i) => sum + im[i].y, 0) / hipYs.length - shoulderY) : NaN;
    if (torsoLenY > 1e-6) this.torsoRef = torsoLenY;
    // Hands still where they hung (the bar). Updated slowly while on it, so a handheld camera may drift.
    const handsOnBar = this.barRef === null || !(torsoLenY > 1e-6) || barY - this.barRef < this.cfg.handsOffBarDrop * torsoLenY;
    if (hanging && handsOnBar) this.barRef = this.barRef === null ? barY : this.barRef + 0.1 * (barY - this.barRef);
    // The bar seen in the picture when it was found (where it is above the chin), else the hands' grip.
    const chinAboveBar = handsOnBar ? (this.bar ? barYAt(this.bar, chin.x) : barY) - chin.y : NaN;
    const chinOver = chinAboveBar > this.cfg.chinOverBarMargin;
    // Counting: the top is reached unless the chin stayed CLEARLY below the bar. A rep within the
    // measurement error of the bar counts, and its chin verdict says "uncertain" instead.
    const chinBand = this.cfg.chinBand * (preciseChin(chin.source) ? 1 : this.cfg.roughChinBand);
    const chinReached = chinAboveBar > this.cfg.chinOverBarMargin - chinBand;
    // Head height in torso lengths: a pull must lift it, not just bend the elbows.
    // Measured from the bar where it hung, not the hands: letting go drops the hands, not the head.
    const headH = torsoLenY > 1e-6 ? ((this.barRef ?? barY) - chin.y) / torsoLenY : NaN;
    if ((this.phase === "SETUP" || this.phase === "HANG" || this.phase === "LOWER") && headH < this.headLow.h) this.headLow = { h: headH, t };
    if (hanging && handsOnBar && headH < this.hangHeadMin) this.hangHeadMin = headH;
    const headRose = !Number.isFinite(headH) || !Number.isFinite(this.headLow.h) || headH - this.headLow.h >= this.cfg.pullStartRise;
    const wristVis = (im[LM.LEFT_WRIST].visibility + im[LM.RIGHT_WRIST].visibility) / 2;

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
    // The pull began when the head was lowest (the head-rise check fires a little later).
    const startAt = this.turn.resumedFrom ?? (Number.isFinite(this.headLow.h) ? Math.min(t, this.headLow.t) : t);
    const startRep = () => this.beginRep(startAt, headH);

    this.bestHang.push(hanging ? elbow : NaN);
    if (this.offBarFrames >= this.minFrames && this.phase !== "SETUP") {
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
        if (this.setupHangFrames >= this.minFrames) this.phase = "HANG";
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
        if (chinReached) {
          this.rep.reachedTop = true;
          this.phase = "TOP";
        } else if (elbow > this.rep.minElbow + this.cfg.reboundDeg) {
          this.phase = "LOWER"; // gave up before reaching the bar
          this.rep.maxElbowInLower = elbow;
          this.rep.maxElbowAt = t;
        }
        break;
      case "TOP":
        if (!chinReached) {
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
          if (finished) this.pending = {
            repIndex: finished.index,
            since: t,
            elbow: new SustainedMax(this.minFrames),
            wristVisSum: 0,
            frames: 0,
          };
          this.phase = "HANG";
          this.hangMaxElbow = elbow;
        } else if (headRose && elbow < this.rep.maxElbowInLower - this.cfg.reboundDeg) {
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
      if (headH > r.headMax) r.headMax = headH;
      r.negHipAngle.push(-hipAngle);
      // Uneven pulling shows on the way up; the lowering adds only noise (SAM 3D Body from behind reads the elbows 20-30° apart on a slow, even descent).
      const comparing = leftOk && rightOk && elbow < 150 && this.phase !== "LOWER";
      r.elbowDiff.push(comparing ? Math.abs(elbowL - elbowR - (this.hangArms?.angle ?? 0)) : NaN);
      r.pathDiff.push(comparing ? this.pathDiffOf(w) : NaN);
      r.armFrames++;
      if (leftOk && rightOk) r.bothArmsFrames++;
      r.frames++;
      if (preciseChin(chin.source)) r.preciseChinFrames++;
    }
    // Swing: how far the hips travel fore and aft. Side-on it shows in the picture; a 3D body model
    // has the depth, so from any angle: the hips' travel ahead of / behind the hands, while hanging.
    if (inRep && this.bodyModel && leftOk && rightOk && hanging && handsOnBar) {
      const s = hipsAheadOfHands(w);
      if (Number.isFinite(s)) {
        r.foreAftMin = Math.min(r.foreAftMin, s);
        r.foreAftMax = Math.max(r.foreAftMax, s);
        r.foreAftFrames++;
      }
    }
    const hipSwing = this.bodyModel
      ? r.foreAftMax > r.foreAftMin ? r.foreAftMax - r.foreAftMin : 0
      : torsoLenI > 0 && r.hipXMax > r.hipXMin ? (r.hipXMax - r.hipXMin) / torsoLenI : 0;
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
    // Fore-aft checks (kip, swing): side-on, or from any angle with a 3D body model.
    const sagittal = view === "side" || this.bodyModel;
    if (inRep) {
      if (strict && sagittal && hipSwing > c.maxHipSwing + c.swingBand) {
        detected.push(fault(PULLUP_FAULTS.swing, [LM.LEFT_HIP, LM.RIGHT_HIP]));
      }
      if (strict && sagittal && hipAngle < c.minHipAngle - c.kipBand) {
        detected.push(fault(PULLUP_FAULTS.kip, [LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_KNEE, LM.RIGHT_KNEE]));
      }
      const asym = this.asymmetryScope(view);
      if (
        asym.band !== null &&
        leftOk &&
        rightOk &&
        elbow < 150 &&
        Math.abs(elbowL - elbowR - (this.hangArms?.angle ?? 0)) > c.asymmetryDeg + asym.band
      ) {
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
        chinReached,
        chinSource: chin.source,
        barSource: this.bar ? "image" : barSource,
        "chinY - barY": round(chin.y - (this.bar ? barYAt(this.bar, chin.x) : barY), 3),
        reachedTop: r.reachedTop,
        hipSwing: round(hipSwing, 2),
        hipAngle: round(hipAngle),
        viewYaw: round(this.ctx ? this.ctx.yaw : this.viewTracker.yaw),
        rollDeg: this.ctx ? round(this.ctx.rollDeg) : "—",
        barYaw: this.ctx?.barView ? round(this.ctx.barView.yawDeg) : "—",
        nearArm: this.ctx?.barView?.nearSide ?? "—",
        "elbowL - elbowR": leftOk && rightOk ? round(elbowL - elbowR) : "—",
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

    // Ears / nose are a rough chin proxy (filmed from behind without a model chin):
    // a wider band, so only clear cases pass or fail, and less confidence.
    const roughChin = r.frames > 0 && r.preciseChinFrames / r.frames < 0.5;
    let chin = judge(F.chinNotOver, r.chinAboveBar.value, c.chinOverBarMargin, c.chinBand * (roughChin ? c.roughChinBand : 1), false);
    if (!this.bar) chin = softenVerdict(chin, c.barFromWristsConfidence);
    if (roughChin) chin = softenVerdict(chin, 0.6);
    if (this.topHidden()) chin = hiddenTurnVerdict(chin);

    const momentum = (def: FaultDef, measured: () => FaultVerdict) =>
      !strict ? notApplicable(def, "mode_disabled") : view !== "side" && !this.bodyModel ? notApplicable(def, "wrong_view") : measured();

    return [
      chin,
      momentum(F.kip, () => judge(F.kip, -r.negHipAngle.value, c.minHipAngle, c.kipBand, false)),
      momentum(F.swing, () =>
        // A 3D swing needs the hands: too few frames with both arms seen (hidden from behind) is no measurement.
        this.bodyModel && r.foreAftFrames < this.minFrames
          ? uncertain(F.swing, "low_quality")
          : judge(F.swing, hipSwing, c.maxHipSwing, c.swingBand, true),
      ),
      this.asymmetryVerdict(view),
    ];
  }

  /** L − R elbow path in the bar's frame, less the dead hang's (forearm lengths). NaN = bar direction unknown. */
  private pathDiffOf(w: Landmark[]): number {
    const bv = this.ctx?.barView;
    if (!bv) return NaN;
    const p = elbowPath(w, bv.axis);
    const h = this.hangArms;
    const out = p.left.out - p.right.out - (h?.out ?? 0);
    // Forward / back across the bar: only with real depth (a 3D body model).
    const fore = this.bodyModel ? p.left.fore - p.right.fore - (h?.fore ?? 0) : 0;
    return Math.hypot(out, fore);
  }

  /**
   * Can the two arms be compared from this camera, and with what margin?
   * Offline, with the bar's direction known: from any angle up to `maxAsymmetryYaw`,
   * the margin growing with the bar's yaw (the far arm is measured less well),
   * more with MediaPipe. Otherwise (live, or no bar direction): front / back view only.
   */
  private asymmetryScope(view: CameraView): { band: number; yaw: number } | { band: null; reason: "wrong_view" | "low_quality" } {
    const c = this.cfg;
    const bv = this.ctx?.barView;
    if (!bv) return view === "front" ? { band: c.asymmetryBand, yaw: 0 } : { band: null, reason: "wrong_view" };
    const yaw = Math.abs(bv.yawDeg);
    if (yaw > c.maxAsymmetryYaw) return { band: null, reason: "wrong_view" };
    // The model reads the arms so differently at the dead hang that the difference says nothing.
    if (this.hangArms && Math.abs(this.hangArms.angle) > c.maxHangOffset) return { band: null, reason: "low_quality" };
    const widen = yaw * c.farArmBandPerDeg * (this.bodyModel ? 1 : c.roughFarArmFactor);
    return { band: c.asymmetryBand + widen, yaw };
  }

  /** Uneven pulling: the worse of the elbow angles and the elbow paths (bar frame), both against the dead hang. */
  private asymmetryVerdict(view: CameraView): FaultVerdict {
    const r = this.rep;
    const c = this.cfg;
    const F = PULLUP_FAULTS.asymmetry;
    const scope = this.asymmetryScope(view);
    if (scope.band === null) return scope.reason === "wrong_view" ? notApplicable(F, "wrong_view") : uncertain(F, "low_quality", r.elbowDiff.value);
    const bv = this.ctx?.barView;
    // From an angle the far arm hides behind the body: too little of it seen to compare.
    if (bv?.nearSide && scope.yaw > c.frontMaxYaw && r.armFrames > 0 && r.bothArmsFrames / r.armFrames < c.minBothArmsShare) {
      return uncertain(F, "occluded", r.elbowDiff.value);
    }
    let v = judge(F, r.elbowDiff.value, c.asymmetryDeg, scope.band, true);
    if (Number.isFinite(r.pathDiff.value)) {
      // The path margin widens with the bar's yaw like the angle's, relative to the angle threshold (stays below the path threshold).
      const pathBand = c.elbowPathBand * (1 + (scope.band - c.asymmetryBand) / c.asymmetryDeg);
      v = worstVerdict(v, judge(F, r.pathDiff.value, c.elbowPathDiff, pathBand, true));
    }
    // Bar direction from MediaPipe's own depth (bar not seen in the picture): less sure.
    return bv?.rough ? softenVerdict(v, 0.7) : v;
  }

  /** `lockout`: known now (arms never straightened), or null = judged later from the dead hang. */
  /** Record the rep; null = it was no rep at all (see below). */
  private finishRep(t: number, view: CameraView, lockout: FaultVerdict | null): RepRecord | null {
    const r = this.rep;
    // The elbows bent but the head never rose (pose noise, a shrug, a wobble in the hang),
    // and nothing was hidden: not a partial rep — there was no pull.
    if (!r.reachedTop && !r.sawHidden && r.headMax - r.headFrom < this.cfg.pullStartRise && !this.topHidden()) return null;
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
        ...(Number.isFinite(r.elbowDiff.value) ? { elbowDiff: round(r.elbowDiff.value) } : {}),
        ...(Number.isFinite(r.pathDiff.value) ? { elbowPathDiff: round(r.pathDiff.value, 2) } : {}),
        ...(this.ctx?.barView ? { barYaw: round(this.ctx.barView.yawDeg) } : {}),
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
