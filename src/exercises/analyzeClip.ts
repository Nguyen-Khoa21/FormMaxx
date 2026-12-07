import type { PoseFrame } from "../pose/types";
import type { AnalysisResult, ExerciseAnalyzer, RepRecord } from "./types";

export interface ClipAnalysis {
  /** Analyzer state after each frame — what to show when the video is paused on that frame. */
  perFrame: AnalysisResult[];
  /** Every rep of the clip, with verdicts that could only be judged at the end. */
  history: RepRecord[];
  reps: number;
  partialReps: number;
}

/** Run an analyzer over a whole clip, frame by frame, from a fresh state. */
export function analyzeClip(analyzer: ExerciseAnalyzer, frames: ReadonlyArray<PoseFrame | null>): ClipAnalysis {
  analyzer.reset();
  const perFrame = frames.map((f) => analyzer.update(f));
  const history = analyzer.finish();
  const last = perFrame[perFrame.length - 1];
  // finish() may close a rep that was still in progress on the last frame.
  const seen = (last?.reps ?? 0) + (last?.partialReps ?? 0);
  const closedAtEnd = history.filter((r) => r.index > seen);
  return {
    perFrame,
    history,
    reps: (last?.reps ?? 0) + closedAtEnd.filter((r) => r.counted).length,
    partialReps: (last?.partialReps ?? 0) + closedAtEnd.filter((r) => !r.counted).length,
  };
}
