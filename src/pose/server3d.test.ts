import { describe, expect, it } from "vitest";
import { analyzeClip } from "../exercises/analyzeClip";
import { PULLUP_FAULTS, PullupAnalyzer } from "../exercises/pullup";
import type { FaultVerdict, RepRecord, VerdictStatus } from "../exercises/types";
import { path, pullupFrame } from "../test/synth";
import { diffRuns } from "./server3d";

const fault = (id: string, label = id) => ({ id, label, cue: "", severity: "error" as const });
function rep(index: number, startMs: number, statuses: Record<string, VerdictStatus>, counted = true): RepRecord {
  const verdicts: FaultVerdict[] = Object.entries(statuses).map(([id, status]) => ({ fault: fault(id), status, confidence: 0.5 }));
  return { index, counted, startMs, durationMs: 1000, faults: [], verdicts, metrics: {} };
}

describe("diffRuns", () => {
  it("lists verdicts that changed, rep by rep", () => {
    const before = [rep(1, 0, { asym: "fail", lockout: "pass" }), rep(2, 1500, { asym: "fail", lockout: "fail" })];
    const after = [rep(1, 50, { asym: "pass", lockout: "pass" }), rep(2, 1450, { asym: "pass", lockout: "uncertain" })];
    const d = diffRuns(before, after);
    expect(d.reps).toEqual({ before: 2, after: 2 });
    expect(d.changes).toEqual([
      { kind: "verdict", rep: 1, fault: "asym", from: "fail", to: "pass" },
      { kind: "verdict", rep: 2, fault: "asym", from: "fail", to: "pass" },
      { kind: "verdict", rep: 2, fault: "lockout", from: "fail", to: "uncertain" },
    ]);
  });

  it("pairs reps by time, so a rep only one model saw does not shift the rest", () => {
    // MediaPipe missed the first rep: its #1 is the 3D run's #2.
    const before = [rep(1, 1500, { asym: "fail" })];
    const after = [rep(1, 0, { asym: "pass" }, false), rep(2, 1500, { asym: "fail" })];
    const d = diffRuns(before, after);
    expect(d.changes).toEqual([{ kind: "added", rep: 1, counted: false }]);
    expect(d.partialReps).toEqual({ before: 0, after: 1 });
  });

  it("reports reps that disappear or change between partial and counted", () => {
    const before = [rep(1, 0, {}, false), rep(2, 5000, {})];
    const after = [rep(1, 0, {}, true)];
    expect(diffRuns(before, after).changes).toEqual([
      { kind: "counted", rep: 1, from: false, to: true },
      { kind: "removed", rep: 2, counted: true },
    ]);
  });

  it("no changes when both runs agree", () => {
    const run = () => analyzeClip(new PullupAnalyzer(), path([175, 45, 175]).map((elbow, i) => pullupFrame({ elbow }, i * 33))).history;
    const d = diffRuns(run(), run());
    expect(d.changes).toEqual([]);
    expect(d.reps.after).toBe(1);
    expect(run()[0].verdicts.some((v) => v.fault.id === PULLUP_FAULTS.chinNotOver.id)).toBe(true);
  });
});
