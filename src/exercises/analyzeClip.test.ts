import { describe, expect, it } from "vitest";
import { path, pullupFrame, squatFrame } from "../test/synth";
import { analyzeClip } from "./analyzeClip";
import { PULLUP_FAULTS, PullupAnalyzer } from "./pullup";
import { SQUAT_FAULTS, SquatAnalyzer } from "./squat";

const lockoutOf = (verdicts: { fault: { id: string }; status: string }[], id: string) => verdicts.find((v) => v.fault.id === id)?.status;

describe("analyzeClip", () => {
  it("returns one result per frame and the full rep history", () => {
    const frames = [...path([175, 40, 175, 40, 175]), 175, 175, 175, 175].map((k, i) => squatFrame({ knee: k }, i * 33));
    const out = analyzeClip(new SquatAnalyzer(), frames);
    expect(out.perFrame).toHaveLength(frames.length);
    expect(out.reps).toBe(2);
    expect(out.history).toHaveLength(2);
    expect(out.history[1].startMs).toBeLessThan(out.history[0].startMs);
  });

  it("judges the lockout of the last rep at the end of the clip", () => {
    // Only a few frames at the top after the last rep — not enough for the hold timer.
    const frames = [...path([175, 40, 175]), 175, 175, 175, 175].map((k, i) => squatFrame({ knee: k }, i * 33));
    const out = analyzeClip(new SquatAnalyzer(), frames);
    expect(lockoutOf(out.history[0].verdicts, SQUAT_FAULTS.noLockout.id)).toBe("pass");
  });

  it("a clip that ends mid-hang still gets a pull-up lockout verdict", () => {
    const frames = [...path([175, 45, 175]), 175, 175, 175].map((e, i) => pullupFrame({ elbow: e }, i * 33));
    const out = analyzeClip(new PullupAnalyzer(), frames);
    expect(lockoutOf(out.history[0].verdicts, PULLUP_FAULTS.noLockout.id)).toBe("pass");
  });

  it("is repeatable: the same analyzer gives the same result twice", () => {
    const frames = path([175, 40, 175]).map((k, i) => squatFrame({ knee: k }, i * 33));
    const a = new SquatAnalyzer();
    const first = analyzeClip(a, frames);
    const second = analyzeClip(a, frames);
    expect(second.reps).toBe(first.reps);
    expect(second.history.map((r) => r.faults)).toEqual(first.history.map((r) => r.faults));
  });
});
