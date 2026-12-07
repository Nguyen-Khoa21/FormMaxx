import { describe, expect, it } from "vitest";
import { squatFrame } from "../test/synth";
import { alignToSubject } from "./alignImported";
import type { PoseClip } from "./extractSequence";
import type { TrackedClip } from "./selectSubject";
import type { PoseFrame } from "./types";

const at = (dx: number): PoseFrame => {
  const f = squatFrame({ knee: 170 }, 0);
  return { ...f, image: f.image.map((l) => ({ ...l, x: l.x + dx })) };
};
const clip = (candidates: PoseFrame[][], frameDurationMs = 33.3): PoseClip => ({
  candidates,
  frameDurationMs,
  fps: 1000 / frameDurationMs,
  durationMs: candidates.length * frameDurationMs,
  width: 1280,
  height: 720,
  engine: "x",
});

describe("alignToSubject", () => {
  const athlete = at(0);
  const passerBy = at(0.4);
  const browser = clip([[athlete, passerBy], [athlete, passerBy], [passerBy], [athlete]]);
  const tracked: TrackedClip = {
    subject: [athlete, athlete, null, athlete],
    others: [[passerBy], [passerBy], [passerBy], []],
    occluded: [false, false, true, false],
    people: 2,
  };

  it("keeps the 3D pose where it is the athlete, drops it where it followed someone else or the athlete was hidden", () => {
    const sam = clip([[at(0.01)], [at(0.4)], [at(0.4)], []]);
    const out = alignToSubject(sam, browser, tracked);
    expect(out.subject.map((p) => p !== null)).toEqual([true, false, false, false]);
    expect(out.occluded).toEqual([false, true, true, false]);
    expect(out.others[1]).toHaveLength(2); // the passer-by, as MediaPipe and as the 3D model saw them
    expect(out.people).toBe(2);
  });

  it("maps frames by time when the two runs have different frame rates", () => {
    // 3D run at half the frame rate: its frame 1 covers browser frames 2–3 (centre in frame 3).
    const sam = clip([[at(0)], [at(0)]], 66.6);
    const out = alignToSubject(sam, browser, tracked);
    expect(out.subject.map((p) => p !== null)).toEqual([true, true]);
  });

  it("keeps the 3D pose where the browser lost the athlete without anyone in front", () => {
    const lost: TrackedClip = { ...tracked, subject: [null, null, null, null], occluded: [false, false, false, false] };
    const out = alignToSubject(clip([[at(0)]]), browser, lost);
    expect(out.subject[0]).not.toBeNull();
  });
});
