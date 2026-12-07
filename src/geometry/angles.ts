import type { Landmark } from "../pose/types";

type P3 = Pick<Landmark, "x" | "y" | "z">;
type P2 = Pick<Landmark, "x" | "y">;

const RAD2DEG = 180 / Math.PI;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Angle at joint `b` formed by a–b–c, in degrees (0..180), using 3D coords. */
export function jointAngle(a: P3, b: P3, c: P3): number {
  const v1x = a.x - b.x, v1y = a.y - b.y, v1z = a.z - b.z;
  const v2x = c.x - b.x, v2y = c.y - b.y, v2z = c.z - b.z;
  const n1 = Math.hypot(v1x, v1y, v1z);
  const n2 = Math.hypot(v2x, v2y, v2z);
  if (n1 === 0 || n2 === 0) return NaN;
  const cos = (v1x * v2x + v1y * v2y + v1z * v2z) / (n1 * n2);
  return Math.acos(clamp(cos, -1, 1)) * RAD2DEG;
}

/**
 * Angle (degrees, 0..180) between the segment bottom→top and straight UP.
 * Coordinates are y-down (MediaPipe convention). 0° = perfectly upright.
 */
export function angleFromVertical(bottom: P3, top: P3): number {
  const dx = top.x - bottom.x, dy = top.y - bottom.y, dz = top.z - bottom.z;
  const n = Math.hypot(dx, dy, dz);
  if (n === 0) return NaN;
  // "up" is (0, -1, 0) in a y-down system.
  return Math.acos(clamp(-dy / n, -1, 1)) * RAD2DEG;
}

/**
 * 2D distance in normalized image space, corrected for aspect ratio so that
 * x and y are in the same unit (fractions of image height).
 */
export function imageDistance(a: P2, b: P2, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

/** Horizontal distance in image space, in units of image height. */
export function imageDx(a: P2, b: P2, aspect: number): number {
  return Math.abs(a.x - b.x) * aspect;
}

export function midpoint<T extends P3>(a: T, b: T): P3 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
}

/**
 * Frontal plane projection angle (FPPA) of one leg, read from a front-on image:
 * 180° − the 2D hip–knee–ankle angle. Positive when the knee sits closer to the
 * body midline than the hip–ankle line (knee caving in), negative when it bows out.
 * This is a 2D screening measure, NOT the 3D knee valgus angle.
 */
export function signedFppa(hip: P2, knee: P2, ankle: P2, midlineX: number, aspect: number): number {
  const flat = (p: P2): P3 => ({ x: p.x * aspect, y: p.y, z: 0 });
  const dev = 180 - jointAngle(flat(hip), flat(knee), flat(ankle));
  if (!Number.isFinite(dev) || ankle.y === hip.y) return NaN;
  const t = (knee.y - hip.y) / (ankle.y - hip.y);
  const lineX = hip.x + (ankle.x - hip.x) * t;
  const medial = Math.abs(knee.x - midlineX) < Math.abs(lineX - midlineX);
  return medial ? dev : -dev;
}
