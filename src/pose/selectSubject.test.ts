import { describe, expect, it } from "vitest";
import { path, placeInImage, squatFrame } from "../test/synth";
import { otherPeopleRanges, selectSubject } from "./selectSubject";
import type { PoseFrame } from "./types";

const DT = 33;

/** Athlete squatting in place: two reps. */
const athleteClip = () => [...path([175, 90, 175, 90, 175]), 175, 175, 175].map((k, i) => squatFrame({ knee: k }, i * DT));

/** A standing person walking across the frame (left → right), a bit closer to the camera than the athlete. */
function passerBy(n: number, from: number, frames: number, scale = 1.1): (PoseFrame | null)[] {
  return Array.from({ length: n }, (_, i) => {
    if (i < from || i >= from + frames) return null;
    const dx = -0.8 + (1.6 * (i - from)) / (frames - 1);
    return placeInImage(squatFrame({ knee: 178 }, i * DT), dx, scale);
  });
}

describe("selectSubject", () => {
  it("keeps following the athlete while someone walks across the frame", () => {
    const athlete = athleteClip();
    const walker = passerBy(athlete.length, 10, 40);
    // MediaPipe returns people in no particular order: alternate who comes first.
    const candidates = athlete.map((a, i) => {
      const w = walker[i];
      if (!w) return [a];
      return i % 2 ? [a, w] : [w, a];
    });

    const out = selectSubject(candidates);
    expect(out.people).toBe(2);
    out.subject.forEach((s, i) => {
      if (s) expect(s).toBe(athlete[i]);
      if (walker[i]) expect(s).not.toBe(walker[i]);
    });
    // Frames before/after the walk are untouched...
    expect(out.subject.slice(0, 10)).toEqual(athlete.slice(0, 10));
    expect(out.occluded.slice(0, 10).some(Boolean)).toBe(false);
    // ...and while the walker passes right in front, the athlete counts as hidden.
    const crossing = 10 + 20; // walker's dx ≈ 0 here
    expect(out.occluded[crossing]).toBe(true);
    // First contact (walker's body just reaching the athlete's): the model's
    // guess for the athlete is already unreliable there.
    expect(out.occluded[24]).toBe(true);
    expect(out.occluded[25]).toBe(true);
    expect(out.subject[crossing]).toBeNull();
    expect(out.others[crossing]).toContain(walker[crossing]);
  });

  it("does not switch to the walker even if they are always listed first", () => {
    const athlete = athleteClip();
    // In the frame from the very first frame, so the walker is also the first track created.
    const walker = passerBy(athlete.length, 0, 30);
    const candidates = athlete.map((a, i) => (walker[i] ? [walker[i]!, a] : [a]));
    const out = selectSubject(candidates);
    out.subject.forEach((s, i) => {
      if (s) expect(s).toBe(athlete[i]);
    });
  });

  it("when the walker hides the athlete completely, those frames are marked hidden, not swapped", () => {
    const athlete = athleteClip();
    const walker = passerBy(athlete.length, 10, 40);
    // The model only sees the walker while they are right in front of the athlete.
    const candidates = athlete.map((a, i) => {
      const w = walker[i];
      if (!w) return [a];
      return i >= 26 && i <= 34 ? [w] : [a, w];
    });
    const out = selectSubject(candidates);
    for (let i = 26; i <= 34; i++) {
      expect(out.subject[i]).toBeNull();
      expect(out.occluded[i]).toBe(true);
    }
    expect(out.subject[40]).toBe(athlete[40]);
  });

  it("a walker crossing the spot where the hidden athlete was last seen does not take over the athlete", () => {
    // Same size and hip height as the athlete (standing between sets), so at the
    // crossing point the walker looks exactly like where the athlete was.
    const athlete = athleteClip().map((_, i) => squatFrame({ knee: 178 }, i * DT));
    const walker = passerBy(athlete.length, 10, 40, 1);
    // The model sees only the walker for over a second while they pass in front
    // (frames 20..55); they cross the athlete's last position around frame 30.
    const candidates = athlete.map((a, i) => {
      const w = walker[i];
      if (i >= 20 && i <= 55) return w ? [w] : [];
      return w ? [w, a] : [a];
    });
    const out = selectSubject(candidates);
    out.subject.forEach((s, i) => {
      if (s) expect(s).toBe(athlete[i]);
    });
    expect(out.subject[10]).toBe(athlete[10]);
    expect(out.subject[60]).toBe(athlete[60]);
    for (let i = 20; i <= 49; i++) expect(out.occluded[i]).toBe(true);
    expect(out.people).toBe(2);
  });

  it("a half-covered athlete whose pose gets dragged sideways is still the athlete (and those frames are not trusted)", () => {
    const athlete = athleteClip().map((_, i) => squatFrame({ knee: 178 }, i * DT));
    // The walker is there from the start, so the athlete is seen clearly only briefly before.
    const walker = passerBy(athlete.length, 0, 45, 1.05);
    // Once the walker starts covering them (frame 17), the model keeps "seeing"
    // the athlete but the guessed pose is pushed along ahead of the walker
    // (17..28); then only the walker is seen (29..39); then the athlete is clear again.
    const dragged = athlete.map((a, i) => (i >= 17 && i <= 28 ? placeInImage(a, 0.03 * (i - 16), 1 - 0.01 * (i - 16)) : a));
    const candidates = athlete.map((_, i) => {
      const w = walker[i];
      if (i >= 29 && i <= 39) return w ? [w] : [];
      return w ? [w, dragged[i]] : [dragged[i]];
    });
    const out = selectSubject(candidates);
    expect(out.subject[5]).toBe(athlete[5]);
    expect(out.subject[60]).toBe(athlete[60]);
    out.subject.forEach((s, i) => {
      if (s) expect(s).toBe(dragged[i]);
    });
    // Frames where the pose is dragged far off (> 1 torso) are not used.
    for (let i = 23; i <= 39; i++) expect(out.subject[i]).toBeNull();
    expect(out.people).toBe(2);
  });

  it("picks the athlete up again after a long gap (re-joins the track)", () => {
    const athlete = athleteClip();
    // 1.5 s with nobody detected — longer than the frame-to-frame gap tolerance.
    const candidates = athlete.map((a, i) => (i >= 20 && i < 65 ? [] : [a]));
    const out = selectSubject(candidates);
    expect(out.people).toBe(1);
    expect(out.subject[19]).toBe(athlete[19]);
    expect(out.subject[65]).toBe(athlete[65]);
    expect(out.occluded.some(Boolean)).toBe(false); // nobody else there: just missing, not hidden
  });

  it("someone standing still right next to the athlete (a coach) does not hide them", () => {
    const athlete = athleteClip();
    // Same size, boxes touching, but not moving.
    const coach = athlete.map((_, i) => placeInImage(squatFrame({ knee: 178 }, i * DT), 0.21));
    const out = selectSubject(athlete.map((a, i) => [a, coach[i]]));
    expect(out.subject).toEqual(athlete);
    expect(out.occluded.some(Boolean)).toBe(false);
  });

  it("a spotter standing behind the athlete does not hide them", () => {
    const athlete = athleteClip();
    const spotter = athlete.map((_, i) => placeInImage(squatFrame({ knee: 178 }, i * DT), 0.03, 0.8));
    const out = selectSubject(athlete.map((a, i) => [spotter[i], a]));
    expect(out.subject).toEqual(athlete);
    expect(out.occluded.some(Boolean)).toBe(false);
  });

  it("the user can click on another person to analyze them instead", () => {
    const athlete = athleteClip().map((f) => placeInImage(f, -0.25));
    const other = athlete.map((_, i) => placeInImage(squatFrame({ knee: 178 }, i * DT), 0.25, 0.9));
    const candidates = athlete.map((a, i) => [a, other[i]]);

    expect(selectSubject(candidates).subject[5]).toBe(athlete[5]);

    // Click on the other person's hip in frame 5.
    const hip = other[5].image[23];
    const picked = selectSubject(candidates, { pick: { frame: 5, x: hip.x, y: hip.y } });
    expect(picked.subject[5]).toBe(other[5]);
    expect(picked.subject[50]).toBe(other[50]);
  });

  it("clicking on someone who walks keeps them, and the athlete still counts as one person", () => {
    // Same clip as the walker hiding the athlete for over a second: the athlete is seen
    // in two separate pieces, the walker moves far from where they usually are.
    const athlete = athleteClip().map((_, i) => squatFrame({ knee: 178 }, i * DT));
    const walker = passerBy(athlete.length, 10, 40, 1);
    const candidates = athlete.map((a, i) => {
      const w = walker[i];
      if (i >= 20 && i <= 55) return w ? [w] : [];
      return w ? [w, a] : [a];
    });
    const hip = walker[15]!.image[23];
    const out = selectSubject(candidates, { pick: { frame: 15, x: hip.x, y: hip.y } });
    expect(out.people).toBe(2);
    expect(out.subject[15]).toBe(walker[15]);
    // Nobody else around: the walker's frames are not "displaced" just because they walk.
    expect(out.subject[45]).toBe(walker[45]);
    expect(out.subject[60]).toBeNull();
  });

  it("a moment where the model sees nobody while someone passes in front counts as hidden", () => {
    const athlete = athleteClip();
    const walker = passerBy(athlete.length, 10, 40);
    // Frames 28..31: the walker is right in front and the model returns no one at all.
    const candidates = athlete.map((a, i) => {
      if (i >= 28 && i <= 31) return [];
      const w = walker[i];
      return w ? [a, w] : [a];
    });
    const out = selectSubject(candidates);
    for (let i = 28; i <= 31; i++) expect(out.occluded[i]).toBe(true);
  });

  it("frames where a passer-by got merged into the athlete's pose (left/right swapped) are not trusted", () => {
    // Facing the camera: shoulders and hips are clearly apart sideways.
    const athlete = [...path([175, 90, 175, 90, 175]), 175, 175, 175].map((k, i) => squatFrame({ knee: k, view: "front" }, i * DT));
    const swap = (f: PoseFrame): PoseFrame => {
      const image = [...f.image];
      [image[11], image[12]] = [image[12], image[11]];
      return { ...f, image };
    };
    // The model fuses the two people: shoulders swap in frames 30, 32, 34 (the ones in between look fine).
    const mixed = new Set([30, 32, 34]);
    const out = selectSubject(athlete.map((a, i) => [mixed.has(i) ? swap(a) : a]));
    for (let i = 30; i <= 34; i++) {
      expect(out.occluded[i]).toBe(true);
      expect(out.subject[i]).toBeNull();
    }
    expect(out.subject[29]).toBe(athlete[29]);
    expect(out.subject[35]).toBe(athlete[35]);
    expect(out.occluded.filter(Boolean).length).toBe(5);
  });

  it("turning around (walking up to the bar or away) is not a mix-up", () => {
    // Facing the camera, then turning to face away (frames 10..30) for the rest of the clip.
    const turning = Array.from({ length: 90 }, (_, i) => {
      const f = squatFrame({ knee: 178, view: "front" }, i * DT);
      const facing = Math.cos(Math.PI * Math.min(1, Math.max(0, (i - 10) / 20))); // 1 → -1
      const cx = (f.image[23].x + f.image[24].x) / 2;
      return { ...f, image: f.image.map((l) => ({ ...l, x: cx + (l.x - cx) * facing })) };
    });
    const out = selectSubject(turning.map((f) => [f]));
    expect(out.occluded.some(Boolean)).toBe(false);
  });

  it("left/right are not checked in a side view, where they overlap anyway", () => {
    const athlete = athleteClip(); // side view
    const swapped = athlete.map((f, i) => {
      if (i % 3) return f;
      const image = [...f.image];
      [image[11], image[12]] = [image[12], image[11]];
      return { ...f, image };
    });
    const out = selectSubject(swapped.map((f) => [f]));
    expect(out.occluded.some(Boolean)).toBe(false);
  });

  it("lists when other people were in the video, for the notice", () => {
    const athlete = athleteClip();
    const walker = passerBy(athlete.length, 10, 40);
    const out = selectSubject(athlete.map((a, i) => (walker[i] ? [a, walker[i]!] : [a])));
    expect(otherPeopleRanges(out, 5)).toEqual([{ start: 10, end: 49 }]);

    // Two separate passes far apart stay two ranges; a lone athlete gives none.
    const second = passerBy(athlete.length, 58, 12);
    const twice = selectSubject(athlete.map((a, i) => [a, ...[walker[i], second[i]].filter((w): w is PoseFrame => !!w)]));
    expect(otherPeopleRanges(twice, 5)).toEqual([
      { start: 10, end: 49 },
      { start: 58, end: 69 },
    ]);
    expect(otherPeopleRanges(selectSubject(athlete.map((a) => [a])), 5)).toEqual([]);
  });

  it("handles an empty clip and a clip with nobody in it", () => {
    expect(selectSubject([]).subject).toEqual([]);
    const out = selectSubject([[], [], []]);
    expect(out.subject).toEqual([null, null, null]);
    expect(out.people).toBe(0);
  });
});
