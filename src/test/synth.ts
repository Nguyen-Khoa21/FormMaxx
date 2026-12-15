/**
 * Synthetic pose builders for unit tests. Coordinates are "world" meters,
 * y-down, like MediaPipe. Image coords are a simple orthographic projection.
 */
import type { GrayImage } from "../scene/bar";
import { LANDMARK_COUNT, LM } from "../pose/landmarks";
import type { Landmark, PoseFrame } from "../pose/types";

type V3 = [number, number, number];
const DEG = Math.PI / 180;

export interface Projection {
  cx: number;
  cy: number;
  scale: number;
}

export function buildFrame(points: Partial<Record<number, V3>>, t: number, proj: Projection, vis: Partial<Record<number, number>> = {}): PoseFrame {
  const world: Landmark[] = [];
  const image: Landmark[] = [];
  for (let i = 0; i < LANDMARK_COUNT; i++) {
    const [x, y, z] = points[i] ?? [0, 0, 0];
    const visibility = vis[i] ?? (points[i] ? 0.99 : 0.1);
    world.push({ x, y, z, visibility });
    image.push({ x: proj.cx + x * proj.scale, y: proj.cy + y * proj.scale, z, visibility });
  }
  return { world, image, timestamp: t, aspect: 1 };
}

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Turn the person about the vertical axis: 0° = facing the camera, 90° = side-on (forward → +x). */
function turn(pts: Partial<Record<number, V3>>, yawDeg: number) {
  const c = Math.cos(yawDeg * DEG), s = Math.sin(yawDeg * DEG);
  for (const key of Object.keys(pts)) {
    const [x, y, z] = pts[Number(key)]!;
    pts[Number(key)] = [x * c - z * s, y, x * s + z * c];
  }
}

// ---------------------------------------------------------------------------
// Squat
// ---------------------------------------------------------------------------
export interface SquatPose {
  knee: number; // knee angle (inner), degrees — 180 = straight
  /** Shin forward lean from vertical. Default grows with depth like a real squat (max 40°). */
  shinLean?: number;
  /** Torso lean from vertical. Default = shin lean (torso parallel to the shin). */
  lean?: number;
  view?: "side" | "front";
  /** Build the front-view pose turned by this many degrees (overrides `view`). */
  yaw?: number;
  valgus?: number; // front view: how far (m) each knee moves toward the midline
  heelLift?: number; // m the heel is raised
}

/** Default shin lean for a given knee angle. */
export const shinLeanFor = (knee: number) => Math.min(40, (180 - knee) * 0.3);

export function squatFrame(p: SquatPose, t: number): PoseFrame {
  const L = 0.45, T = 0.5;
  const k = p.knee * DEG;
  const s = (p.shinLean ?? shinLeanFor(p.knee)) * DEG;
  const lean = (p.lean ?? p.shinLean ?? shinLeanFor(p.knee)) * DEG;
  const pts: Partial<Record<number, V3>> = {};
  const front = p.view === "front" || p.yaw !== undefined;

  // Knee→ankle direction in the sagittal plane (forward, down): u = (−sin s, cos s).
  // Rotating it by the knee angle k gives the knee→hip direction (hip goes back as k closes).
  const ux = -Math.sin(s), uy = Math.cos(s);
  const thighF = ux * Math.cos(k) - uy * Math.sin(k);
  const thighY = ux * Math.sin(k) + uy * Math.cos(k);

  for (const side of [1, -1]) {
    const isLeft = side === 1;
    const ankle: V3 = front ? [0.2 * side, 0, 0] : [0, 0, 0.1 * side];
    // Forward goes along +x in side view, toward the camera (-z) in front view.
    const fwd = (d: number): V3 => (front ? [0, 0, -d] : [d, 0, 0]);
    const knee = add(add(ankle, fwd(L * Math.sin(s))), [front ? -(p.valgus ?? 0) * side : 0, -L * Math.cos(s), 0]);
    const hip = add(add(knee, fwd(L * thighF)), [front ? (p.valgus ?? 0) * side : 0, L * thighY, 0]);
    const heel = add(ankle, add(fwd(-0.06), [0, 0.05 - (p.heelLift ?? 0), 0]));
    const foot = add(ankle, add(fwd(0.15), [0, 0.06, 0]));
    const shoulder = add(hip, add(fwd(T * Math.sin(lean)), [0, -T * Math.cos(lean), 0]));
    const elbow = add(shoulder, fwd(0.25));
    const wrist = add(elbow, fwd(0.25));
    pts[isLeft ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE] = ankle;
    pts[isLeft ? LM.LEFT_KNEE : LM.RIGHT_KNEE] = knee;
    pts[isLeft ? LM.LEFT_HIP : LM.RIGHT_HIP] = hip;
    pts[isLeft ? LM.LEFT_HEEL : LM.RIGHT_HEEL] = heel;
    pts[isLeft ? LM.LEFT_FOOT_INDEX : LM.RIGHT_FOOT_INDEX] = foot;
    pts[isLeft ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER] = shoulder;
    pts[isLeft ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW] = elbow;
    pts[isLeft ? LM.LEFT_WRIST : LM.RIGHT_WRIST] = wrist;
  }
  // Front view: shoulders are hip-width apart in x; side view: they overlap in x.
  const sh = pts[LM.LEFT_SHOULDER]!;
  pts[LM.NOSE] = add(front ? [0, sh[1], sh[2]] : sh, [front ? 0 : 0.08, -0.25, 0]);
  if (p.yaw !== undefined) turn(pts, p.yaw);
  return buildFrame(pts, t, { cx: 0.5, cy: 0.9, scale: 0.4 });
}

// ---------------------------------------------------------------------------
// Pull-up
// ---------------------------------------------------------------------------
export interface PullupPose {
  elbow: number; // both elbows unless elbowR given
  elbowR?: number;
  hipX?: number; // sideways hip offset (m)
  hipZ?: number; // fore-aft hip offset (m) — swinging, visible from the side
  kneeRaise?: number; // degrees the thighs are raised forward
  view?: "front" | "side";
  /** Turn the front-view pose by this many degrees (overrides `view`). */
  yaw?: number;
  wristVis?: number; // wrist visibility (the bar often hides the hands)
  /** No mouth points, like SAM 3D Body exports (chin falls back to the ears). */
  noMouth?: boolean;
  /** The pose model gives the chin (SAM 3D Body exports): `frame.chin` at the true chin. */
  modelChin?: boolean;
  /** Knuckle points not seen (bar guessed from wrists + forearm). */
  noKnuckles?: boolean;
}

/**
 * Hanging from a bar at y = BAR (overhand grip): the knuckles (index / pinky
 * points) are on the bar, the wrist a hand's length (7 cm) below it.
 * Forearm 22 cm, upper arm 32 cm: the chin clears the bar below ~59° elbow.
 */
export function pullupFrame(p: PullupPose, t: number): PoseFrame {
  const F = 0.22, U = 0.32, BAR = -0.8, HAND = 0.07;
  const pts: Partial<Record<number, V3>> = {};
  const shoulders: V3[] = [];
  for (const side of [1, -1]) {
    const isLeft = side === 1;
    const theta = (isLeft ? p.elbow : (p.elbowR ?? p.elbow)) * DEG;
    const wrist: V3 = [0.4 * side, BAR + HAND, 0];
    const elbow = add(wrist, [0, F, 0]);
    const shoulder = add(elbow, [-U * Math.sin(theta) * side, -U * Math.cos(theta), 0]);
    shoulders.push(shoulder);
    pts[isLeft ? LM.LEFT_WRIST : LM.RIGHT_WRIST] = wrist;
    pts[isLeft ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW] = elbow;
    pts[isLeft ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER] = shoulder;
    pts[isLeft ? LM.LEFT_INDEX : LM.RIGHT_INDEX] = [0.4 * side - 0.03 * side, BAR, 0];
    pts[isLeft ? LM.LEFT_PINKY : LM.RIGHT_PINKY] = [0.4 * side + 0.03 * side, BAR, 0];
  }
  const shY = (shoulders[0][1] + shoulders[1][1]) / 2;
  const k = (p.kneeRaise ?? 0) * DEG;
  for (const side of [1, -1]) {
    const isLeft = side === 1;
    const hip: V3 = [0.12 * side + (p.hipX ?? 0), shY + 0.5, p.hipZ ?? 0];
    const knee = add(hip, [0, 0.45 * Math.cos(k), -0.45 * Math.sin(k)]);
    pts[isLeft ? LM.LEFT_HIP : LM.RIGHT_HIP] = hip;
    pts[isLeft ? LM.LEFT_KNEE : LM.RIGHT_KNEE] = knee;
  }
  // Adult face: ears ~2 cm above the nose tip, mouth 3 cm below it, chin ~4.5 cm below the mouth (not a landmark).
  pts[LM.NOSE] = [0, shY - 0.2, -0.1];
  pts[LM.MOUTH_LEFT] = [0.025, shY - 0.17, -0.08];
  pts[LM.MOUTH_RIGHT] = [-0.025, shY - 0.17, -0.08];
  pts[LM.LEFT_EAR] = [0.075, shY - 0.22, 0];
  pts[LM.RIGHT_EAR] = [-0.075, shY - 0.22, 0];
  const CHIN = -1; // not a landmark: kept with them so it turns with the head
  pts[CHIN] = [0, shY - 0.125, -0.08];
  // Side view: forward (−z) now points along +x in the image.
  if (p.yaw !== undefined) turn(pts, p.yaw);
  else if (p.view === "side") turn(pts, 90);
  const vis: Partial<Record<number, number>> = p.wristVis === undefined ? {} : { [LM.LEFT_WRIST]: p.wristVis, [LM.RIGHT_WRIST]: p.wristVis };
  if (p.noMouth) vis[LM.MOUTH_LEFT] = vis[LM.MOUTH_RIGHT] = 0;
  if (p.noKnuckles) for (const i of [LM.LEFT_INDEX, LM.RIGHT_INDEX, LM.LEFT_PINKY, LM.RIGHT_PINKY]) vis[i] = 0.1;
  const proj = { cx: 0.5, cy: 0.5, scale: 0.4 };
  const frame = buildFrame(pts, t, proj, vis);
  if (p.modelChin) {
    const [x, y, z] = pts[CHIN]!;
    frame.chin = { x: proj.cx + x * proj.scale, y: proj.cy + y * proj.scale, z, visibility: 0.99 };
  }
  return frame;
}

// ---------------------------------------------------------------------------
// Push-up
// ---------------------------------------------------------------------------
export interface PushupPose {
  elbow: number; // inner elbow angle, both arms unless elbowR given (180 = straight)
  elbowR?: number;
  variant?: "standard" | "knee" | "incline";
  /** Bend at the hip (degrees): + = hips sag below the shoulder→ankle line, − = pike. */
  hipBend?: number;
  /** Head angle from the trunk line (degrees): + = dropped towards the floor, − = craned up. */
  head?: number;
  view?: "side" | "front";
  /** Body yaw to the camera (90 = side-on, 0 = head towards the camera); overrides `view`. */
  yaw?: number;
  wristVis?: number;
  earVis?: number;
  /** Visibility of the right arm (shoulder, elbow, wrist): hidden behind the body. */
  rightArmVis?: number;
}

/**
 * A push-up seen side-on (the head towards +x, y down, the floor at y = 0, left
 * side at +z). Forearms vertical over the hands; the upper arm turns about the
 * elbow, so at 90° it is parallel to the floor. The body is a straight
 * shoulder→ankle line (shoulder→knee on the knees) broken at the hip by `hipBend`.
 * Incline: the hands are on a 45 cm bench.
 */
export function pushupFrame(p: PushupPose, t: number): PoseFrame {
  const F = 0.27, U = 0.3, T = 0.5;
  const variant = p.variant ?? "standard";
  const handY = -(0.04 + (variant === "incline" ? 0.45 : 0));
  const pts: Partial<Record<number, V3>> = {};

  // Arms: each its own shoulder (an uneven push-up rolls the shoulders).
  const shoulders: V3[] = [];
  for (const side of [1, -1]) {
    const isLeft = side === 1;
    const phi = (180 - (isLeft ? p.elbow : (p.elbowR ?? p.elbow))) * DEG;
    const wrist: V3 = [0, handY, 0.18 * side];
    const elbow = add(wrist, [0, -F, 0]);
    const shoulder = add(elbow, [U * Math.sin(phi), -U * Math.cos(phi), 0]);
    shoulders.push(shoulder);
    pts[isLeft ? LM.LEFT_WRIST : LM.RIGHT_WRIST] = wrist;
    pts[isLeft ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW] = elbow;
    pts[isLeft ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER] = shoulder;
    pts[isLeft ? LM.LEFT_INDEX : LM.RIGHT_INDEX] = add(wrist, [0.08, 0.02, -0.02 * side]);
    pts[isLeft ? LM.LEFT_PINKY : LM.RIGHT_PINKY] = add(wrist, [0.06, 0.02, 0.02 * side]);
  }
  const S: [number, number] = [(shoulders[0][0] + shoulders[1][0]) / 2, (shoulders[0][1] + shoulders[1][1]) / 2];

  // Body line: shoulder → anchor (ankle, or knee on the knees), broken at the hip.
  const Lg = variant === "knee" ? 0.45 : 0.9;
  const anchorY = variant === "knee" ? -0.05 : -0.08;
  const beta = (p.hipBend ?? 0) * DEG;
  const D = Math.sqrt(T * T + Lg * Lg + 2 * T * Lg * Math.cos(beta));
  const sinA = Math.max(-1, Math.min(1, (anchorY - S[1]) / D));
  const A: [number, number] = [S[0] - D * Math.sqrt(1 - sinA * sinA), anchorY];
  const u: [number, number] = [(A[0] - S[0]) / D, (A[1] - S[1]) / D];
  // Perpendicular to the body line pointing down (towards the floor, +y).
  const down: [number, number] = u[0] < 0 ? [u[1], -u[0]] : [-u[1], u[0]];
  const gamma = Math.acos(Math.max(-1, Math.min(1, (T * T + D * D - Lg * Lg) / (2 * T * D)))) * Math.sign(beta);
  const H: [number, number] = [
    S[0] + T * (Math.cos(gamma) * u[0] + Math.sin(gamma) * down[0]),
    S[1] + T * (Math.cos(gamma) * u[1] + Math.sin(gamma) * down[1]),
  ];
  let knee: [number, number];
  let ankle: [number, number];
  if (variant === "knee") {
    knee = A;
    ankle = [A[0] - 0.42, -0.07]; // shin lying back along the floor
  } else {
    ankle = A;
    knee = [(H[0] + A[0]) / 2, (H[1] + A[1]) / 2];
  }
  const toe: [number, number] = variant === "knee" ? [ankle[0] - 0.12, -0.03] : [ankle[0] + 0.05, -0.02];
  const heel: [number, number] = variant === "knee" ? [ankle[0] + 0.02, -0.1] : [ankle[0] - 0.05, ankle[1] - 0.04];
  for (const side of [1, -1]) {
    const isLeft = side === 1;
    const z = 0.1 * side;
    pts[isLeft ? LM.LEFT_HIP : LM.RIGHT_HIP] = [H[0], H[1], z];
    pts[isLeft ? LM.LEFT_KNEE : LM.RIGHT_KNEE] = [knee[0], knee[1], z];
    pts[isLeft ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE] = [ankle[0], ankle[1], z];
    pts[isLeft ? LM.LEFT_HEEL : LM.RIGHT_HEEL] = [heel[0], heel[1], z];
    pts[isLeft ? LM.LEFT_FOOT_INDEX : LM.RIGHT_FOOT_INDEX] = [toe[0], toe[1], z];
  }

  // Head: ears 22 cm beyond the shoulders along the trunk, turned by `head` towards the floor.
  const tl = Math.hypot(S[0] - H[0], S[1] - H[1]);
  const tr: [number, number] = [(S[0] - H[0]) / tl, (S[1] - H[1]) / tl];
  const td: [number, number] = tr[0] > 0 ? [-tr[1], tr[0]] : [tr[1], -tr[0]];
  const h = (p.head ?? 0) * DEG;
  const dir: [number, number] = [Math.cos(h) * tr[0] + Math.sin(h) * td[0], Math.cos(h) * tr[1] + Math.sin(h) * td[1]];
  const ear: [number, number] = [S[0] + 0.22 * dir[0], S[1] + 0.22 * dir[1]];
  // Face towards the floor: the nose sits 8 cm "below" the ears and a bit ahead.
  const nose: [number, number] = [ear[0] + 0.03 * dir[0] + 0.08 * (Math.cos(h) * td[0] - Math.sin(h) * tr[0]), ear[1] + 0.03 * dir[1] + 0.08 * (Math.cos(h) * td[1] - Math.sin(h) * tr[1])];
  pts[LM.LEFT_EAR] = [ear[0], ear[1], 0.075];
  pts[LM.RIGHT_EAR] = [ear[0], ear[1], -0.075];
  pts[LM.NOSE] = [nose[0], nose[1], 0];

  const yaw = p.yaw ?? (p.view === "front" ? 0 : 90);
  if (yaw !== 90) turn(pts, yaw - 90);

  const vis: Partial<Record<number, number>> = {};
  if (p.wristVis !== undefined) vis[LM.LEFT_WRIST] = vis[LM.RIGHT_WRIST] = p.wristVis;
  if (p.earVis !== undefined) vis[LM.LEFT_EAR] = vis[LM.RIGHT_EAR] = p.earVis;
  if (p.rightArmVis !== undefined) for (const i of [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST]) vis[i] = p.rightArmVis;
  return buildFrame(pts, t, { cx: 0.72, cy: 0.75, scale: 0.4 }, vis);
}

/** Linear ramp of values from a to b (inclusive) with roughly `step` spacing. */
export function ramp(a: number, b: number, step = 5): number[] {
  const n = Math.max(1, Math.round(Math.abs(b - a) / step));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
}

/** Keyframes → dense sequence, e.g. [175, 85, 175]. */
export function path(keys: number[], step = 5): number[] {
  const out: number[] = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const seg = ramp(keys[i], keys[i + 1], step);
    out.push(...(i === 0 ? seg : seg.slice(1)));
  }
  return out;
}

/**
 * Move / resize a synthetic person in the image (world coords untouched), e.g.
 * to put a second person in the frame. `dx` shifts, `scale` grows the person
 * around their feet (bigger = closer to the camera).
 */
export function placeInImage(f: PoseFrame, dx: number, scale = 1): PoseFrame {
  const ax = 0.5, ay = 0.9;
  return {
    ...f,
    image: f.image.map((l) => ({ ...l, x: ax + (l.x - ax) * scale + dx, y: ay + (l.y - ay) * scale })),
  };
}

// ---------------------------------------------------------------------------
// Real-world disturbances: landmark noise, a rolled camera
// ---------------------------------------------------------------------------

/** Deterministic random numbers (Park–Miller), so noisy tests are reproducible. */
export function seededRandom(seed: number) {
  let x = Math.max(1, Math.floor(seed) % 2147483647);
  const uniform = () => {
    x = (x * 16807) % 2147483647;
    return x / 2147483647;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform());
  return { uniform, gauss };
}

/**
 * Pose-model jitter: `sigma` meters on every world coordinate (depth `zFactor`×
 * noisier, the weakest axis of single-camera 3D) and the same amount on the
 * image (`imageScale` = image units per meter of the synthetic projection).
 */
export function withNoise(f: PoseFrame, sigma: number, random: ReturnType<typeof seededRandom>, imageScale = 0.4, zFactor = 3): PoseFrame {
  const g = random.gauss;
  return {
    ...f,
    world: f.world.map((l) => ({ ...l, x: l.x + g() * sigma, y: l.y + g() * sigma, z: l.z + g() * sigma * zFactor })),
    image: f.image.map((l) => ({ ...l, x: l.x + (g() * sigma * imageScale) / f.aspect, y: l.y + g() * sigma * imageScale })),
  };
}

/**
 * The camera rolled by `deg` (clockwise in the picture for positive values):
 * the image rotates about its centre and the camera-aligned world landmarks
 * rotate about the viewing axis.
 */
export function rollCamera(f: PoseFrame, deg: number): PoseFrame {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const k = f.aspect, cx = 0.5 * k, cy = 0.5;
  return {
    ...f,
    image: f.image.map((l) => {
      const X = l.x * k - cx, Y = l.y - cy;
      return { ...l, x: (cx + X * c - Y * s) / k, y: cy + X * s + Y * c };
    }),
    world: f.world.map((l) => ({ ...l, x: l.x * c - l.y * s, y: l.x * s + l.y * c })),
  };
}

/**
 * Still background of a pull-up clip (square, like pullupFrame's aspect 1): a dark
 * bar `thickness` px thick across the picture at height `barY` (normalized), on a
 * lightly noisy wall.
 */
export function barBackground(barY: number, size = 320, thickness = 4): GrayImage {
  const data = new Uint8Array(size * size);
  let s = 7;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const noise = ((s / 2 ** 32) - 0.5) * 16;
      data[y * size + x] = Math.round((Math.abs(y - barY * size) <= thickness / 2 ? 40 : 170) + noise);
    }
  }
  return { width: size, height: size, data };
}
