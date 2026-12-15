/**
 * Which way the pull-up bar runs relative to the camera, so the two arms can be
 * compared from any camera angle, not only square-on.
 *
 * Seen square-on, the bar runs across the picture and both arms are the same
 * distance from the camera. With the camera off to one side, the bar points
 * away from it: one arm is nearer, the other farther (smaller, partly hidden
 * behind the body, and its depth is the pose model's guess). Knowing the bar's
 * direction lets us:
 * - give MediaPipe's weak depth the depth the bar implies (`correctDepth`): the
 *   two hands, and the two shoulders, lie along the bar;
 * - measure where each elbow travels in the bar's own frame (`elbowPath`):
 *   out along the bar, or forward/back across it — the same numbers for both
 *   arms whatever the camera angle;
 * - know which arm is the far one, and how much to trust it.
 *
 * Two ways to find the direction:
 * - from the 3D hands (`gripAxis`): the line from one hand to the other while
 *   hanging. Good with a 3D body model (SAM 3D Body, NLF), whose depth is real.
 * - from the bar's tilt in the picture (`barYawFromImage`): a horizontal bar that
 *   points away from the camera slopes towards the horizon. Needs no depth, so it
 *   helps MediaPipe. Assumes a level camera (no pitch) and a typical phone field
 *   of view; unreliable when the bar is close to the horizon (eye height).
 *
 * World landmarks are camera-aligned (x to the right of the picture, y down,
 * z away from the camera), in metres.
 */
import { LM, SIDE, type Side } from "../pose/landmarks";
import type { Landmark } from "../pose/types";
import type { BarLine, P2 } from "./bar";

export const BAR_VIEW_CONFIG = {
  /** Assumed horizontal-ish field of view of the camera on the picture's long side (typical phone main camera). */
  cameraFovDeg: 55,
  /** The bar must sit at least this far above / below the horizon for its tilt to tell its direction. */
  minElevationDeg: 8,
  /** Below this the camera is square-on: no near / far arm. */
  squareOnDeg: 5,
  /** Depth correction tops out here (bar nearly end-on to the camera: depth from x is meaningless). */
  maxCorrectYawDeg: 75,
};
export type BarViewConfig = typeof BAR_VIEW_CONFIG;

export interface BarView {
  /**
   * Bar yaw to the picture plane, degrees, signed: 0 = square-on (bar runs across
   * the picture), + = its right end (in the picture) is farther from the camera.
   */
  yawDeg: number;
  /** Where the direction came from. */
  source: "grips" | "image";
  /** From MediaPipe's own depth alone (no bar seen in the picture): rough. */
  rough: boolean;
  /** The hand nearer the camera; null when square-on. */
  nearSide: Side | null;
  /** Unit horizontal bar direction in world coordinates (x, z), from the right hand to the left hand. */
  axis: { x: number; z: number };
  /** Yaw read from the picture / from the 3D hands (NaN = not available). */
  imageYawDeg: number;
  gripYawDeg: number;
}

const DEG = Math.PI / 180;

/**
 * Bar yaw from its tilt in the picture (pinhole camera, no pitch). A horizontal
 * line pointing away at yaw ψ vanishes on the horizon at x = cx + f / tanψ, so
 * from one point (x, y) on it and its slope m: tanψ = m·f / (m·(x − cx) + (cy − y)).
 * `bar`: levelled (camera roll undone); `at`: a point on it (normalized), e.g.
 * between the hands. NaN when the bar is too close to the horizon to tell.
 */
export function barYawFromImage(
  bar: Pick<BarLine, "a" | "b">,
  at: P2,
  aspect: number,
  cfg: Pick<BarViewConfig, "cameraFovDeg" | "minElevationDeg"> = BAR_VIEW_CONFIG,
): number {
  // Work in units of the picture height, centre (cx, cy).
  const dx = (bar.b.x - bar.a.x) * aspect;
  const dy = bar.b.y - bar.a.y;
  if (!(Math.abs(dx) > 1e-9)) return NaN;
  const m = dy / dx;
  const f = Math.max(aspect, 1) / 2 / Math.tan((cfg.cameraFovDeg / 2) * DEG);
  const x = at.x * aspect - aspect / 2;
  const above = 0.5 - at.y; // > 0: above the picture centre (≈ horizon with a level camera)
  if (Math.atan2(Math.abs(above), f) < cfg.minElevationDeg * DEG) return NaN;
  return foldLine(Math.atan2(m * f, m * x + above) / DEG);
}

/** Fold an angle (degrees) into (−90, 90]: a line's direction, either way along it. */
function foldLine(deg: number): number {
  let a = ((deg + 90) % 180 + 180) % 180 - 90;
  if (a === -90) a = 90;
  return a;
}

const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/**
 * The bar's direction from the hands in 3D: the median right→left hand vector
 * (x, z) over hanging frames (world wrists). null if fewer than `minFrames`.
 */
export function gripAxis(pairs: ReadonlyArray<{ left: Landmark; right: Landmark }>, minFrames = 5): { x: number; z: number; yawDeg: number } | null {
  if (pairs.length < minFrames) return null;
  const gx = median(pairs.map((p) => p.left.x - p.right.x));
  const gz = median(pairs.map((p) => p.left.z - p.right.z));
  const n = Math.hypot(gx, gz);
  if (!(n > 1e-6)) return null;
  return { x: gx / n, z: gz / n, yawDeg: foldLine(Math.atan2(gz, gx) / DEG) };
}

/**
 * Pick the bar direction for the clip.
 * - 3D body model: the hands' line (real depth); the picture only if the hands were not seen.
 * - MediaPipe: the picture when the bar was found there and is readable; else
 *   MediaPipe's own hand depth, marked rough.
 * `leftRightImageX`: median picture x of the left and right hand (which is on the
 * right in the picture: facing the camera, the left hand).
 */
export function fuseBarView(
  opts: {
    imageYawDeg: number;
    grip: { x: number; z: number; yawDeg: number } | null;
    bodyModel: boolean;
    leftRightImageX: { left: number; right: number } | null;
  },
  cfg: Pick<BarViewConfig, "squareOnDeg"> = BAR_VIEW_CONFIG,
): BarView | null {
  const { imageYawDeg, grip, bodyModel, leftRightImageX } = opts;
  const imageOk = Number.isFinite(imageYawDeg) && leftRightImageX !== null && leftRightImageX.left !== leftRightImageX.right;
  const gripYawDeg = grip ? grip.yawDeg : NaN;
  const fromImage = (): BarView => {
    // The bar runs (cosψ, sinψ) towards the right of the picture; right→left hand is that way
    // when the left hand is on the right of the picture (facing the camera), else the other way.
    const dir = leftRightImageX!.left > leftRightImageX!.right ? 1 : -1;
    const axis = { x: dir * Math.cos(imageYawDeg * DEG), z: dir * Math.sin(imageYawDeg * DEG) };
    return { yawDeg: imageYawDeg, source: "image", rough: false, nearSide: nearOf(axis, imageYawDeg), axis, imageYawDeg, gripYawDeg };
  };
  const fromGrips = (rough: boolean): BarView => ({
    yawDeg: gripYawDeg,
    source: "grips",
    rough,
    nearSide: nearOf(grip!, gripYawDeg),
    axis: { x: grip!.x, z: grip!.z },
    imageYawDeg,
    gripYawDeg,
  });
  // Left hand farther (axis points away from the camera) → the right hand is the near one.
  const nearOf = (axis: { z: number }, yawDeg: number): Side | null =>
    Math.abs(yawDeg) < cfg.squareOnDeg ? null : axis.z > 0 ? "right" : "left";
  if (bodyModel) return grip ? fromGrips(false) : imageOk ? fromImage() : null;
  return imageOk ? fromImage() : grip ? fromGrips(true) : null;
}

const PAIRS: ReadonlyArray<readonly [number, number]> = [
  [LM.LEFT_WRIST, LM.RIGHT_WRIST],
  [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER],
];

/**
 * MediaPipe's depth is its weakest axis, and from an angle it often reads both
 * arms at about the same depth. The hands hold the bar and the shoulders hang
 * square under it, so each pair lies along the bar: keep each pair's mean depth
 * and give them the depth difference the bar's direction implies for how far
 * apart they are across the picture. Each elbow moves with its shoulder and wrist
 * (the mean of their shifts). Other landmarks are unchanged.
 */
export function correctDepth(world: Landmark[], view: Pick<BarView, "axis">, cfg: Pick<BarViewConfig, "maxCorrectYawDeg"> = BAR_VIEW_CONFIG): Landmark[] {
  const { x: ax, z: az } = view.axis;
  const maxTan = Math.tan(cfg.maxCorrectYawDeg * DEG);
  const slope = Math.abs(ax) < 1e-9 ? Math.sign(az) * maxTan : Math.max(-maxTan, Math.min(maxTan, az / ax));
  const out = world.map((l) => ({ ...l }));
  const shift: Record<number, number> = {};
  for (const [li, ri] of PAIRS) {
    const l = world[li], r = world[ri];
    const mean = (l.z + r.z) / 2;
    const dz = (l.x - r.x) * slope;
    shift[li] = mean + dz / 2 - l.z;
    shift[ri] = mean - dz / 2 - r.z;
  }
  for (const s of ["left", "right"] as const) {
    const { shoulder, elbow, wrist } = SIDE[s];
    out[shoulder].z += shift[shoulder];
    out[wrist].z += shift[wrist];
    out[elbow].z += (shift[shoulder] + shift[wrist]) / 2;
  }
  return out;
}

/**
 * Where each elbow sits relative to its hand, in the bar's frame, in forearm
 * lengths (so near and far arm compare, whatever their size in the picture):
 * - `out`: along the bar, away from the other hand (+ = elbow flared out past the hand);
 * - `fore`: across the bar, horizontally (same direction for both arms, sign arbitrary).
 * Both arms of an even pull give the same numbers; their differences are what
 * an uneven pull changes.
 */
export function elbowPath(w: Landmark[], axis: { x: number; z: number }): Record<Side, { out: number; fore: number }> {
  const res = {} as Record<Side, { out: number; fore: number }>;
  for (const s of ["left", "right"] as const) {
    const E = w[SIDE[s].elbow], W = w[SIDE[s].wrist];
    const vx = E.x - W.x, vy = E.y - W.y, vz = E.z - W.z;
    const len = Math.hypot(vx, vy, vz) || NaN;
    const along = (vx * axis.x + vz * axis.z) / len;
    res[s] = { out: s === "left" ? along : -along, fore: (-vx * axis.z + vz * axis.x) / len };
  }
  return res;
}
