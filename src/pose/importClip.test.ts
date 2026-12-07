import { describe, expect, it } from "vitest";
import { analyzeClip } from "../exercises/analyzeClip";
import { SquatAnalyzer } from "../exercises/squat";
import { path, squatFrame } from "../test/synth";
import { IMPORT_FORMAT, mismatchWarnings, parsePoseFile } from "./importClip";
import type { PoseFrame } from "./types";

const toRows = (f: PoseFrame) => ({
  image: f.image.map((l) => [l.x, l.y, l.z, l.visibility]),
  world: f.world.map((l) => [l.x, l.y, l.z]),
});

function file(frames: object[], extra: object = {}) {
  return JSON.stringify({ format: IMPORT_FORMAT, engine: "SAM 3D Body", video: "set.mp4", width: 1280, height: 720, fps: 30, frameCount: 6, frames, ...extra });
}

describe("parsePoseFile", () => {
  const pose = toRows(squatFrame({ knee: 170 }, 0));

  it("gives one entry per video frame, filling skipped frames from the nearest computed one", () => {
    // --stride 2: frames 0, 2, 4 computed; 5 is past the last one.
    const clip = parsePoseFile(file([{ i: 0, ...pose }, { i: 2, ...pose }, { i: 4, missing: true }]));
    expect(clip.candidates).toHaveLength(6);
    expect(clip.candidates.map((f) => f.length)).toEqual([1, 1, 1, 1, 0, 0]);
    expect(clip.fps).toBe(30);
    expect(clip.engine).toBe("SAM 3D Body");
    expect(clip.candidates[1][0].timestamp).toBeCloseTo(1.5 * (1000 / 30));
    expect(clip.candidates[1][0].aspect).toBeCloseTo(1280 / 720);
    expect(clip.candidates[1][0].world[0].visibility).toBe(1);
  });

  it("rejects files that are not exported poses", () => {
    expect(() => parsePoseFile("not json")).toThrow(/JSON/);
    expect(() => parsePoseFile(JSON.stringify({ format: "other" }))).toThrow(/định dạng/);
    expect(() => parsePoseFile(file([{ i: 0, image: pose.image.slice(1), world: pose.world }]))).toThrow(/33 điểm/);
    expect(() => parsePoseFile(file([{ i: 0, ...pose }], { fps: 0 }))).toThrow(/fps/);
  });

  it("warns when the file was made from a different video", () => {
    const clip = parsePoseFile(file([{ i: 0, ...pose }]));
    expect(mismatchWarnings(clip, { durationS: 0.2, width: 1280, height: 720, name: "set.mp4" })).toEqual([]);
    const w = mismatchWarnings(clip, { durationS: 9, width: 640, height: 360, name: "other.mp4" });
    expect(w).toHaveLength(3);
  });

  it("imported poses run through the same analyzers", () => {
    const knees = [...path([175, 40, 175]), ...path([175, 40, 175]).slice(1)];
    const frames = knees.map((knee, i) => ({ i, ...toRows(squatFrame({ knee }, 0)) }));
    const clip = parsePoseFile(file(frames, { frameCount: knees.length }));
    const res = analyzeClip(new SquatAnalyzer(), clip.candidates.map((c) => c[0] ?? null));
    expect(res.reps).toBe(2);
  });
});
