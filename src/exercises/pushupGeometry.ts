/**
 * Push-up measurements in the body's own frame (docs/technical-plan.md §3.4).
 *
 * There are no upright frames and no floor detection, so the hands stand in for
 * the floor: the floor line runs from the hands to the toes (to the knees on the
 * knees), "up" is perpendicular to it towards the shoulders, and "down across
 * the body" is perpendicular to the body line towards the floor. Nothing here
 * uses gravity or the camera direction, so the numbers are the same with a
 * rolled camera and, with 3D points, from any camera angle.
 *
 * Points are either image points (x scaled by the aspect ratio, z = 0: a side
 * view) or world points (3D body model, L/R midpoints).
 */

export interface V {
  x: number;
  y: number;
  z: number;
}

const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: V) => Math.hypot(a.x, a.y, a.z);
const cross = (a: V, b: V): V => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: V): V | null => {
  const n = norm(a);
  return n > 1e-9 ? scale(a, 1 / n) : null;
};
/** The part of `a` perpendicular to the unit vector `u`, normalized. */
const perpUnit = (a: V, u: V): V | null => unit(sub(a, scale(u, dot(a, u))));
const DEG = 180 / Math.PI;

/**
 * "Up" from the floor: perpendicular to the floor line (hands → toes) towards the
 * shoulders. In 3D, also perpendicular to the line across the body (`lateral`,
 * e.g. left wrist − right wrist), which pins it down even when the shoulders are
 * not straight above the line; in a side-view image the plane does that.
 */
export function upNormal(wrist: V, floorEnd: V, shoulder: V, lateral?: V | null): V | null {
  const f = unit(sub(floorEnd, wrist));
  const toShoulder = sub(shoulder, wrist);
  if (!f) return null;
  let n: V | null = null;
  if (lateral) {
    const l = perpUnit(lateral, f);
    if (l) n = unit(cross(f, l));
  }
  n ??= perpUnit(toShoulder, f);
  if (!n) return null;
  return dot(n, toShoulder) < 0 ? scale(n, -1) : n;
}

/** Perpendicular to `line` (unit), pointing away from `up`: "down" across the body line. */
function downAcross(line: V, up: V): V | null {
  return perpUnit(scale(up, -1), line);
}

export interface PushupPoints {
  shoulder: V;
  wrist: V;
  /** Toe (ankle if no toe) for standard / incline, knee for knee push-ups. */
  floorEnd: V;
  elbow?: V | null;
  hip?: V | null;
  /** End of the body line: ankle, or knee on the knees. */
  anchor?: V | null;
  ear?: V | null;
  /** 3D only: a vector across the body (left − right wrists or shoulders). */
  lateral?: V | null;
}

export interface PushupMeasures {
  /** Upper arm vs the floor line (degrees): 0 = parallel, + = elbow above the shoulder (deeper). */
  upperArmDeg: number;
  /** Shoulder height above the hand level, in upper-arm lengths. */
  shoulderAboveHands: number;
  /** Hip's distance from the shoulder→anchor line in torso lengths: + = below it (sag), − = above (pike). */
  hipOffset: number;
  /** Ear from the trunk line (hip→shoulder, extended), degrees: + = dropped towards the floor, − = craned up. */
  headDeg: number;
  /** Bend at the hip (180 − shoulder-hip-anchor angle), signed like hipOffset. */
  hipBend: number;
}

export function measurePushup(p: PushupPoints): PushupMeasures {
  const out: PushupMeasures = { upperArmDeg: NaN, shoulderAboveHands: NaN, hipOffset: NaN, headDeg: NaN, hipBend: NaN };
  const n = upNormal(p.wrist, p.floorEnd, p.shoulder, p.lateral);
  if (!n) return out;

  if (p.elbow) {
    const arm = sub(p.elbow, p.shoulder);
    const len = norm(arm);
    if (len > 1e-9) {
      out.upperArmDeg = Math.asin(Math.max(-1, Math.min(1, dot(arm, n) / len))) * DEG;
      out.shoulderAboveHands = dot(sub(p.shoulder, p.wrist), n) / len;
    }
  }

  if (p.hip && p.anchor) {
    const torso = sub(p.hip, p.shoulder);
    const tLen = norm(torso);
    const line = unit(sub(p.anchor, p.shoulder));
    const d = line && downAcross(line, n);
    if (d && tLen > 1e-9) {
      out.hipOffset = dot(torso, d) / tLen;
      const toAnchor = sub(p.anchor, p.hip);
      const aLen = norm(toAnchor);
      if (aLen > 1e-9) {
        const inner = Math.acos(Math.max(-1, Math.min(1, dot(scale(torso, -1), toAnchor) / (tLen * aLen)))) * DEG;
        out.hipBend = (180 - inner) * (out.hipOffset < 0 ? -1 : 1);
      }
    }
  }

  if (p.hip && p.ear) {
    const t = unit(sub(p.shoulder, p.hip));
    const d = t && downAcross(t, n);
    if (t && d) {
      const e = sub(p.ear, p.shoulder);
      out.headDeg = Math.atan2(dot(e, d), dot(e, t)) * DEG;
    }
  }
  return out;
}

/**
 * Height of `knee` above the floor line, in shin lengths: about 0 on the knees,
 * clearly above on the toes.
 */
export function kneeLift(p: { wrist: V; toe: V; shoulder: V; knee: V; ankle: V; lateral?: V | null }): number {
  const n = upNormal(p.wrist, p.toe, p.shoulder, p.lateral);
  const shin = norm(sub(p.knee, p.ankle));
  if (!n || shin < 1e-9) return NaN;
  return dot(sub(p.knee, p.wrist), n) / shin;
}

/**
 * How much higher the hands are than the feet (degrees), with "up" = −y (image,
 * or a world frame from a level camera): ~0 with the hands on the floor, clearly
 * positive with them on a bench.
 */
export function handElevationDeg(wrist: V, foot: V): number {
  const rise = foot.y - wrist.y;
  const run = Math.hypot(foot.x - wrist.x, foot.z - wrist.z);
  if (run < 1e-9 && Math.abs(rise) < 1e-9) return NaN;
  return Math.atan2(rise, run) * DEG;
}
