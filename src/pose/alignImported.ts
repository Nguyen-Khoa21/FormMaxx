import type { PoseClip } from "./extractSequence";
import { LM } from "./landmarks";
import type { TrackedClip } from "./selectSubject";
import type { Landmark, PoseFrame } from "./types";

/** Image distance (units of image height) between hip centres beyond which the poses are of two different people. */
const MIN_SAME_PERSON = 0.05;
/** …or this many torso lengths, whichever is larger. */
const SAME_PERSON_TORSOS = 0.6;

const mid = (a: Landmark, b: Landmark) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: { x: number; y: number }, b: { x: number; y: number }, aspect: number) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
const hips = (p: PoseFrame) => mid(p.image[LM.LEFT_HIP], p.image[LM.RIGHT_HIP]);
const torso = (p: PoseFrame) => dist(mid(p.image[LM.LEFT_SHOULDER], p.image[LM.RIGHT_SHOULDER]), hips(p), p.aspect);

/**
 * Poses computed elsewhere (one person per frame, e.g. SAM 3D Body) follow
 * whoever that pipeline picked — possibly a passer-by. The browser's tracking
 * (`selectSubject` over every person MediaPipe saw) decides who the athlete is:
 * frames where the imported pose is someone else are dropped, and frames where
 * the athlete is hidden stay hidden.
 */
export function alignToSubject(imported: PoseClip, browser: PoseClip, tracked: TrackedClip): TrackedClip {
  const n = imported.candidates.length;
  const last = tracked.subject.length - 1;
  const out: TrackedClip = { subject: [], others: [], occluded: [], people: tracked.people };
  for (let j = 0; j < n; j++) {
    const k = Math.min(last, Math.max(0, Math.floor(((j + 0.5) * imported.frameDurationMs) / browser.frameDurationMs)));
    const athlete = last >= 0 ? tracked.subject[k] : null;
    const hidden = last >= 0 && tracked.occluded[k];
    const others = last >= 0 ? [...tracked.others[k]] : [];
    const pose = imported.candidates[j][0] ?? null;
    let keep = pose !== null && !hidden;
    if (keep && pose && athlete) {
      const limit = Math.max(MIN_SAME_PERSON, SAME_PERSON_TORSOS * torso(athlete));
      keep = dist(hips(pose), hips(athlete), athlete.aspect) <= limit;
    }
    if (pose && !keep && !hidden) others.push(pose);
    out.subject.push(keep ? pose : null);
    // Following someone else counts as not seeing the athlete: reps there become uncertain, not faulty.
    out.occluded.push(hidden || (pose !== null && !keep));
    out.others.push(others);
  }
  return out;
}
