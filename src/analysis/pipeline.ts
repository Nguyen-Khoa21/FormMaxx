import { EXERCISES, type ExerciseId, type ExerciseOptions } from "../exercises";
import { analyzeClip, type ClipAnalysis } from "../exercises/analyzeClip";
import type { PoseClip } from "../pose/extractSequence";
import { alignToSubject } from "../pose/alignImported";
import { isBodyModel } from "../pose/importClip";
import { selectSubject, type SubjectPick, type TrackedClip } from "../pose/selectSubject";

/**
 * The steps from stored poses to verdicts, shared by the app and the
 * evaluation (eval/), so a labeled clip is scored exactly as the app judges it.
 */

/** The browser (MediaPipe) run of the video and who it found the athlete to be. */
export interface BrowserRun {
  clip: PoseClip;
  tracked: TrackedClip;
}

export function trackBrowserRun(clip: PoseClip, pick: SubjectPick | null): BrowserRun {
  return { clip, tracked: selectSubject(clip.candidates, { pick }) };
}

/**
 * Who the athlete is in `clip`. The browser run decides it whenever there is
 * one: poses imported from elsewhere (one person per frame) are matched against
 * the athlete it tracked. `pick` is in frames of the browser run when there is one.
 */
export function trackClip(clip: PoseClip, pick: SubjectPick | null, browser: BrowserRun | null): TrackedClip {
  if (browser && clip === browser.clip) return browser.tracked;
  if (browser) return alignToSubject(clip, browser.clip, browser.tracked);
  return selectSubject(clip.candidates, { pick });
}

/**
 * Judge the athlete's frames with a fresh analyzer for this exercise and options.
 * `browser`: the browser run of the same video, whose still background (the bar
 * in the picture) also serves poses imported from elsewhere.
 */
export function analyzeTracked(
  exercise: ExerciseId,
  options: ExerciseOptions,
  clip: PoseClip,
  tracked: TrackedClip,
  browser: Pick<PoseClip, "background"> | null = null,
): ClipAnalysis {
  return analyzeClip(
    EXERCISES[exercise].create(options),
    tracked.subject,
    {
      flags: tracked.occluded,
      timeOf: (i) => (i + 0.5) * clip.frameDurationMs, // frame centres, same clock as the poses
    },
    { background: clip.background ?? browser?.background ?? null, readsStraightArms: isBodyModel(clip.engine) },
  );
}
