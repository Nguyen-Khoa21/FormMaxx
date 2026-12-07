import { describe, expect, it } from "vitest";
import { path, pullupFrame, type PullupPose } from "../test/synth";
import type { PullupConfig } from "./config";
import { analyzeClip } from "./analyzeClip";
import { PULLUP_FAULTS, PullupAnalyzer } from "./pullup";
import type { AnalysisResult, VerdictStatus } from "./types";

function run(elbows: number[], extra: (elbow: number, i: number) => Omit<PullupPose, "elbow"> = () => ({}), cfg: Partial<PullupConfig> = {}) {
  const a = new PullupAnalyzer(cfg);
  let last: AnalysisResult | null = null;
  const phases = new Set<string>();
  elbows.forEach((elbow, i) => {
    last = a.update(pullupFrame({ elbow, ...extra(elbow, i) }, i * 33));
    phases.add(last.phase);
  });
  return { result: last! as AnalysisResult, phases };
}

const faultsOf = (r: AnalysisResult, repFromEnd = 0) => r.history[repFromEnd]?.faults.map((f) => f.id) ?? [];
const status = (r: AnalysisResult, id: string, rep = 0): VerdictStatus | undefined =>
  r.history[rep]?.verdicts.find((v) => v.fault.id === id)?.status;
const side = () => ({ view: "side" as const });
/** Dead hang long enough to judge lockout. */
const hang = (n = 30) => Array<number>(n).fill(175);

describe("PullupAnalyzer", () => {
  it("counts a strict rep from dead hang to chin over bar", () => {
    const { result, phases } = run(path([175, 45, 175]));
    expect(result.reps).toBe(1);
    expect(result.partialReps).toBe(0);
    expect(faultsOf(result)).toEqual([]);
    expect(status(result, PULLUP_FAULTS.chinNotOver.id)).toBe("pass");
    expect([...phases]).toEqual(expect.arrayContaining(["HANG", "PULL", "TOP", "LOWER"]));
  });

  it("counts several reps", () => {
    const { result } = run(path([175, 45, 175, 40, 175, 50, 175]));
    expect(result.reps).toBe(3);
  });

  it("counts reps filmed from the side", () => {
    const { result } = run(path([175, 45, 175, 40, 175]), side);
    expect(result.view).toBe("side");
    expect(result.reps).toBe(2);
    expect(faultsOf(result)).toEqual([]);
  });

  it("a half rep (chin never over bar) is partial and flagged", () => {
    const { result } = run(path([175, 90, 175]));
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(1);
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.chinNotOver.id);
  });

  it("chin judged against a bar guessed from the wrists has softened confidence", () => {
    const { result } = run(path([175, 90, 175]));
    const v = result.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.chinNotOver.id)!;
    expect(v.status).toBe("fail");
    expect(v.confidence).toBeLessThan(0.95);
    expect(v.confidence).toBeGreaterThan(0.5);
  });

  it("flags not locking out between reps", () => {
    const { result } = run(path([175, 45, 125, 45, 175]));
    expect(result.reps).toBe(2);
    // history[0] = latest rep, history[1] = first rep (the one without lockout)
    expect(faultsOf(result, 1)).toContain(PULLUP_FAULTS.noLockout.id);
    expect(faultsOf(result, 0)).not.toContain(PULLUP_FAULTS.noLockout.id);
  });

  it("judges lockout from the dead hang after the last rep", () => {
    const { result } = run([...path([175, 45, 175]), ...hang()]);
    expect(status(result, PULLUP_FAULTS.noLockout.id)).toBe("pass");
  });

  it("lockout is uncertain when the bar hides the wrists", () => {
    const { result } = run([...path([175, 45, 175]), ...hang()], (e) => ({ wristVis: e > 150 ? 0.6 : 0.99 }));
    const v = result.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.noLockout.id);
    expect(v?.status).toBe("uncertain");
    expect(v?.reason).toBe("occluded");
  });

  it("strict mode, side view: flags kipping (knees driven up)", () => {
    const { result } = run(path([175, 45, 175]), (e) => ({ view: "side", kneeRaise: e < 120 ? 60 : 0 }));
    expect(result.reps).toBe(1);
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.kip.id);
  });

  it("strict mode, side view: flags swinging", () => {
    const { result } = run(path([175, 45, 175]), (_e, i) => ({ view: "side", hipZ: Math.sin(i / 2) * 0.25 }));
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.swing.id);
  });

  it("kipping mode does not judge kip or swing", () => {
    const { result } = run(
      path([175, 45, 175]),
      (e, i) => ({ view: "side", kneeRaise: e < 120 ? 60 : 0, hipZ: Math.sin(i / 2) * 0.25 }),
      { mode: "kipping" },
    );
    expect(faultsOf(result)).toEqual([]);
    expect(status(result, PULLUP_FAULTS.kip.id)).toBe("not_applicable");
    expect(status(result, PULLUP_FAULTS.swing.id)).toBe("not_applicable");
  });

  it("front view does not judge kip or swing (wrong camera angle)", () => {
    const { result } = run(path([175, 45, 175]), (e) => ({ kneeRaise: e < 120 ? 60 : 0 }));
    expect(result.view).toBe("front");
    const v = result.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.kip.id);
    expect(v?.status).toBe("not_applicable");
    expect(v?.reason).toBe("wrong_view");
  });

  it("front view: flags uneven arms; side view does not judge it", () => {
    const uneven = (e: number) => ({ elbowR: Math.min(180, e + 30) });
    const front = run(path([175, 45, 175]), uneven).result;
    expect(faultsOf(front)).toContain(PULLUP_FAULTS.asymmetry.id);
    const fromSide = run(path([175, 45, 175]), (e) => ({ ...uneven(e), view: "side" })).result;
    expect(status(fromSide, PULLUP_FAULTS.asymmetry.id)).toBe("not_applicable");
  });

  it("oblique (diagonal) view: uneven arms are not judged — the far arm can't be measured reliably", () => {
    const uneven = (e: number) => ({ elbowR: Math.min(180, e + 30) });
    const slightTurn = run(path([175, 45, 175]), (e) => ({ ...uneven(e), yaw: 15 })).result;
    expect(slightTurn.view).toBe("front");
    expect(faultsOf(slightTurn)).toContain(PULLUP_FAULTS.asymmetry.id);

    const diagonal = run(path([175, 45, 175]), (e) => ({ ...uneven(e), yaw: 45 })).result;
    expect(diagonal.view).toBe("oblique");
    expect(diagonal.history).toHaveLength(1); // a partial rep: the uneven pull never gets the chin over
    expect(faultsOf(diagonal)).not.toContain(PULLUP_FAULTS.asymmetry.id);
    const v = diagonal.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.asymmetry.id);
    expect(v?.status).toBe("not_applicable");
    expect(v?.reason).toBe("wrong_view");
  });

  it("counts reps even when the straightest hang reads below the dead-hang angle", () => {
    // Filmed from mid-hang / a pose model that under-reads extension: bottoms only reach ~148°.
    const a = new PullupAnalyzer();
    const { reps, history } = analyzeClip(a, path([148, 45, 146, 45, 148]).map((elbow, i) => pullupFrame({ elbow }, i * 33)));
    expect(reps).toBe(2); // the second one is still coming down when the clip ends
    // …and the short extension is still judged, not ignored.
    for (const rep of history) expect(rep.verdicts.find((v) => v.fault.id === PULLUP_FAULTS.noLockout.id)?.status).toBe("fail");
  });

  it("a little wobble in a straight-arm hang does not start a rep", () => {
    const wobble = [175, 168, 175, 166, 174, 175, 168, 175];
    const { result, phases } = run(wobble);
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(0);
    expect(phases.has("PULL")).toBe(false);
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

  it("a bent-arm hang alone counts nothing", () => {
    const { result } = run([90, 90, 90, 90]);
    expect(result.phase).toBe("HANG");
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(0);
  });
});
