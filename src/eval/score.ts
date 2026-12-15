import { analyzeClip } from "../exercises/analyzeClip";
import { DEFAULT_OPTIONS, EXERCISES, type ExerciseId, type ExerciseOptions } from "../exercises";
import type { ClipScene, FaultVerdict, RepRecord, VerdictStatus } from "../exercises/types";
import { isBodyModel, parsePoseFile } from "../pose/importClip";
import { selectSubject } from "../pose/selectSubject";

/**
 * Accuracy check of the analyzers against labelled clips: each clip is run
 * exactly as the app runs an imported pose file, and every rep's verdict on
 * each fault is compared with the label.
 */

export interface EvalClip {
  /** Pose file (formmaxx-pose-v1). */
  file: string;
  exercise: ExerciseId;
  /** Camera angle the clip was filmed from: front, oblique, side, back. */
  view: string;
  /** Where the label came from, e.g. "EC3D (performed on purpose)". */
  source: string;
  /** Reps in the clip, if known. */
  reps?: number;
  /**
   * Per rep (in time order): true = the fault is there, false = it is not.
   * A fault left out is not scored. `atMs` places the rep in the clip; without
   * it, reps are matched in order.
   */
  labels: { atMs?: number; faults: Record<string, boolean> }[];
  /** Settings the clip is judged with (e.g. the push-up variant); the rest are the app's defaults. */
  options?: Partial<ExerciseOptions>;
}

export interface RepOutcome {
  clip: string;
  view: string;
  fault: string;
  expected: boolean;
  got: VerdictStatus | "no_rep";
  measured?: number;
  threshold?: number;
  reason?: string;
}

/** Hand labels of one pull-up clip (server/jobs/eval/labels): per scored rep, its top time and faults (1 = fault). */
export interface PullupClipLabels {
  reps: ({ t: number } & Record<string, number>)[];
  /** Pulls in the whole clip, when only some of them were scored (`reps`). */
  reps_total?: number;
}

/**
 * Full reps the app should count: every pull in the clip, less the scored ones
 * whose chin stayed under the bar (those are partial reps by the counting rule).
 */
export const expectedFullReps = (labels: PullupClipLabels): number =>
  (labels.reps_total ?? labels.reps.length) - labels.reps.filter((r) => r.chin === 1).length;

export interface ClipOutcome {
  clip: string;
  view: string;
  repsExpected?: number;
  repsCounted: number;
  partialReps: number;
  /** Every rep the analyzer found: start and end (s), counted or partial. */
  repTimes: { start: number; end: number; counted: boolean }[];
  /** Frames per camera view the analyzer detected. */
  viewsSeen: Record<string, number>;
  /** The pull-up bar was found in the picture (else guessed from the hands). */
  barFound: boolean;
  outcomes: RepOutcome[];
}

const RANK: Record<VerdictStatus, number> = { fail: 3, uncertain: 2, pass: 1, not_applicable: 0 };

/** The rep a label belongs to: the one spanning `atMs`, else the n-th. */
function repFor(history: RepRecord[], label: EvalClip["labels"][number], n: number): RepRecord | undefined {
  if (label.atMs === undefined) return history[n];
  const t = label.atMs;
  return history.find((r) => t >= r.startMs - 300 && t <= r.startMs + r.durationMs + 300);
}

export function scoreClip(
  clip: EvalClip,
  text: string,
  options: ExerciseOptions = { ...DEFAULT_OPTIONS, ...clip.options },
  scene?: ClipScene,
): ClipOutcome {
  const pose = parsePoseFile(text);
  const tracked = selectSubject(pose.candidates);
  const analysis = analyzeClip(
    EXERCISES[clip.exercise].create(options),
    tracked.subject,
    { flags: tracked.occluded, timeOf: (i) => (i + 0.5) * pose.frameDurationMs },
    { ...scene, bodyModel: scene?.bodyModel ?? isBodyModel(pose.engine) },
  );
  const history = [...analysis.history].sort((a, b) => a.startMs - b.startMs);
  const outcomes: RepOutcome[] = [];
  clip.labels.forEach((label, n) => {
    // A clip labelled as one rep: judge everything it saw (a shallow squat may not count as a rep).
    const reps = clip.labels.length === 1 && label.atMs === undefined ? history : [repFor(history, label, n)].filter((r): r is RepRecord => !!r);
    for (const [fault, expected] of Object.entries(label.faults)) {
      let got: RepOutcome["got"] = "no_rep";
      let worst: FaultVerdict | undefined;
      for (const r of reps) {
        const v = r.verdicts.find((x) => x.fault.id === fault);
        const status = v?.status ?? "not_applicable";
        if (got === "no_rep" || RANK[status] > RANK[got]) [got, worst] = [status, v];
      }
      outcomes.push({ clip: clip.file, view: clip.view, fault, expected, got, measured: worst?.measured, threshold: worst?.threshold, reason: worst?.reason });
    }
  });
  const sec = (ms: number) => Math.round(ms / 100) / 10;
  const repTimes = history.map((r) => ({ start: sec(r.startMs), end: sec(r.startMs + r.durationMs), counted: r.counted }));
  const viewsSeen: Record<string, number> = {};
  for (const r of analysis.perFrame) if (r.view) viewsSeen[r.view] = (viewsSeen[r.view] ?? 0) + 1;
  return { clip: clip.file, view: clip.view, repsExpected: clip.reps, repsCounted: analysis.reps, partialReps: analysis.partialReps, repTimes, viewsSeen, barFound: !!analysis.context.bar, outcomes };
}

export interface FaultSummary {
  fault: string;
  view: string;
  /** Reps that have the fault: flagged / unsure / missed / not judged from this view or no rep found. */
  positives: { n: number; fail: number; uncertain: number; pass: number; skipped: number };
  /** Reps without it: false alarm / unsure / correct pass / not judged. */
  negatives: { n: number; fail: number; uncertain: number; pass: number; skipped: number };
}

export function summarize(outcomes: RepOutcome[]): FaultSummary[] {
  const groups = new Map<string, FaultSummary>();
  for (const o of outcomes) {
    const key = `${o.fault}|${o.view}`;
    if (!groups.has(key)) {
      const empty = () => ({ n: 0, fail: 0, uncertain: 0, pass: 0, skipped: 0 });
      groups.set(key, { fault: o.fault, view: o.view, positives: empty(), negatives: empty() });
    }
    const g = groups.get(key)!;
    const bucket = o.expected ? g.positives : g.negatives;
    bucket.n++;
    if (o.got === "fail") bucket.fail++;
    else if (o.got === "uncertain") bucket.uncertain++;
    else if (o.got === "pass") bucket.pass++;
    else bucket.skipped++;
  }
  return [...groups.values()].sort((a, b) => a.fault.localeCompare(b.fault) || a.view.localeCompare(b.view));
}

const pct = (a: number, n: number) => (n ? `${Math.round((100 * a) / n)}%` : "–");

/**
 * Markdown table. Of the reps judged (fail or pass): sensitivity = faults
 * caught, specificity = clean reps left alone. "Bỏ qua" = uncertain or not
 * judged — honest abstentions, counted apart.
 */
export function toMarkdown(rows: FaultSummary[]): string {
  const lines = [
    "| Lỗi | Góc | Rep có lỗi | Bắt được | Bỏ sót | Không chắc / không chấm | Rep sạch | Báo nhầm | Không chắc / không chấm |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows) {
    const p = r.positives, q = r.negatives;
    lines.push(
      `| ${r.fault} | ${r.view} | ${p.n} | ${pct(p.fail, p.n)} | ${pct(p.pass, p.n)} | ${pct(p.uncertain + p.skipped, p.n)} | ${q.n} | ${pct(q.fail, q.n)} | ${pct(q.uncertain + q.skipped, q.n)} |`,
    );
  }
  return lines.join("\n");
}
