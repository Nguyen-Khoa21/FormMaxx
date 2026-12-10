import { describe, expect, it } from "vitest";
import { analyzeTracked, trackBrowserRun, trackClip } from "../analysis/pipeline";
import { SQUAT_FAULTS } from "../exercises/squat";
import type { FaultVerdict, RepRecord, VerdictStatus } from "../exercises/types";
import type { PoseClip } from "../pose/extractSequence";
import { barBackground, path, squatFrame } from "../test/synth";
import { faultRates, matchReps, scoreReps, suggestCut, suggestCuts, type FaultSample } from "./evaluate";
import { expectedFullReps } from "./score";
import { buildFixture, EVAL_FORMAT, parseFixture, serializeFixture, unpackClip, type EvalFixture, type LabeledRep } from "./fixture";
import { evaluateFiles, formatReport } from "./report";

const SHALLOW = SQUAT_FAULTS.shallow.id;
const LOCKOUT = SQUAT_FAULTS.noLockout.id;

function rep(startMs: number, endMs: number, statuses: Record<string, VerdictStatus> = {}, counted = true): RepRecord {
  const verdicts: FaultVerdict[] = Object.entries(statuses).map(([id, status]) => ({
    fault: { id, label: id, cue: "", severity: "error" },
    status,
    confidence: status === "fail" ? 0.9 : status === "pass" ? 0.1 : 0.5,
  }));
  return { index: 0, counted, startMs, durationMs: endMs - startMs, faults: [], verdicts, metrics: {} };
}
const label = (startMs: number, endMs: number, faults: LabeledRep["faults"] = {}, counted: boolean | null = true): LabeledRep => ({
  startMs,
  endMs,
  counted,
  faults,
});

describe("matchReps", () => {
  it("pairs reps one to one by time overlap; the rest are missed or extra", () => {
    const labels = [label(0, 1000), label(1500, 2500), label(4000, 5000)];
    const reps = [rep(1550, 2400), rep(50, 1100), rep(7000, 8000)];
    const m = matchReps(labels, reps);
    expect(m.pairs.map((p) => [p.label.startMs, p.rep.startMs])).toEqual([
      [0, 50],
      [1500, 1550],
    ]);
    expect(m.missed.map((l) => l.startMs)).toEqual([4000]);
    expect(m.extra.map((r) => r.startMs)).toEqual([7000]);
  });

  it("a found rep spanning two real ones pairs with only one of them", () => {
    const m = matchReps([label(0, 1000), label(1000, 2000)], [rep(100, 1900)]);
    expect(m.pairs).toHaveLength(1);
    expect(m.missed).toHaveLength(1);
  });

  it("a brief overlap is not the same rep", () => {
    const m = matchReps([label(0, 1000)], [rep(900, 2000)]);
    expect(m.pairs).toHaveLength(0);
  });
});

describe("scoreReps", () => {
  it("tallies verdicts against labels, abstentions apart", () => {
    const labels = [
      label(0, 1000, { [SHALLOW]: "fault", [LOCKOUT]: "ok" }),
      label(1000, 2000, { [SHALLOW]: "ok", [LOCKOUT]: "fault" }),
      label(2000, 3000, { [SHALLOW]: "fault", [LOCKOUT]: "unclear" }),
      label(3000, 4000, { [SHALLOW]: "ok", [LOCKOUT]: null }, false),
      label(9000, 10000, { [SHALLOW]: "fault" }), // the app never saw this rep
    ];
    const reps = [
      rep(0, 1000, { [SHALLOW]: "fail", [LOCKOUT]: "pass" }),
      rep(1000, 2000, { [SHALLOW]: "fail", [LOCKOUT]: "uncertain" }),
      rep(2000, 3000, { [SHALLOW]: "pass", [LOCKOUT]: "fail" }),
      rep(3000, 4000, { [SHALLOW]: "not_applicable" }, true),
      rep(5000, 6000, { [SHALLOW]: "fail" }), // not a real rep
    ];
    const { counts, faults } = scoreReps(labels, reps, [SHALLOW, LOCKOUT]);
    expect(faults[SHALLOW]).toMatchObject({ tp: 1, fp: 1, fn: 1, tn: 0, notApplicable: { fault: 0, ok: 1 }, missedRep: 1 });
    expect(faults[LOCKOUT]).toMatchObject({ tp: 0, fp: 0, fn: 0, tn: 1, uncertain: { fault: 1, ok: 0 }, unclear: 1 });
    expect(counts).toEqual({
      labeledCounted: 4,
      labeledPartial: 1,
      appCounted: 5,
      appPartial: 0,
      agree: 3,
      falseCount: 1,
      falsePartial: 0,
      missed: 1,
      extra: 1,
    });

    const r = faultRates(faults[SHALLOW]);
    expect(r.precision).toBe(0.5);
    expect(r.recall).toBe(0.5);
    expect(r.recallAll).toBeCloseTo(1 / 3); // 2 faults on found reps + 1 on the rep it missed
    expect(r.coverage).toBe(3 / 4);
    expect(Number.isNaN(faultRates(faults[LOCKOUT]).precision)).toBe(true); // never said "fail"
  });
});

describe("suggestCut", () => {
  const s = (labelOf: "fault" | "ok", measured: number): FaultSample => ({ label: labelOf, status: "pass", measured, threshold: 15, failAbove: true });

  it("finds the cut that separates the labels and compares it with the current threshold", () => {
    const samples = [s("fault", 11), s("fault", 12), s("fault", 20), s("ok", 5), s("ok", 8), s("ok", 9)];
    const cut = suggestCut(samples)!;
    expect(cut.cut).toBeGreaterThan(9);
    expect(cut.cut).toBeLessThan(11);
    expect(cut.balancedAccuracy).toBe(1);
    expect(cut.currentBalancedAccuracy).toBeCloseTo((1 / 3 + 1) / 2);
  });

  it("needs both labels and a known direction", () => {
    expect(suggestCut([s("fault", 11), s("fault", 12)])).toBeNull();
    expect(suggestCut([{ label: "fault", status: "uncertain", measured: 3 }, { label: "ok", status: "uncertain", measured: 1 }])).toBeNull();
  });

  it("does not sweep measurements judged against different thresholds together", () => {
    const other = (labelOf: "fault" | "ok", measured: number): FaultSample => ({ ...s(labelOf, measured), threshold: 40 });
    const cuts = suggestCuts([s("fault", 20), s("ok", 5), other("fault", 50), other("ok", 30)]);
    expect(cuts.map((c) => c.threshold)).toEqual([15, 40]);
  });
});

// ---------------------------------------------------------------------------
// End to end on a synthetic squat set: 4 deep reps and a shallow one.

const knees = (() => {
  const k = Array<number>(15).fill(178);
  for (const bottom of [44, 44, 95, 44, 44]) k.push(...path([178, bottom, 178], 4), ...Array<number>(25).fill(178));
  return k;
})();
const clipOf = (engine: string): PoseClip => ({
  candidates: knees.map((knee, i) => [squatFrame({ knee }, i * 33)]),
  frameDurationMs: 33,
  fps: 30,
  durationMs: knees.length * 33,
  width: 1280,
  height: 720,
  engine,
});

function fixture(engines: { browser?: string; imported?: string } = { browser: "MediaPipe" }): EvalFixture {
  const browser = engines.browser ? clipOf(engines.browser) : null;
  const imported = engines.imported ? clipOf(engines.imported) : null;
  const shown = (imported ?? browser)!;
  const run = browser ? trackBrowserRun(browser, null) : null;
  const analysis = analyzeTracked("squat", { barPosition: "none", pullupMode: "strict" }, shown, trackClip(shown, null, run));
  return buildFixture({
    video: { name: "set.mp4", durationMs: shown.durationMs, width: 1280, height: 720 },
    exercise: "squat",
    options: { barPosition: "none", pullupMode: "strict" },
    pick: null,
    browser,
    imported,
    reps: analysis.history,
    now: new Date(0),
  });
}

/** What a coach watching the set would write: rep 3 still counts, but it was too shallow. */
function labelIt(fx: EvalFixture): EvalFixture {
  fx.labels.done = true;
  fx.labels.reps.forEach((r, i) => {
    r.counted = true;
    r.faults[SHALLOW] = i === 2 ? "fault" : "ok";
  });
  return fx;
}

describe("fixtures", () => {
  it("lists the reps the app found, with every label left empty", () => {
    const fx = fixture();
    expect(fx.format).toBe(EVAL_FORMAT);
    expect(fx.labels.done).toBe(false);
    expect(fx.labels.reps).toHaveLength(5);
    for (const r of fx.labels.reps) {
      expect(r.counted).toBeNull();
      expect(Object.values(r.faults).every((v) => v === null)).toBe(true);
      expect(Object.keys(r.faults).sort()).toEqual(Object.keys(fx.guide).sort());
    }
  });

  it("is written for editing by hand: labels on top, one frame per line, nothing lost", () => {
    const fx = fixture({ browser: "MediaPipe", imported: "SAM 3D Body" });
    const text = serializeFixture(fx);
    expect(JSON.parse(text)).toEqual(fx);
    expect(text.indexOf('"labels"')).toBeLessThan(text.indexOf('"poses"'));
    expect(text.split("\n").length).toBeGreaterThan(2 * knees.length);
    expect(text).toMatch(/\n +"counted": null,\n/); // one field per line
  });

  it("stored poses give the same verdicts as the app's", () => {
    const original = clipOf("MediaPipe");
    const opts = { barPosition: "none", pullupMode: "strict" } as const;
    const direct = analyzeTracked("squat", opts, original, trackClip(original, null, null));
    const fx = parseFixture(serializeFixture(fixture()), "set.json");
    const stored = unpackClip(fx.poses.browser!);
    const again = analyzeTracked("squat", opts, stored, trackClip(stored, null, null));
    const brief = (reps: RepRecord[]) => reps.map((r) => [r.counted, r.startMs, r.verdicts.map((v) => v.status)]);
    expect(brief(again.history)).toEqual(brief(direct.history));
  });

  it("keeps the still background, so the eval finds the bar as the app did", () => {
    const browser = { ...clipOf("MediaPipe"), background: barBackground(0.3, 64) };
    const fx = buildFixture({
      video: { name: "set.mp4", durationMs: browser.durationMs, width: 64, height: 64 },
      exercise: "pullup",
      options: { barPosition: "none", pullupMode: "strict" },
      pick: null,
      browser,
      imported: null,
      reps: [],
      now: new Date(0),
    });
    const stored = unpackClip(parseFixture(serializeFixture(fx), "set.json").poses.browser!);
    expect(stored.background).toEqual(browser.background);
  });

  it("keeps the chin a 3D pose model gave", () => {
    const imported = clipOf("SAM 3D Body");
    imported.candidates[0] = imported.candidates[0].map((p) => ({ ...p, chin: { x: 0.51, y: 0.32, z: -0.1, visibility: 0.9 } }));
    const fx = buildFixture({
      video: { name: "set.mp4", durationMs: imported.durationMs, width: 64, height: 64 },
      exercise: "pullup",
      options: { barPosition: "none", pullupMode: "strict" },
      pick: null,
      browser: null,
      imported,
      reps: [],
      now: new Date(0),
    });
    const stored = unpackClip(parseFixture(serializeFixture(fx), "set.json").poses.imported!);
    expect(stored.candidates[0][0].chin).toEqual({ x: 0.51, y: 0.32, z: -0.1, visibility: 0.9 });
    expect(stored.candidates[1][0]?.chin).toBeUndefined();
  });

  it("expects every pull in the clip as a full rep, except the scored ones whose chin stayed under the bar", () => {
    const rep = (t: number, chin?: number) => ({ t, ...(chin === undefined ? {} : { chin }) });
    expect(expectedFullReps({ reps: [rep(1, 0), rep(2), rep(3, 0)] })).toBe(3);
    // 10 pulls, only the last 4 scored, all with the chin under the bar: 6 full reps (+ 4 partial).
    expect(expectedFullReps({ reps_total: 10, reps: [rep(10, 1), rep(14, 1), rep(16, 1), rep(18, 1)] })).toBe(6);
  });

  it("rejects files with mistakes, saying where", () => {
    const good = labelIt(fixture());
    const broken = (edit: (fx: EvalFixture) => void) => {
      const fx = structuredClone(good);
      edit(fx);
      return () => parseFixture(JSON.stringify(fx), "x.json");
    };
    expect(broken((fx) => ((fx as { format: string }).format = "nope"))).toThrow(/format/);
    expect(broken((fx) => (fx.labels.reps[1].faults["squat.typo"] = "fault"))).toThrow(/reps\[1\].*squat\.typo/);
    expect(broken((fx) => ((fx.labels.reps[0].faults[SHALLOW] as string) = "yes"))).toThrow(/reps\[0\]/);
    expect(broken((fx) => (fx.labels.reps[0].endMs = fx.labels.reps[0].startMs))).toThrow(/startMs < endMs/);
    expect(broken((fx) => (fx.poses = { browser: null, imported: null }))).toThrow(/poses/);
  });
});

describe("evaluateFiles", () => {
  it("scores labeled clips per engine, skips unfinished ones, reports broken ones", () => {
    const files = [
      { name: "a.json", text: JSON.stringify(labelIt(fixture({ browser: "MediaPipe", imported: "SAM 3D Body" }))) },
      { name: "b.json", text: JSON.stringify(fixture()) },
      { name: "c.json", text: "{" },
    ];
    const out = evaluateFiles(files);
    expect(out.unfinished).toEqual(["b.json"]);
    expect(out.invalid.map((x) => x.name)).toEqual(["c.json"]);
    expect(out.summaries.map((s) => s.engine)).toEqual(["MediaPipe", "SAM 3D Body"]);
    for (const s of out.summaries) {
      expect(s.counts).toMatchObject({ labeledCounted: 5, labeledPartial: 0, appCounted: 5, agree: 5, missed: 0, extra: 0 });
      expect(s.countMae).toBe(0);
      expect(s.faults[SHALLOW]).toMatchObject({ tp: 1, fp: 0, fn: 0, tn: 4 });
    }
    const report = formatReport(out);
    expect(report).toContain("## MediaPipe — 1 clip");
    expect(report).toContain("## SAM 3D Body — 1 clip");
    expect(report).toContain("c.json");
  });
});
