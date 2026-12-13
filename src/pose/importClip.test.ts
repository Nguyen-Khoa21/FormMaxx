import { describe, expect, it } from "vitest";
import { analyzeClip } from "../exercises/analyzeClip";
import { SquatAnalyzer } from "../exercises/squat";
import { path, squatFrame } from "../test/synth";
import { IMPORT_FORMAT, isBodyModel, mismatchWarnings, parsePoseFile } from "./importClip";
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

  it("interpolates skipped frames between computed ones", () => {
    const a = toRows(squatFrame({ knee: 170 }, 0));
    const b = toRows(squatFrame({ knee: 90 }, 0));
    const clip = parsePoseFile(file([{ i: 0, ...a }, { i: 2, ...b }], { frameCount: 3 }));
    const mid = clip.candidates[1][0];
    const k = 25; // left knee
    expect(mid.world[k].y).toBeCloseTo((a.world[k][1] + b.world[k][1]) / 2);
    expect(mid.image[k].x).toBeCloseTo((a.image[k][0] + b.image[k][0]) / 2);
    expect(clip.candidates[2][0].world[k].y).toBeCloseTo(b.world[k][1]);
  });

  it("reads the model's chin when the file has one, and interpolates it", () => {
    const clip = parsePoseFile(
      file([{ i: 0, ...pose, chin: [0.5, 0.3, -0.1, 0.9] }, { i: 2, ...pose, chin: [0.5, 0.4, -0.1, 0.8] }, { i: 4, ...pose }], { frameCount: 5 }),
    );
    expect(clip.candidates[0][0].chin).toEqual({ x: 0.5, y: 0.3, z: -0.1, visibility: 0.9 });
    expect(clip.candidates[1][0].chin!.y).toBeCloseTo(0.35);
    expect(clip.candidates[1][0].chin!.visibility).toBeCloseTo(0.8);
    expect(clip.candidates[3][0].chin).toBeUndefined(); // one side has none: no guess
    expect(clip.candidates[4][0].chin).toBeUndefined();
  });

  it("does not interpolate across long gaps or frames without a pose", () => {
    const a = toRows(squatFrame({ knee: 170 }, 0));
    const b = toRows(squatFrame({ knee: 90 }, 0));
    const long = parsePoseFile(file([{ i: 0, ...a }, { i: 20, ...b }], { frameCount: 21 }));
    expect(long.candidates[5][0].world[25].y).toBeCloseTo(a.world[25][1]); // nearest
    expect(long.candidates[15][0].world[25].y).toBeCloseTo(b.world[25][1]);
  });

  it("tells a 3D body model from MediaPipe by the engine name", () => {
    expect(isBodyModel("SAM 3D Body")).toBe(true);
    expect(isBodyModel("NLF-L (SMPL-X)")).toBe(true);
    expect(isBodyModel("MediaPipe Heavy (Python)")).toBe(false);
    expect(isBodyModel("MediaPipe Pose (lite)")).toBe(false);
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
