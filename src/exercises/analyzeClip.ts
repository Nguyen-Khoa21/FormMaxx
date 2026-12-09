import type { PoseFrame } from "../pose/types";
import { TRACKING_CONFIG } from "./config";
import type { AnalysisResult, ClipContext, ClipScene, ExerciseAnalyzer, RepRecord } from "./types";

export interface ClipAnalysis {
  /** Analyzer state after each frame — what to show when the video is paused on that frame. */
  perFrame: AnalysisResult[];
  /** Every rep of the clip, with verdicts that could only be judged at the end. */
  history: RepRecord[];
  reps: number;
  partialReps: number;
  /** How the clip was filmed, as found from all of its frames before judging (view, camera roll, frame rate). */
  context: ClipContext;
}

export interface Occlusion {
  /** Per frame: the athlete was hidden by someone else (see selectSubject). */
  flags: boolean[];
  /** Media time (ms) of frame i, in the same clock as the frames' timestamps. */
  timeOf: (frame: number) => number;
}

/**
 * A rep that was largely hidden can't be judged: its missing frames may be
 * exactly the bottom or the top. Turn its "fail" verdicts into "uncertain"
 * instead of blaming the athlete for something we did not see.
 */
function markOccludedReps(history: RepRecord[], occ: Occlusion): RepRecord[] {
  return history.map((rep) => {
    const end = rep.startMs + rep.durationMs;
    let total = 0;
    let hidden = 0;
    occ.flags.forEach((flag, i) => {
      const t = occ.timeOf(i);
      if (t < rep.startMs || t > end) return;
      total++;
      if (flag) hidden++;
    });
    const share = total ? hidden / total : 0;
    if (share < TRACKING_CONFIG.occludedRepShare) return rep;
    const verdicts = rep.verdicts.map((v) => (v.status === "fail" ? { ...v, status: "uncertain" as const, reason: "occluded" as const } : v));
    return {
      ...rep,
      verdicts,
      faults: verdicts.filter((v) => v.status === "fail").map((v) => v.fault),
      metrics: { ...rep.metrics, occludedPct: Math.round(share * 100) },
    };
  });
}

/**
 * Run an analyzer over a whole clip from a fresh state: first a look at every
 * frame (camera view, camera roll, frame rate — fixed for the clip), then frame by frame.
 */
export function analyzeClip(
  analyzer: ExerciseAnalyzer,
  frames: ReadonlyArray<PoseFrame | null>,
  occlusion?: Occlusion,
  scene?: ClipScene,
): ClipAnalysis {
  analyzer.reset();
  const context = analyzer.prepare(frames, scene);
  const perFrame = frames.map((f, i) => analyzer.update(f, { hidden: !f && !!occlusion?.flags[i] }));
  const finished = analyzer.finish();
  const history = occlusion ? markOccludedReps(finished, occlusion) : finished;
  const last = perFrame[perFrame.length - 1];
  // finish() may close a rep that was still in progress on the last frame.
  const seen = (last?.reps ?? 0) + (last?.partialReps ?? 0);
  const closedAtEnd = history.filter((r) => r.index > seen);
  return {
    perFrame,
    history,
    reps: (last?.reps ?? 0) + closedAtEnd.filter((r) => r.counted).length,
    partialReps: (last?.partialReps ?? 0) + closedAtEnd.filter((r) => !r.counted).length,
    context,
  };
}
