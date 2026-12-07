import { TRACKING_CONFIG, COMMON_CONFIG } from "../exercises/config";
import { imageDistance, midpoint } from "../geometry/angles";
import { LM } from "./landmarks";
import type { PoseFrame } from "./types";

/**
 * Who is the athlete?
 *
 * The model returns everyone it sees in a frame, in no particular order. Over
 * the whole clip we:
 *  1. link people frame to frame into tracks (by hip position and body size),
 *  2. pick the athlete's track: present most of the clip, close to the camera,
 *     and staying in place — a passer-by is brief and travels sideways,
 *  3. flag frames where the athlete is hidden by someone in front of them.
 *
 * Pure function over stored detections, so re-picking (e.g. the user clicks on
 * another person) does not need the model again.
 */

export interface SubjectPick {
  /** Frame index the user clicked on. */
  frame: number;
  /** Normalized image coords (0..1) of the click. */
  x: number;
  y: number;
}

export interface TrackedClip {
  /** The athlete per frame; null when not found or hidden. */
  subject: (PoseFrame | null)[];
  /** Everyone else per frame (drawn greyed out). */
  others: PoseFrame[][];
  /** The athlete is hidden by another person in this frame. */
  occluded: boolean[];
  /** Number of distinct people seen in the clip (ignoring one-off noise). */
  people: number;
}

interface Features {
  /** Mid-hip, x scaled by aspect (units of image height). */
  cx: number;
  cy: number;
  /** Torso length, units of image height. */
  torso: number;
  box: { x0: number; y0: number; x1: number; y1: number };
}

interface Track {
  frames: number[];
  /** Candidate index within each frame, parallel to `frames`. */
  members: number[];
  feats: Features[];
  /** Someone else's box overlaps this person in that frame (their pose may be distorted). */
  crowded: boolean[];
}

const MIN_TORSO = 1e-3;

function features(p: PoseFrame): Features {
  const im = p.image;
  const a = p.aspect;
  const hip = midpoint(im[LM.LEFT_HIP], im[LM.RIGHT_HIP]);
  const sh = midpoint(im[LM.LEFT_SHOULDER], im[LM.RIGHT_SHOULDER]);
  const seen = im.filter((l) => l.visibility >= COMMON_CONFIG.minVisibility);
  const pts = seen.length >= 4 ? seen : im;
  const xs = pts.map((l) => l.x * a);
  const ys = pts.map((l) => l.y);
  return {
    cx: hip.x * a,
    cy: hip.y,
    torso: Math.max(MIN_TORSO, imageDistance(sh, hip, a)),
    box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
  };
}

/** How different two detections are: centre jump in torso lengths + relative size change. */
function cost(prev: Features, next: Features): number {
  const jump = Math.hypot(next.cx - prev.cx, next.cy - prev.cy) / prev.torso;
  return jump + Math.abs(Math.log(next.torso / prev.torso));
}

const boxArea = (b: Features["box"]) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

/** Share of `a`'s box covered by `b`. */
function coverage(a: Features["box"], b: Features["box"]): number {
  const area = boxArea(a);
  if (area === 0) return 0;
  const inter = boxArea({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
  return inter / area;
}

/** Does anyone else in the frame overlap detection `k`? */
function crowdedAt(frame: Features[], k: number): boolean {
  return frame.some((o, j) => j !== k && coverage(frame[k].box, o.box) > 0);
}

function frameTime(candidates: PoseFrame[][], i: number, fallbackMs: number): number {
  return candidates[i][0]?.timestamp ?? i * fallbackMs;
}

/** Only extrapolate motion from two detections this close together... */
const MAX_VELOCITY_BASE_MS = 200;
/** ...and at most this many of their intervals ahead. */
const MAX_EXTRAPOLATION = 3;

/**
 * Where the track's person should be at `now`: a walker keeps walking. Without
 * this, a walker passing right over a spot where someone was last seen looks
 * like that someone.
 */
function predicted(tr: Track, now: number, time: (frame: number) => number): Features {
  const n = tr.feats.length;
  const last = tr.feats[n - 1];
  if (n < 2) return last;
  const prev = tr.feats[n - 2];
  const t1 = time(tr.frames[n - 1]);
  const dt = t1 - time(tr.frames[n - 2]);
  if (dt <= 0 || dt > MAX_VELOCITY_BASE_MS) return last;
  const k = Math.min(MAX_EXTRAPOLATION, (now - t1) / dt);
  return { ...last, cx: last.cx + (last.cx - prev.cx) * k, cy: last.cy + (last.cy - prev.cy) * k };
}

/** Typical frame spacing (ms), for frames where nobody was seen (no timestamp). */
function frameSpacing(candidates: PoseFrame[][]): number {
  const stamps = candidates.flatMap((f, i) => (f[0] ? [[i, f[0].timestamp] as const] : []));
  if (stamps.length < 2) return 33;
  const [i0, t0] = stamps[0];
  const [i1, t1] = stamps[stamps.length - 1];
  return (t1 - t0) / Math.max(1, i1 - i0) || 33;
}

function buildTracks(candidates: PoseFrame[][], feats: Features[][]): Track[] {
  const c = TRACKING_CONFIG;
  const tracks: Track[] = [];
  const spacing = frameSpacing(candidates);

  const time = (frame: number) => frameTime(candidates, frame, spacing);

  for (let i = 0; i < candidates.length; i++) {
    const now = time(i);
    const pairs: { t: number; k: number; rank: number }[] = [];
    tracks.forEach((tr, t) => {
      const gapMs = now - time(tr.frames[tr.frames.length - 1]);
      if (gapMs > c.maxGapMs) return;
      const extra = c.matchCostPerSecondGap * (gapMs / 1000);
      const expected = predicted(tr, now, time);
      feats[i].forEach((f, k) => {
        const d = cost(expected, f);
        // A track not seen for a while may still take a detection, but one seen
        // just now has priority over it at a similar distance.
        if (d <= c.matchMaxCost + extra) pairs.push({ t, k, rank: d + extra });
      });
    });
    pairs.sort((a, b) => a.rank - b.rank);
    const usedT = new Set<number>();
    const usedK = new Set<number>();
    for (const p of pairs) {
      if (usedT.has(p.t) || usedK.has(p.k)) continue;
      usedT.add(p.t);
      usedK.add(p.k);
      const tr = tracks[p.t];
      tr.frames.push(i);
      tr.members.push(p.k);
      tr.feats.push(feats[i][p.k]);
      tr.crowded.push(crowdedAt(feats[i], p.k));
    }
    feats[i].forEach((f, k) => {
      if (!usedK.has(k)) tracks.push({ frames: [i], members: [k], feats: [f], crowded: [crowdedAt(feats[i], k)] });
    });
  }
  return tracks;
}

const meanTorso = (t: Track) => t.feats.reduce((s, f) => s + f.torso, 0) / t.feats.length;

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

/** Where the person usually is: median hip position and size. */
function home(t: Track): Features {
  const m = (pick: (f: Features) => number) => quantile(t.feats.map(pick), 0.5);
  return { ...t.feats[0], cx: m((f) => f.cx), cy: m((f) => f.cy), torso: m((f) => f.torso) };
}

/**
 * Sideways travel in torso lengths, measured on frames where nobody overlaps the
 * person: a half-covered athlete's pose can get dragged off to the side, a walker
 * travels across the frame either way. Twice the interquartile range = the full
 * range for steady walking, and robust to a few odd frames.
 */
function drift(t: Track): number {
  const clean = t.feats.filter((_, j) => !t.crowded[j]);
  const xs = (clean.length >= TRACKING_CONFIG.minTrackFrames ? clean : t.feats).map((f) => f.cx);
  return (2 * (quantile(xs, 0.75) - quantile(xs, 0.25))) / meanTorso(t);
}

/**
 * Up-and-down movement of the hips in torso lengths (10th–90th percentile): the
 * athlete is the one doing reps; a coach or bystander mostly stands still.
 */
function activity(t: Track): number {
  const ys = t.feats.map((f) => f.cy);
  return Math.min(TRACKING_CONFIG.maxActivityBonus, (quantile(ys, 0.9) - quantile(ys, 0.1)) / meanTorso(t));
}

function score(t: Track, totalFrames: number): number {
  const presence = t.frames.length / totalFrames;
  const walking = Math.max(0, drift(t) - TRACKING_CONFIG.maxHorizontalDrift);
  return (presence * meanTorso(t) * (1 + activity(t))) / (1 + walking);
}

/** Last athlete detection before frame `i` and first one after it. */
function neighbours(frames: number[], feats: Features[], i: number) {
  let before: Features | undefined;
  let after: Features | undefined;
  for (let n = 0; n < frames.length; n++) {
    if (frames[n] < i) before = feats[n];
    else if (frames[n] > i) {
      after = feats[n];
      break;
    }
  }
  return { before, after };
}

/**
 * The athlete can vanish longer than `maxGapMs` (someone stands in front of them
 * for a few seconds). Join back stationary tracks that pick up where they left off.
 */
function stitch(main: Track, rest: Track[]): Track {
  const c = TRACKING_CONFIG;
  let merged = main;
  const pending = [...rest].sort((a, b) => b.frames.length - a.frames.length);
  let changed = true;
  while (changed) {
    changed = false;
    for (let n = 0; n < pending.length; n++) {
      const t = pending[n];
      const own = new Set(merged.frames);
      if (t.frames.some((f) => own.has(f)) || drift(t) > c.maxHorizontalDrift) continue;
      const first = t.frames[0];
      const last = t.frames[t.frames.length - 1];
      const { before } = neighbours(merged.frames, merged.feats, first);
      const { after } = neighbours(merged.frames, merged.feats, last);
      // Must fit in a gap of the athlete's track: nothing of the athlete inside [first, last].
      if (merged.frames.some((f) => f > first && f < last)) continue;
      const links = [
        before ? cost(before, t.feats[0]) : Infinity,
        after ? cost(t.feats[t.feats.length - 1], after) : Infinity,
        // The edges of a gap are often distorted poses: also compare usual spots
        // (only meaningful for someone who stays in place).
        drift(merged) <= c.maxHorizontalDrift ? cost(home(merged), home(t)) : Infinity,
      ];
      if (Math.min(...links) > c.stitchMaxCost) continue;
      const entries = (tr: Track) => tr.frames.map((f, j) => ({ f, m: tr.members[j], x: tr.feats[j], c: tr.crowded[j] }));
      const order = [...entries(merged), ...entries(t)].sort((a, b) => a.f - b.f);
      merged = { frames: order.map((o) => o.f), members: order.map((o) => o.m), feats: order.map((o) => o.x), crowded: order.map((o) => o.c) };
      pending.splice(n, 1);
      changed = true;
      break;
    }
  }
  return merged;
}

function trackAt(tracks: Track[], feats: Features[][], pick: SubjectPick, aspect: number): Track | undefined {
  const here = feats[pick.frame];
  if (!here?.length) return undefined;
  const px = pick.x * aspect;
  const py = pick.y;
  // Prefer the person whose box contains the click; among those (or if none), the nearest hip.
  const inside = (f: Features) => px >= f.box.x0 && px <= f.box.x1 && py >= f.box.y0 && py <= f.box.y1;
  const dist = (f: Features) => Math.hypot(f.cx - px, f.cy - py);
  let best = -1;
  here.forEach((f, k) => {
    if (best < 0) best = k;
    else {
      const b = here[best];
      if (inside(f) !== inside(b) ? inside(f) : dist(f) < dist(b)) best = k;
    }
  });
  return tracks.find((t) => t.frames.some((f, j) => f === pick.frame && t.members[j] === best));
}

export function selectSubject(candidates: PoseFrame[][], opts: { pick?: SubjectPick | null } = {}): TrackedClip {
  const n = candidates.length;
  const empty: TrackedClip = {
    subject: candidates.map(() => null),
    others: candidates.map((f) => [...f]),
    occluded: candidates.map(() => false),
    people: 0,
  };
  if (n === 0) return empty;

  const feats = candidates.map((f) => f.map(features));
  const tracks = buildTracks(candidates, feats);
  const real = tracks.filter((t) => t.frames.length >= TRACKING_CONFIG.minTrackFrames);
  if (tracks.length === 0) return empty;

  const aspect = candidates.find((f) => f.length)?.[0].aspect ?? 1;
  const picked = opts.pick ? trackAt(tracks, feats, opts.pick, aspect) : undefined;
  const pool = real.length ? real : tracks;
  const chosen = picked ?? pool.reduce((a, b) => (score(b, n) > score(a, n) ? b : a));
  const athlete = stitch(
    chosen,
    tracks.filter((t) => t !== chosen),
  );

  const subject: (PoseFrame | null)[] = candidates.map(() => null);
  const occluded = candidates.map(() => false);
  const mine = new Map<number, number>();
  athlete.frames.forEach((f, j) => mine.set(f, athlete.members[j]));

  const others = candidates.map((frame, i) => frame.filter((_, k) => mine.get(i) !== k));
  const usual = home(athlete);
  // Only someone who normally stays in place can be "pushed off" their spot
  // (the user may have clicked on a person who walks).
  const stationary = drift(athlete) <= TRACKING_CONFIG.maxHorizontalDrift;
  // Who is walking past: their pose distorts the athlete's as soon as they touch.
  const moving = new Set<string>();
  for (const t of tracks) {
    if (drift(t) > TRACKING_CONFIG.maxHorizontalDrift) t.frames.forEach((f, j) => moving.add(`${f}:${t.members[j]}`));
  }
  // When someone stands right in front, the model sometimes sees nobody at all for a moment.
  const nearFrames = Math.max(1, Math.round(TRACKING_CONFIG.passerByNearMs / frameSpacing(candidates)));
  const someoneElseNear = (i: number) => {
    for (let j = Math.max(0, i - nearFrames); j <= Math.min(n - 1, i + nearFrames); j++) if (others[j].length) return true;
    return false;
  };
  for (let i = 0; i < n; i++) {
    const k = mine.get(i);
    if (k === undefined) {
      // Athlete not found while someone else is (or just was) there: most likely blocked from view.
      const { before, after } = neighbours(athlete.frames, athlete.feats, i);
      occluded[i] = before !== undefined && after !== undefined && someoneElseNear(i);
      continue;
    }
    const me = feats[i][k];
    const margin = TRACKING_CONFIG.passerByMargin * me.torso;
    const near = { x0: me.box.x0 - margin, y0: me.box.y0 - margin, x1: me.box.x1 + margin, y1: me.box.y1 + margin };
    const blocked = candidates[i].some((_, o) => {
      if (o === k) return false;
      const them = feats[i][o];
      if (them.torso < me.torso * TRACKING_CONFIG.occluderMinSizeRatio) return false; // behind the athlete
      if (coverage(me.box, them.box) >= TRACKING_CONFIG.occlusionOverlap) return true;
      return moving.has(`${i}:${o}`) && coverage(near, them.box) > 0;
    });
    // Partly covered, the model may still return the athlete but drag the guessed
    // pose off to the side: far from their usual spot while someone is near = don't trust it.
    const displaced = stationary && others[i].length > 0 && Math.abs(me.cx - usual.cx) / usual.torso > TRACKING_CONFIG.maxHorizontalDrift;
    occluded[i] = blocked || displaced;
    subject[i] = occluded[i] ? null : candidates[i][k];
  }

  // A passer-by right in front is often not a separate detection at all but merged
  // into the athlete's pose: don't judge form on those frames either.
  const own = candidates.map((frame, i) => (mine.has(i) ? frame[mine.get(i)!] : null));
  mixedUp(own, usual.torso, frameSpacing(candidates)).forEach((bad, i) => {
    if (!bad) return;
    occluded[i] = true;
    subject[i] = null;
  });

  return { subject, others, occluded, people: countPeople(athlete, real) };
}

/** Left/right landmark pairs whose order shows which way the athlete faces. */
const SIDE_PAIRS = [
  [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER],
  [LM.LEFT_HIP, LM.RIGHT_HIP],
] as const;

/** Sideways distance from the left to the right landmark (signed, units of image height). */
const sideWidth = (p: PoseFrame, [l, r]: (typeof SIDE_PAIRS)[number]) => (p.image[r].x - p.image[l].x) * p.aspect;

/**
 * Frames where the athlete's pose is mixed up with someone else's: the model
 * fuses two overlapping people into one pose, which shows up as the athlete's
 * left and right suddenly swapping places — compared with the frames around it,
 * so turning around (walking up to the bar, walking off) slowly changes what is
 * "usual" and is not flagged. Such frames come in bursts, so the frames in
 * between are flagged too.
 */
function mixedUp(poses: (PoseFrame | null)[], torso: number, spacingMs: number): boolean[] {
  const c = TRACKING_CONFIG;
  const flags = poses.map(() => false);
  const reach = Math.max(1, Math.round(c.mixedUpWindowMs / spacingMs));
  for (const pair of SIDE_PAIRS) {
    const widths = poses.map((p) => (p ? sideWidth(p, pair) : null));
    widths.forEach((w, i) => {
      if (w === null) return;
      const around: number[] = [];
      for (let j = Math.max(0, i - reach); j <= Math.min(widths.length - 1, i + reach); j++) {
        const v = widths[j];
        if (j !== i && v !== null) around.push(v);
      }
      if (around.length < c.minTrackFrames) return;
      const usual = quantile(around, 0.5);
      if (Math.abs(usual) < c.minSideWidth * torso) return; // side view or turning: left/right overlap
      if (w / usual < -c.swappedSideShare) flags[i] = true;
    });
  }
  const maxGap = Math.round(c.mixedUpGapMs / spacingMs);
  let last = -Infinity;
  flags.forEach((bad, i) => {
    if (!bad) return;
    if (i - last - 1 <= maxGap) flags.fill(true, last + 1, i);
    last = i;
  });
  return flags;
}

/** Distinct people: the athlete plus everyone else, each person's pieces (split by long gaps) counted once. */
function countPeople(athlete: Track, real: Track[]): number {
  const covers = (whole: Track) => {
    const keys = new Set(whole.frames.map((f, j) => `${f}:${whole.members[j]}`));
    return (t: Track) => t.frames.every((f, j) => keys.has(`${f}:${t.members[j]}`));
  };
  let rest = real.filter((t) => !covers(athlete)(t));
  let people = 1;
  while (rest.length) {
    const [first, ...others] = [...rest].sort((a, b) => b.frames.length - a.frames.length);
    const inPerson = covers(stitch(first, others));
    rest = others.filter((t) => !inPerson(t));
    people++;
  }
  return people;
}

export interface FrameRange {
  /** First and last frame index, inclusive. */
  start: number;
  end: number;
}

/**
 * When other people were in the video (passing by, or hiding the athlete), as
 * frame ranges for the "someone walked past" notice. Ranges closer than
 * `mergeGap` frames are joined; blips shorter than a track are dropped.
 */
export function otherPeopleRanges(tracked: TrackedClip, mergeGap: number): FrameRange[] {
  if (tracked.people < 2) return [];
  const ranges: FrameRange[] = [];
  tracked.others.forEach((o, i) => {
    if (!o.length && !tracked.occluded[i]) return;
    const last = ranges[ranges.length - 1];
    if (last && i - last.end <= mergeGap + 1) last.end = i;
    else ranges.push({ start: i, end: i });
  });
  return ranges.filter((r) => r.end - r.start + 1 >= TRACKING_CONFIG.minTrackFrames);
}
