import { LM } from "../pose/landmarks";
import type { Landmark, PoseFrame } from "../pose/types";
import type { ActiveFault, CameraView, FaultDef, FaultVerdict, RepRecord, VerdictReason } from "./types";

export const isVisible = (lm: Landmark | undefined, min: number) => !!lm && lm.visibility >= min;

export const allVisible = (lms: Landmark[], idx: number[], min: number) => idx.every((i) => isVisible(lms[i], min));

export const meanVisibility = (lms: Landmark[], idx: number[]) =>
  idx.reduce((s, i) => s + (lms[i]?.visibility ?? 0), 0) / idx.length;

/**
 * Debounces per-frame fault signals for the live panel: a fault only becomes
 * "active" after it has been seen N frames in a row. Per-rep results come from
 * verdicts, not from here.
 */
export class FaultTracker {
  private streak = new Map<string, number>();
  private live: ActiveFault[] = [];

  constructor(private minFrames: number) {}

  /** Call once per frame with the faults detected in that frame. */
  frame(detected: ActiveFault[]): ActiveFault[] {
    const seen = new Set(detected.map((f) => f.id));
    for (const id of [...this.streak.keys()]) if (!seen.has(id)) this.streak.delete(id);
    this.live = [];
    for (const f of detected) {
      const n = (this.streak.get(f.id) ?? 0) + 1;
      this.streak.set(f.id, n);
      if (n >= this.minFrames) this.live.push(f);
    }
    return this.live;
  }

  clearLive() {
    this.streak.clear();
    this.live = [];
  }

  reset() {
    this.clearLive();
  }
}

export const fault = (def: FaultDef, joints: number[]): ActiveFault => ({ ...def, joints });

export function pushHistory(history: RepRecord[], rec: RepRecord, limit: number): RepRecord[] {
  const next = [rec, ...history];
  return next.length > limit ? next.slice(0, limit) : next;
}

export const round = (v: number, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : NaN);

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

const toDef = (f: FaultDef): FaultDef => ({ id: f.id, label: f.label, cue: f.cue, severity: f.severity });

/**
 * Judge one measurement against a threshold with an uncertainty band.
 * `failAbove`: true if values above the threshold are the fault.
 * Within ±band of the threshold the result is "uncertain" — the measurement
 * error of a single-camera pose estimate is about that size.
 */
export function judge(def: FaultDef, measured: number, threshold: number, band: number, failAbove: boolean): FaultVerdict {
  if (!Number.isFinite(measured)) return uncertain(def, "low_quality");
  const d = failAbove ? measured - threshold : threshold - measured; // > 0 means "towards fail"
  // Logistic: at d = ±band the confidence is ~0.88 / ~0.12.
  const confidence = 1 / (1 + Math.exp(-(2 * d) / Math.max(band, 1e-9)));
  const status = Math.abs(d) <= band ? "uncertain" : d > 0 ? "fail" : "pass";
  return {
    fault: toDef(def),
    status,
    confidence,
    measured,
    threshold,
    ...(status === "uncertain" ? { reason: "near_threshold" as const } : {}),
  };
}

export const uncertain = (def: FaultDef, reason: VerdictReason, measured?: number): FaultVerdict => ({
  fault: toDef(def),
  status: "uncertain",
  confidence: 0.5,
  reason,
  ...(measured !== undefined && Number.isFinite(measured) ? { measured } : {}),
});

export const notApplicable = (def: FaultDef, reason: VerdictReason): FaultVerdict => ({
  fault: toDef(def),
  status: "not_applicable",
  confidence: 0.5,
  reason,
});

/** Pull confidence towards 0.5 when the input itself is a rough estimate. */
export const softenVerdict = (v: FaultVerdict, factor: number): FaultVerdict => ({
  ...v,
  confidence: 0.5 + (v.confidence - 0.5) * factor,
});

export const failsOf = (verdicts: FaultVerdict[]): FaultDef[] => verdicts.filter((v) => v.status === "fail").map((v) => v.fault);

/** Worse of two verdicts for the same fault: fail > uncertain > pass. */
export function worstVerdict(a: FaultVerdict, b: FaultVerdict): FaultVerdict {
  const rank = { fail: 3, uncertain: 2, pass: 1, not_applicable: 0 } as const;
  return rank[b.status] > rank[a.status] ? b : a;
}

// ---------------------------------------------------------------------------
// Robust per-rep extremes
// ---------------------------------------------------------------------------

/**
 * Largest value that was held for at least `n` consecutive samples
 * (max over time of the min of the last n). A single noisy frame can't set it.
 */
export class SustainedMax {
  private window: number[] = [];
  private best = -Infinity;

  constructor(private n: number) {}

  push(v: number) {
    if (!Number.isFinite(v)) {
      this.window = [];
      return;
    }
    this.window.push(v);
    if (this.window.length > this.n) this.window.shift();
    if (this.window.length === this.n) this.best = Math.max(this.best, Math.min(...this.window));
  }

  /** NaN until n consecutive finite samples were seen. */
  get value(): number {
    return Number.isFinite(this.best) ? this.best : NaN;
  }

  reset() {
    this.window = [];
    this.best = -Infinity;
  }
}

// ---------------------------------------------------------------------------
// Camera view
// ---------------------------------------------------------------------------

/**
 * How far the body is turned away from the camera, in degrees about the
 * vertical axis: 0 = facing the camera (or turning their back to it),
 * 90 = seen exactly side-on. Read from the left→right shoulder and hip lines
 * in world coordinates, which are camera-aligned, so leaning forward in a
 * squat does not change it (an image width / torso length ratio would: the
 * torso foreshortens as it leans toward the camera).
 *
 * Each line gives its own yaw, folded to 0..90° (a line has no direction), and
 * the two are averaged, weighted by how long the line looks from above. Adding
 * the line vectors instead would need them pointing the same way, and seen
 * side-on that depends on the sign of a near-zero sideways offset: 1 mm of noise
 * could flip one of them and cancel the other out (side read as front).
 */
export function bodyYaw(frame: PoseFrame): number {
  const w = frame.world;
  let sum = 0;
  let weight = 0;
  for (const [l, r] of [
    [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER],
    [LM.LEFT_HIP, LM.RIGHT_HIP],
  ] as const) {
    const dx = w[l].x - w[r].x;
    const dz = w[l].z - w[r].z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    sum += len * ((Math.atan2(Math.abs(dz), Math.abs(dx)) * 180) / Math.PI);
    weight += len;
  }
  return weight > 0 ? sum / weight : NaN;
}

/**
 * Smoothed front / oblique / side classification. A set is filmed from one
 * spot, so the view should not flicker frame to frame: the yaw is averaged
 * and the label only changes once it is clearly inside another band.
 *
 * - front: yaw ≤ frontMaxYaw — both sides are seen, left/right can be compared.
 * - side: yaw ≥ sideMinYaw — the sagittal plane faces the camera.
 * - oblique: in between — neither: the far limb is partly hidden and its
 *   depth is guessed, so left/right comparisons are not trustworthy.
 */
export class ViewTracker {
  private avg: number | null = null;
  private current: CameraView | null = null;

  constructor(
    private frontMaxYaw: number,
    private sideMinYaw: number,
    private hysteresis = 4,
    private alpha = 0.15,
  ) {}

  private classify(yaw: number, margin: number): CameraView | null {
    if (yaw <= this.frontMaxYaw - margin) return "front";
    if (yaw >= this.sideMinYaw + margin) return "side";
    if (yaw >= this.frontMaxYaw + margin && yaw <= this.sideMinYaw - margin) return "oblique";
    return null; // inside a hysteresis margin: keep the current label
  }

  update(frame: PoseFrame): CameraView {
    const y = bodyYaw(frame);
    if (Number.isFinite(y)) this.avg = this.avg === null ? y : this.avg + this.alpha * (y - this.avg);
    const a = this.avg ?? 0;
    this.current = this.current === null ? this.classify(a, 0) ?? "oblique" : this.classify(a, this.hysteresis) ?? this.current;
    return this.current;
  }

  /** Smoothed yaw in degrees. */
  get yaw(): number {
    return this.avg ?? NaN;
  }

  reset() {
    this.avg = null;
    this.current = null;
  }
}

/**
 * Someone passing in front can hide the athlete exactly at a rep's turning
 * point (top of a pull-up, bottom of a squat). Keeps track of stretches where
 * the athlete was hidden, and whether the rep's most extreme value seen (lower =
 * more extreme, e.g. the smallest elbow angle) sits right next to one: then the
 * real turning point may have happened while hidden, so the rep still counts
 * and what depends on the turning point is "uncertain" rather than a fault.
 */
export class HiddenTurn {
  /** Time of the last frame seen before the hidden stretch we are in, if any. */
  private gapSince: number | null = null;
  private lastT = 0;
  private lastValue = NaN;
  private extreme = Infinity;
  /** In the first frame after a hidden stretch: when that stretch began (last time seen before it). */
  resumedFrom: number | null = null;
  /** The current rep's most extreme value so far is right next to a hidden stretch. */
  atGap = false;

  /** A frame where the athlete is hidden. `inRep`: a rep is under way. */
  hide(inRep: boolean) {
    if (this.gapSince !== null) return;
    this.gapSince = this.lastT;
    if (inRep && this.lastValue <= this.extreme) this.atGap = true;
  }

  /** A frame where the athlete is seen: call before the rep state machine. */
  see(t: number) {
    this.resumedFrom = this.gapSince;
    this.gapSince = null;
    this.lastT = t;
    this.lastValue = NaN;
  }

  /** A new rep starts: forget the previous one's extreme. */
  newRep() {
    this.extreme = Infinity;
    this.atGap = false;
  }

  /** The rep's measurement in this frame (only while a rep is under way). */
  push(value: number) {
    if (value < this.extreme) {
      this.extreme = value;
      this.atGap = this.resumedFrom !== null;
    }
    this.lastValue = value;
  }

  reset() {
    this.gapSince = null;
    this.lastT = 0;
    this.lastValue = NaN;
    this.resumedFrom = null;
    this.newRep();
  }
}

/** A verdict about the rep's turning point, when that point may have been hidden. */
export const hiddenTurnVerdict = (v: FaultVerdict): FaultVerdict =>
  v.status === "pass" ? v : uncertain(v.fault, "occluded", v.measured);
