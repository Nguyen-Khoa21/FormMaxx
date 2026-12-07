import { describe, expect, it } from "vitest";
import { path, pullupFrame, type PullupPose } from "../test/synth";
import { PULLUP_FAULTS, PullupAnalyzer } from "./pullup";
import type { AnalysisResult } from "./types";

function run(elbows: number[], extra: (elbow: number, i: number) => Omit<PullupPose, "elbow"> = () => ({})) {
  const a = new PullupAnalyzer();
  let last: AnalysisResult | null = null;
  const phases = new Set<string>();
  elbows.forEach((elbow, i) => {
    last = a.update(pullupFrame({ elbow, ...extra(elbow, i) }, i * 33));
    phases.add(last.phase);
  });
  return { result: last! as AnalysisResult, phases };
}

const faultsOf = (r: AnalysisResult, repFromEnd = 0) => r.history[repFromEnd]?.faults.map((f) => f.id) ?? [];

describe("PullupAnalyzer", () => {
  it("counts a strict rep from dead hang to chin over bar", () => {
    const { result, phases } = run(path([175, 45, 175]));
    expect(result.reps).toBe(1);
    expect(result.partialReps).toBe(0);
    expect(faultsOf(result)).toEqual([]);
    expect([...phases]).toEqual(expect.arrayContaining(["HANG", "PULL", "TOP", "LOWER"]));
  });

  it("counts several reps", () => {
    const { result } = run(path([175, 45, 175, 40, 175, 50, 175]));
    expect(result.reps).toBe(3);
  });

  it("a half rep (chin never over bar) is partial and flagged", () => {
    const { result } = run(path([175, 90, 175]));
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(1);
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.chinNotOver.id);
  });

  it("flags not locking out between reps", () => {
    const { result } = run(path([175, 45, 125, 45, 175]));
    expect(result.reps).toBe(2);
    // history[0] = latest rep, history[1] = first rep (the one without lockout)
    expect(faultsOf(result, 1)).toContain(PULLUP_FAULTS.noLockout.id);
    expect(faultsOf(result, 0)).not.toContain(PULLUP_FAULTS.noLockout.id);
  });

  it("flags kipping (knees driven up)", () => {
    const { result } = run(path([175, 45, 175]), (e) => ({ kneeRaise: e < 120 ? 60 : 0 }));
    expect(result.reps).toBe(1);
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.kip.id);
  });

  it("flags swinging", () => {
    const { result } = run(path([175, 45, 175]), (_e, i) => ({ hipX: Math.sin(i / 2) * 0.15 }));
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.swing.id);
  });

  it("flags uneven arms", () => {
    const a = new PullupAnalyzer();
    let r!: AnalysisResult;
    path([175, 45, 175]).forEach((e, i) => {
      r = a.update(pullupFrame({ elbow: e, elbowR: Math.min(180, e + 30) }, i * 33));
    });
    expect(r.history[0]?.faults.map((f) => f.id)).toContain(PULLUP_FAULTS.asymmetry.id);
  });

  it("does not treat arms held out sideways as hanging", () => {
    const a = new PullupAnalyzer();
    const f = pullupFrame({ elbow: 175 }, 0);
    // Move wrists + elbows down to shoulder height, arms straight out to the sides.
    for (const [w, e, s] of [
      [15, 13, 11],
      [16, 14, 12],
    ] as const) {
      for (const set of [f.image, f.world]) {
        const sh = set[s];
        const dir = Math.sign(sh.x - set[0].x) || 1;
        set[e] = { ...set[e], x: sh.x + dir * 0.1, y: sh.y - 0.01 };
        set[w] = { ...set[w], x: sh.x + dir * 0.2, y: sh.y - 0.02 };
      }
    }
    expect(a.update(f).phase).toBe("SETUP");
  });

  it("stays in SETUP until hanging with straight arms", () => {
    const { result } = run([90, 90, 90]);
    expect(result.phase).toBe("SETUP");
    expect(result.reps).toBe(0);
  });
});
