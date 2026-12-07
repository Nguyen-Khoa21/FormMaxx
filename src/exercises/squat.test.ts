import { describe, expect, it } from "vitest";
import { path, squatFrame, type SquatPose } from "../test/synth";
import { SQUAT_FAULTS, SquatAnalyzer } from "./squat";
import type { AnalysisResult } from "./types";

function run(knees: number[], extra: Omit<SquatPose, "knee"> | ((knee: number) => Omit<SquatPose, "knee">) = {}) {
  const a = new SquatAnalyzer();
  let last: AnalysisResult | null = null;
  const phases = new Set<string>();
  knees.forEach((knee, i) => {
    const opts = typeof extra === "function" ? extra(knee) : extra;
    last = a.update(squatFrame({ knee, ...opts }, i * 33));
    phases.add(last.phase);
  });
  return { result: last! as AnalysisResult, phases };
}

const faultIds = (r: AnalysisResult) => r.history[0]?.faults.map((f) => f.id) ?? [];

describe("SquatAnalyzer", () => {
  it("counts a clean deep squat with no faults", () => {
    const { result, phases } = run(path([175, 85, 175]));
    expect(result.reps).toBe(1);
    expect(result.partialReps).toBe(0);
    expect(faultIds(result)).toEqual([]);
    expect([...phases]).toEqual(expect.arrayContaining(["TOP", "DESCENT", "BOTTOM", "ASCENT"]));
    expect(result.history[0].metrics.minKnee).toBeCloseTo(85, 0);
  });

  it("counts multiple reps", () => {
    const { result } = run(path([175, 85, 175, 90, 175, 80, 175]));
    expect(result.reps).toBe(3);
    expect(result.history).toHaveLength(3);
  });

  it("flags a shallow rep but still counts it", () => {
    const { result } = run(path([175, 115, 175]));
    expect(result.reps).toBe(1);
    expect(faultIds(result)).toContain(SQUAT_FAULTS.shallow.id);
  });

  it("does not count a quarter squat (partial rep)", () => {
    const { result } = run(path([175, 140, 175]));
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(1);
    expect(result.history[0].counted).toBe(false);
  });

  it("ignores movement until the user first stands up", () => {
    const { result } = run(path([90, 175]));
    expect(result.reps).toBe(0);
    expect(result.phase).toBe("TOP");
  });

  it("a bounce at the bottom stays one rep", () => {
    const { result } = run(path([175, 85, 110, 85, 175]));
    expect(result.reps).toBe(1);
  });

  it("flags excessive torso lean", () => {
    const { result } = run(path([175, 85, 175]), (knee) => ({ lean: knee < 140 ? 60 : 10 }));
    expect(faultIds(result)).toContain(SQUAT_FAULTS.torsoLean.id);
  });

  it("detects front view and flags knee valgus", () => {
    const { result } = run(path([175, 85, 175]), (knee) => ({ view: "front", valgus: knee < 130 ? 0.1 : 0 }));
    expect(result.view).toBe("front");
    expect(faultIds(result)).toContain(SQUAT_FAULTS.valgus.id);
  });

  it("does not flag valgus when knees track over the feet", () => {
    const { result } = run(path([175, 85, 175]), { view: "front" });
    expect(faultIds(result)).not.toContain(SQUAT_FAULTS.valgus.id);
  });

  it("flags heels lifting", () => {
    const knees = [175, 175, 175, 175, ...path([175, 85, 175])];
    const { result } = run(knees, (knee) => ({ heelLift: knee < 120 ? 0.06 : 0 }));
    expect(faultIds(result)).toContain(SQUAT_FAULTS.heelLift.id);
  });

  it("reports lost tracking when legs are not visible", () => {
    const a = new SquatAnalyzer();
    const r = a.update(null);
    expect(r.tracking).toBe(false);
    expect(r.trackingMessage).toBeTruthy();
  });

  it("reset() clears counts", () => {
    const a = new SquatAnalyzer();
    path([175, 85, 175]).forEach((k, i) => a.update(squatFrame({ knee: k }, i * 33)));
    a.reset();
    const r = a.update(squatFrame({ knee: 175 }, 9999));
    expect(r.reps).toBe(0);
    expect(r.history).toEqual([]);
  });
});
