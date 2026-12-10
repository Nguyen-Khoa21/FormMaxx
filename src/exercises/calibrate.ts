import type { Side } from "../pose/landmarks";
import type { Landmark, PoseFrame } from "../pose/types";
import { bodyYaw } from "./common";
import { CALIBRATION_CONFIG } from "./config";
import type { CameraView, ClipContext } from "./types";

/**
 * Offline analysis sees the whole clip before judging any rep, so what does not
 * change during a set is decided once, from every frame, instead of frame by
 * frame: the camera view, which side of the body faces the camera, how much
 * the camera is rolled, and the frame rate.
 */

type P2 = Pick<Landmark, "x" | "y">;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Typical time between frames (ms), from the timestamps of the frames that have a pose. */
export function frameSpacingMs(frames: ReadonlyArray<PoseFrame | null>): number {
  let first = -1;
  let last = -1;
  frames.forEach((f, i) => {
    if (!f) return;
    if (first < 0) first = i;
    last = i;
  });
  if (first < 0 || last === first) return 1000 / 30;
  const dt = (frames[last]!.timestamp - frames[first]!.timestamp) / (last - first);
  return dt > 0 ? dt : 1000 / 30;
}

export function classifyYaw(yaw: number, frontMaxYaw: number, sideMinYaw: number): CameraView {
  if (!Number.isFinite(yaw)) return "front";
  if (yaw <= frontMaxYaw) return "front";
  if (yaw >= sideMinYaw) return "side";
  return "oblique";
}

/** One view for the whole set: the median body yaw (robust to a few frames of walking in or turning). */
export function clipView(frames: ReadonlyArray<PoseFrame | null>, frontMaxYaw: number, sideMinYaw: number) {
  const yaws = frames.flatMap((f) => {
    const y = f ? bodyYaw(f) : NaN;
    return Number.isFinite(y) ? [y] : [];
  });
  const yaw = yaws.length ? median(yaws) : NaN;
  return { view: classifyYaw(yaw, frontMaxYaw, sideMinYaw), yaw };
}

/** The side whose joints the model saw best over the clip (the side facing the camera in a side view). */
export function primarySideOf(frames: ReadonlyArray<PoseFrame | null>, joints: (s: Side) => number[]): Side {
  const score = (s: Side) => frames.reduce((sum, f) => sum + (f ? joints(s).reduce((a, i) => a + (f.image[i]?.visibility ?? 0), 0) : 0), 0);
  return score("left") >= score("right") ? "left" : "right";
}

/** Tilt (degrees) of the segment bottom→top from straight up in the image; positive = top leans to the right. */
export function tiltFromVertical(bottom: P2, top: P2, aspect: number): number {
  const dx = (top.x - bottom.x) * aspect;
  const dy = top.y - bottom.y;
  if (dx === 0 && dy === 0) return NaN;
  return (Math.atan2(dx, -dy) * 180) / Math.PI;
}

/**
 * Camera roll from frames where the body is known to be upright: standing
 * (squat) or hanging still (pull-up). The body axis there is close to gravity,
 * so its median tilt in the image is the camera's roll.
 *
 * Small tilts are left alone: posture alone leans the axis a degree or two
 * (shoulders a little ahead of the ankles, a bar on the back), and correcting
 * that would skew a level camera. Beyond `deadzoneDeg` it is the camera.
 * Beyond `maxDeg` the estimate is not trusted (the subject is not upright,
 * or the "upright" frames are wrong).
 */
export function estimateRoll(
  frames: ReadonlyArray<PoseFrame | null>,
  upright: (f: PoseFrame) => { bottom: P2; top: P2 } | null,
  cfg = CALIBRATION_CONFIG,
): { rollDeg: number; measuredDeg: number; frames: number } {
  const tilts: number[] = [];
  for (const f of frames) {
    if (!f) continue;
    const axis = upright(f);
    if (!axis) continue;
    const t = tiltFromVertical(axis.bottom, axis.top, f.aspect);
    if (Number.isFinite(t)) tilts.push(t);
  }
  if (tilts.length < cfg.rollMinFrames) return { rollDeg: 0, measuredDeg: NaN, frames: tilts.length };
  const measured = median(tilts);
  const trusted = Math.abs(measured) > cfg.rollDeadzoneDeg && Math.abs(measured) <= cfg.rollMaxDeg;
  return { rollDeg: trusted ? measured : 0, measuredDeg: measured, frames: tilts.length };
}

/**
 * Undo a camera roll: rotate the image (about its centre, in units where x and y
 * are the same size) and the world landmarks (about the hips, around the
 * camera's viewing axis) so the body's upright axis is vertical again.
 */
export function levelFrame(f: PoseFrame, rollDeg: number): PoseFrame {
  if (!rollDeg) return f;
  const a = (-rollDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return {
    ...f,
    image: f.image.map((l) => ({ ...l, ...levelPoint(l, rollDeg, f.aspect) })),
    world: f.world.map((l) => ({ ...l, x: l.x * c - l.y * s, y: l.x * s + l.y * c })),
    ...(f.chin ? { chin: { ...f.chin, ...levelPoint(f.chin, rollDeg, f.aspect) } } : {}),
  };
}

/** levelFrame for one normalized image point (e.g. the bar found in the picture). */
export function levelPoint(p: P2, rollDeg: number, aspect: number): P2 {
  if (!rollDeg) return { x: p.x, y: p.y };
  const a = (-rollDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const cx = 0.5 * aspect;
  const X = p.x * aspect - cx;
  const Y = p.y - 0.5;
  return { x: (cx + X * c - Y * s) / aspect, y: 0.5 + X * s + Y * c };
}

/** Number of consecutive frames that span `ms` at this frame spacing (at least 2). */
export const framesFor = (ms: number, frameMs: number) => Math.max(2, Math.round(ms / frameMs));

/** Shared part of an analyzer's prepare(): view, frame spacing and the roll estimate. */
export function baseContext(
  frames: ReadonlyArray<PoseFrame | null>,
  opts: {
    frontMaxYaw: number;
    sideMinYaw: number;
    joints: (s: Side) => number[];
    upright: (f: PoseFrame) => { bottom: P2; top: P2 } | null;
  },
): ClipContext {
  const { view, yaw } = clipView(frames, opts.frontMaxYaw, opts.sideMinYaw);
  const roll = estimateRoll(frames, opts.upright);
  return {
    view,
    yaw,
    primarySide: primarySideOf(frames, opts.joints),
    rollDeg: roll.rollDeg,
    measuredRollDeg: roll.measuredDeg,
    rollFrames: roll.frames,
    frameMs: frameSpacingMs(frames),
    bar: null,
  };
}
