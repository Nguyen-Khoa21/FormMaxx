import { describe, expect, it } from "vitest";
import { analyzeClip } from "../exercises/analyzeClip";
import { PullupAnalyzer } from "../exercises/pullup";
import { path, pullupFrame } from "../test/synth";
import { clipBytes, findSameFile, sessionsToPrune, summarize, type SessionMeta } from "./history";

const meta = (id: string, updatedAt: number, extra: Partial<SessionMeta> = {}): SessionMeta => ({
  id,
  createdAt: updatedAt,
  updatedAt,
  fileName: `${id}.mp4`,
  fileSize: 100,
  fileLastModified: 1,
  fileType: "video/mp4",
  exerciseId: "pullup",
  barPosition: "none",
  pullupMode: "strict",
  use3D: true,
  pick: null,
  summary: null,
  has3D: false,
  thumbnail: null,
  bytes: 100,
  ...extra,
});

describe("session history helpers", () => {
  it("summarizes reps, faulty and uncertain reps", () => {
    const frames = (elbows: number[], uneven = false) =>
      elbows.map((elbow, i) => pullupFrame({ elbow, ...(uneven ? { elbowR: Math.min(180, elbow + 30) } : {}) }, i * 33));
    const clean = summarize(analyzeClip(new PullupAnalyzer(), frames([...Array(30).fill(175), ...path([175, 45, 175]), ...Array(30).fill(175)])), "MediaPipe");
    expect(clean).toEqual({ reps: 1, partialReps: 0, faultReps: 0, uncertainReps: 0, engine: "MediaPipe" });
    const bad = summarize(analyzeClip(new PullupAnalyzer(), frames(path([175, 90, 175]))), "SAM 3D Body");
    expect(bad.partialReps).toBe(1);
    expect(bad.faultReps).toBe(1);
  });

  it("recognizes the same file picked again", () => {
    const sessions = [meta("a", 1), meta("b", 2, { fileName: "set.mp4", fileSize: 5000, fileLastModified: 42 })];
    expect(findSameFile(sessions, { name: "set.mp4", size: 5000, lastModified: 42 })?.id).toBe("b");
    expect(findSameFile(sessions, { name: "set.mp4", size: 5001, lastModified: 42 })).toBeUndefined();
    expect(findSameFile(sessions, { name: "set.mp4", size: 5000, lastModified: 43 })).toBeUndefined();
  });

  it("prunes the least recently used beyond the limit, never the one in use", () => {
    const sessions = [meta("new", 5), meta("old", 1), meta("mid", 3), meta("current", 0)];
    expect(sessionsToPrune(sessions, 2, "current").map((s) => s.id)).toEqual(["old", "mid"]);
    expect(sessionsToPrune(sessions, 4)).toEqual([]);
    expect(sessionsToPrune(sessions, 0, "current").map((s) => s.id)).toEqual(["old", "mid", "new"]);
  });

  it("estimates stored pose size", () => {
    const f = pullupFrame({ elbow: 175 }, 0);
    const clip = { candidates: [[f], [], [f, f]], frameDurationMs: 33, fps: 30, durationMs: 99, width: 1, height: 1, engine: "x" };
    expect(clipBytes(clip)).toBe(3 * 66 * 4 * 8);
    expect(clipBytes(null)).toBe(0);
  });
});
