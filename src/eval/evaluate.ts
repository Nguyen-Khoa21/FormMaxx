import { analyzeTracked, trackBrowserRun, trackClip } from "../analysis/pipeline";
import type { ClipContext, RepRecord, VerdictStatus } from "../exercises/types";
import type { PoseClip } from "../pose/extractSequence";
import { FAULTS, unpackClip, type EvalFixture, type FaultLabel, type LabeledRep } from "./fixture";

/**
 * Score the app's verdicts against labeled clips (eval/README.md).
 *
 * Reps are paired by time. A fault is scored only on reps paired with a
 * labeled rep whose label for it is "fault" or "ok":
 * - fail on "fault" = TP, fail on "ok" = FP, pass on "fault" = FN, pass on "ok" = TN
 * - uncertain / not_applicable / no verdict = the app abstained (coverage)
 */

/** Two reps are the same when their time overlap is at least this share of their union. */
export const MIN_IOU = 0.2;

interface Span {
  startMs: number;
  endMs: number;
}
const spanOf = (r: RepRecord): Span => ({ startMs: r.startMs, endMs: r.startMs + r.durationMs });
function iou(a: Span, b: Span): number {
  const inter = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
  if (inter <= 0) return 0;
  return inter / (Math.max(a.endMs, b.endMs) - Math.min(a.startMs, b.startMs));
}

export interface RepMatch {
  pairs: Array<{ label: LabeledRep; rep: RepRecord }>;
  /** Labeled reps the app did not find. */
  missed: LabeledRep[];
  /** Reps the app found that nobody labeled (not a real rep). */
  extra: RepRecord[];
}

/** Pair labeled and found reps one to one, best time overlap first. */
export function matchReps(labels: LabeledRep[], reps: RepRecord[], minIou = MIN_IOU): RepMatch {
  const candidates: Array<{ l: number; r: number; score: number }> = [];
  labels.forEach((label, l) =>
    reps.forEach((rep, r) => {
      const score = iou(label, spanOf(rep));
      if (score >= minIou) candidates.push({ l, r, score });
    }),
  );
  candidates.sort((a, b) => b.score - a.score);
  const usedL = new Set<number>();
  const usedR = new Set<number>();
  const pairs: RepMatch["pairs"] = [];
  for (const c of candidates) {
    if (usedL.has(c.l) || usedR.has(c.r)) continue;
    usedL.add(c.l);
    usedR.add(c.r);
    pairs.push({ label: labels[c.l], rep: reps[c.r] });
  }
  pairs.sort((a, b) => a.label.startMs - b.label.startMs);
  return {
    pairs,
    missed: labels.filter((_, l) => !usedL.has(l)),
    extra: reps.filter((_, r) => !usedR.has(r)),
  };
}

/** One labeled fault on one rep, with what the app measured there — for tuning thresholds. */
export interface FaultSample {
  label: "fault" | "ok";
  status: VerdictStatus | "missing";
  measured?: number;
  threshold?: number;
  /** Direction of the threshold when the verdict tells it: true = above the threshold is the fault. */
  failAbove?: boolean;
}

export interface FaultTally {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  /** The app said "uncertain" (or gave no verdict), by label. */
  uncertain: { fault: number; ok: number };
  /** The app said this can't be judged from this view / mode, by label. */
  notApplicable: { fault: number; ok: number };
  /** Labeled "fault" on a rep the app did not find at all. */
  missedRep: number;
  /** Labeled "unclear": not scored. */
  unclear: number;
  samples: FaultSample[];
}

export const emptyTally = (): FaultTally => ({
  tp: 0,
  fp: 0,
  fn: 0,
  tn: 0,
  uncertain: { fault: 0, ok: 0 },
  notApplicable: { fault: 0, ok: 0 },
  missedRep: 0,
  unclear: 0,
  samples: [],
});

export interface CountTally {
  /** Labeled reps that should count / should not. */
  labeledCounted: number;
  labeledPartial: number;
  /** Reps the app counted / found but did not count. */
  appCounted: number;
  appPartial: number;
  /** Paired reps whose "counted" was labeled: did the app agree? */
  agree: number;
  /** Counted by the app, labeled as not counting. */
  falseCount: number;
  /** Labeled as counting, the app did not count it. */
  falsePartial: number;
  missed: number;
  extra: number;
}

export interface ClipScore {
  fixture: string;
  engine: string;
  context: ClipContext;
  counts: CountTally;
  faults: Record<string, FaultTally>;
}

/** Score one run (the app's reps on one set of poses) against the labels. */
export function scoreReps(labels: LabeledRep[], reps: RepRecord[], faultIds: string[]): Omit<ClipScore, "fixture" | "engine" | "context"> {
  const match = matchReps(labels, reps);
  const counts: CountTally = {
    labeledCounted: labels.filter((l) => l.counted === true).length,
    labeledPartial: labels.filter((l) => l.counted === false).length,
    appCounted: reps.filter((r) => r.counted).length,
    appPartial: reps.filter((r) => !r.counted).length,
    agree: 0,
    falseCount: 0,
    falsePartial: 0,
    missed: match.missed.length,
    extra: match.extra.length,
  };
  for (const { label, rep } of match.pairs) {
    if (label.counted === null) continue;
    if (label.counted === rep.counted) counts.agree++;
    else if (rep.counted) counts.falseCount++;
    else counts.falsePartial++;
  }

  const faults: Record<string, FaultTally> = Object.fromEntries(faultIds.map((id) => [id, emptyTally()]));
  for (const { label, rep } of match.pairs) {
    for (const id of faultIds) {
      const t = faults[id];
      const want: FaultLabel | null | undefined = label.faults[id];
      if (want === "unclear") t.unclear++;
      if (want !== "fault" && want !== "ok") continue;
      const v = rep.verdicts.find((x) => x.fault.id === id);
      const status = v?.status ?? "missing";
      const sample: FaultSample = { label: want, status };
      if (v?.measured !== undefined && Number.isFinite(v.measured)) sample.measured = v.measured;
      if (v?.threshold !== undefined && Number.isFinite(v.threshold)) {
        sample.threshold = v.threshold;
        // judge(): confidence > 0.5 exactly when the measurement leans towards the fault.
        if (v.measured !== undefined && v.measured !== v.threshold && v.confidence !== 0.5)
          sample.failAbove = v.confidence > 0.5 === v.measured > v.threshold;
      }
      t.samples.push(sample);
      if (status === "fail") want === "fault" ? t.tp++ : t.fp++;
      else if (status === "pass") want === "fault" ? t.fn++ : t.tn++;
      else if (status === "not_applicable") t.notApplicable[want]++;
      else t.uncertain[want]++;
    }
  }
  for (const label of match.missed) for (const id of faultIds) if (label.faults[id] === "fault") faults[id].missedRep++;
  return { counts, faults };
}

/** The pose runs of a fixture, analyzed the way the app does. */
export function runFixture(fx: EvalFixture): Array<{ engine: string; clip: PoseClip; reps: RepRecord[]; context: ClipContext }> {
  const browser = fx.poses.browser ? unpackClip(fx.poses.browser, "poses.browser") : null;
  const imported = fx.poses.imported ? unpackClip(fx.poses.imported, "poses.imported") : null;
  const browserRun = browser ? trackBrowserRun(browser, fx.pick) : null;
  return [browser, imported]
    .filter((c): c is PoseClip => c !== null)
    .map((clip) => {
      const analysis = analyzeTracked(fx.exercise, fx.options, clip, trackClip(clip, fx.pick, browserRun), browser);
      return { engine: clip.engine, clip, reps: analysis.history, context: analysis.context };
    });
}

/** Score every pose run of a labeled fixture. */
export function scoreFixture(fx: EvalFixture, name: string): ClipScore[] {
  const ids = FAULTS[fx.exercise].map((f) => f.id);
  return runFixture(fx).map((run) => ({ fixture: name, engine: run.engine, context: run.context, ...scoreReps(fx.labels.reps, run.reps, ids) }));
}

// ---------------------------------------------------------------------------
// Totals and rates.

export function addTally(into: FaultTally, t: FaultTally): FaultTally {
  into.tp += t.tp;
  into.fp += t.fp;
  into.fn += t.fn;
  into.tn += t.tn;
  into.uncertain.fault += t.uncertain.fault;
  into.uncertain.ok += t.uncertain.ok;
  into.notApplicable.fault += t.notApplicable.fault;
  into.notApplicable.ok += t.notApplicable.ok;
  into.missedRep += t.missedRep;
  into.unclear += t.unclear;
  into.samples.push(...t.samples);
  return into;
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : NaN);

export interface FaultRates {
  /** Labeled fault / ok reps the app found. */
  labeledFault: number;
  labeledOk: number;
  /** Of the app's "fail" verdicts, the share that are real faults. */
  precision: number;
  /** Of the real faults it judged (pass or fail), the share it flagged. */
  recall: number;
  /** Of every real fault labeled, including the ones it abstained on or missed the rep: the share it flagged. */
  recallAll: number;
  f1: number;
  /** Share of labeled reps the app gave a pass / fail on (did not abstain). */
  coverage: number;
}

export function faultRates(t: FaultTally): FaultRates {
  const labeledFault = t.tp + t.fn + t.uncertain.fault + t.notApplicable.fault;
  const labeledOk = t.fp + t.tn + t.uncertain.ok + t.notApplicable.ok;
  const precision = ratio(t.tp, t.tp + t.fp);
  const recall = ratio(t.tp, t.tp + t.fn);
  return {
    labeledFault,
    labeledOk,
    precision,
    recall,
    recallAll: ratio(t.tp, labeledFault + t.missedRep),
    f1: ratio(2 * precision * recall, precision + recall),
    coverage: ratio(t.tp + t.fp + t.fn + t.tn, labeledFault + labeledOk),
  };
}

/** The best single threshold on the measurements, for comparison with the current one. */
export interface CutSuggestion {
  failAbove: boolean;
  /** Fault if measured is beyond this (above when failAbove). */
  cut: number;
  /** Mean of the share of faults caught and the share of ok reps passed, at that cut. */
  balancedAccuracy: number;
  /** The same at the threshold the app uses now (no uncertainty band). */
  currentBalancedAccuracy: number;
  threshold: number;
  n: { fault: number; ok: number };
}

/**
 * Sweep a threshold over the measured values of the labeled reps. Needs both
 * labels and the direction of the threshold (from the app's own verdicts).
 */
export function suggestCut(samples: FaultSample[], threshold = samples.find((s) => s.threshold !== undefined)?.threshold): CutSuggestion | null {
  const pts = samples.filter((s): s is FaultSample & { measured: number } => s.measured !== undefined);
  const dir = samples.find((s) => s.failAbove !== undefined)?.failAbove;
  const nf = pts.filter((s) => s.label === "fault").length;
  const no = pts.length - nf;
  if (dir === undefined || threshold === undefined || nf === 0 || no === 0) return null;
  const sign = dir ? 1 : -1; // work in "higher = more faulty"
  const bal = (cut: number) => {
    const caught = pts.filter((s) => s.label === "fault" && sign * s.measured > sign * cut).length;
    const passed = pts.filter((s) => s.label === "ok" && sign * s.measured <= sign * cut).length;
    return (caught / nf + passed / no) / 2;
  };
  const values = [...new Set(pts.map((s) => s.measured))].sort((a, b) => a - b);
  const cuts = [values[0] - 1e-9, ...values.slice(0, -1).map((v, i) => (v + values[i + 1]) / 2), values[values.length - 1] + 1e-9];
  let best = { cut: threshold, b: bal(threshold) };
  for (const cut of cuts) {
    const b = bal(cut);
    if (b > best.b + 1e-12) best = { cut, b };
  }
  return { failAbove: dir, cut: best.cut, balancedAccuracy: best.b, currentBalancedAccuracy: bal(threshold), threshold, n: { fault: nf, ok: no } };
}

/**
 * One suggestion per threshold the app used (some depend on the options, e.g.
 * torso lean on the bar position): measurements against different thresholds
 * are not swept together.
 */
export function suggestCuts(samples: FaultSample[]): CutSuggestion[] {
  const thresholds = [...new Set(samples.map((s) => s.threshold).filter((t): t is number => t !== undefined))].sort((a, b) => a - b);
  if (thresholds.length === 1) {
    const one = suggestCut(samples, thresholds[0]);
    return one ? [one] : [];
  }
  return thresholds.map((t) => suggestCut(samples.filter((s) => s.threshold === t), t)).filter((c): c is CutSuggestion => c !== null);
}

export interface EngineSummary {
  engine: string;
  clips: number;
  counts: CountTally;
  /** Mean |app counted − labeled counted| per clip. */
  countMae: number;
  /** Clips where the app counted exactly the labeled number of reps. */
  exactCount: number;
  faults: Record<string, FaultTally>;
}

/** Totals per pose engine (MediaPipe, SAM 3D Body…) over every clip scored with it. */
export function summarize(scores: ClipScore[]): EngineSummary[] {
  const byEngine = new Map<string, ClipScore[]>();
  for (const s of scores) byEngine.set(s.engine, [...(byEngine.get(s.engine) ?? []), s]);
  return [...byEngine.entries()].map(([engine, list]) => {
    const counts: CountTally = { labeledCounted: 0, labeledPartial: 0, appCounted: 0, appPartial: 0, agree: 0, falseCount: 0, falsePartial: 0, missed: 0, extra: 0 };
    const faults: Record<string, FaultTally> = {};
    let absErr = 0;
    let exact = 0;
    for (const s of list) {
      for (const k of Object.keys(counts) as Array<keyof CountTally>) counts[k] += s.counts[k];
      const err = Math.abs(s.counts.appCounted - s.counts.labeledCounted);
      absErr += err;
      if (err === 0) exact++;
      for (const [id, t] of Object.entries(s.faults)) addTally((faults[id] ??= emptyTally()), t);
    }
    return { engine, clips: list.length, counts, countMae: absErr / list.length, exactCount: exact, faults };
  });
}
