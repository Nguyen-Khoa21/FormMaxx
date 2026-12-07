import { imageDistance, imageDx, midpoint } from "../geometry/angles";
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
 * Shoulder width / torso length in the image: large when the person faces
 * (or turns their back to) the camera, near 0 when seen side-on.
 */
export function viewRatio(frame: PoseFrame): number {
  const im = frame.image;
  const torso = imageDistance(
    midpoint(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER]),
    midpoint(im[LM.LEFT_HIP], im[LM.RIGHT_HIP]),
    frame.aspect,
  );
  return torso > 0 ? imageDx(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER], frame.aspect) / torso : NaN;
}

/**
 * Smoothed front/side classification. A set is filmed from one spot, so the
 * view should not flicker frame to frame: the ratio is averaged and the label
 * only flips once it moves clearly past the threshold.
 */
export class ViewTracker {
  private avg: number | null = null;
  private current: CameraView | null = null;

  constructor(
    private threshold: number,
    private hysteresis = 0.08,
    private alpha = 0.15,
  ) {}

  update(frame: PoseFrame): CameraView {
    const r = viewRatio(frame);
    if (Number.isFinite(r)) this.avg = this.avg === null ? r : this.avg + this.alpha * (r - this.avg);
    const a = this.avg ?? 0;
    if (this.current === null) this.current = a > this.threshold ? "front" : "side";
    else if (this.current === "side" && a > this.threshold + this.hysteresis) this.current = "front";
    else if (this.current === "front" && a < this.threshold - this.hysteresis) this.current = "side";
    return this.current;
  }

  get ratio(): number {
    return this.avg ?? NaN;
  }

  reset() {
    this.avg = null;
    this.current = null;
  }
}
