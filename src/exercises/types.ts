import type { BarLine, GrayImage } from "../scene/bar";
import type { BarView } from "../scene/barView";
import type { PoseFrame } from "../pose/types";

export type ExerciseId = "squat" | "pullup" | "pushup";

export type Severity = "warn" | "error";

export interface FaultDef {
  id: string;
  /** Short label for chips / history. */
  label: string;
  /** Coaching cue shown live. */
  cue: string;
  severity: Severity;
}

export interface ActiveFault extends FaultDef {
  /** Landmark indices to highlight on the skeleton. */
  joints: number[];
}

export interface AngleReading {
  key: string;
  label: string;
  value: number;
  /** Landmark index where the value is drawn on the overlay. */
  joint: number;
}

/** Body yaw vs the camera: front ≤ ~30°, side ≥ ~55°, oblique in between (exercises/common.ts ViewTracker). */
export type CameraView = "front" | "oblique" | "side";

/**
 * Outcome of checking one fault on one rep.
 * - pass / fail: the measurement is clearly on one side of the threshold.
 * - uncertain: we looked, but can't say (too close to the threshold, joints hidden…).
 * - not_applicable: this fault can't be judged from this camera view / mode.
 */
export type VerdictStatus = "pass" | "fail" | "uncertain" | "not_applicable";

export type VerdictReason = "wrong_view" | "occluded" | "near_threshold" | "low_quality" | "mode_disabled";

export interface FaultVerdict {
  fault: FaultDef;
  status: VerdictStatus;
  /** 0..1 — how likely the rep has this fault. 0.5 = no idea. */
  confidence: number;
  measured?: number;
  threshold?: number;
  reason?: VerdictReason;
}

export interface RepRecord {
  index: number;
  /** false = partial rep (did not reach the required range of motion). */
  counted: boolean;
  /** Media time (ms) when the rep started — for jumping to it in the video. */
  startMs: number;
  durationMs: number;
  /** Faults this rep clearly has (= verdicts with status "fail"). */
  faults: FaultDef[];
  /** One verdict per fault the analyzer checks, including pass / uncertain / not_applicable. */
  verdicts: FaultVerdict[];
  /** Key metrics captured over the rep (e.g. min knee angle). */
  metrics: Record<string, number>;
}

export interface AnalysisResult {
  exercise: ExerciseId;
  phase: string;
  reps: number;
  partialReps: number;
  angles: AngleReading[];
  liveFaults: ActiveFault[];
  history: RepRecord[];
  /** False if the key joints are not visible enough to analyze. */
  tracking: boolean;
  trackingMessage?: string;
  /** Detected camera view, if the analyzer cares about it. */
  view?: CameraView;
  debug: Record<string, number | string | boolean>;
}

/**
 * What the whole clip says about how it was filmed (exercises/calibrate.ts).
 * Decided once before any rep is judged, so it can't flicker between frames.
 */
export interface ClipContext {
  /** One camera view for the whole set (median body yaw). */
  view: CameraView;
  /** Median body yaw, degrees (0 = facing the camera, 90 = side-on). */
  yaw: number;
  /** The side the model saw best (the side facing the camera in a side view). */
  primarySide: "left" | "right";
  /** Camera roll (degrees) undone before measuring; 0 = level or not corrected. */
  rollDeg: number;
  /** Tilt of the upright body axis (or the floor line, push-up) that was measured (NaN = too few frames). */
  measuredRollDeg: number;
  /** Upright frames the roll was measured on. */
  rollFrames: number;
  /** Time between frames, ms. */
  frameMs: number;
  /** The pull-up bar found in the picture (normalized image coords, before levelling); null = not found / not looked for. */
  bar: BarLine | null;
  /** The bar's direction to the camera (pull-up, scene/barView.ts); null = unknown. */
  barView?: BarView | null;
  /** The pose looks like another variant than the one chosen (push-up); shown to the user, verdicts unchanged. */
  variantWarning?: string;
}

/** What the video itself shows besides the poses, for prepare(). */
export interface ClipScene {
  /** Per-pixel median of frames spread over the clip: what stays still (scene/bar.ts). */
  background?: GrayImage | null;
  /**
   * Poses from a fitted 3D body model (SAM 3D Body), not MediaPipe's landmarks:
   * - a straight arm reads straight (real dead hangs: 167–171°); MediaPipe tops out
   *   near 150°, so with it a set that never reads straight may still have been;
   * - depth is real, so fore-aft checks (pull-up kip and swing; squat depth,
   *   torso lean and lockout) work from any camera angle, not only side-on.
   */
  bodyModel?: boolean;
}

export interface ExerciseAnalyzer {
  readonly id: ExerciseId;
  /**
   * Offline: look at the whole clip before the frame-by-frame pass (call after
   * reset()). Fixes the camera view, the side facing the camera, the camera roll
   * and the frame rate for this clip. Without it, the view is tracked frame by
   * frame and nothing is levelled.
   */
  prepare(frames: ReadonlyArray<PoseFrame | null>, scene?: ClipScene): ClipContext;
  /**
   * Pass `null` when no person was detected in the frame, with `hidden` when
   * that is because someone else is in front of the athlete.
   */
  update(frame: PoseFrame | null, info?: { hidden?: boolean }): AnalysisResult;
  /** End of the clip: judge anything still pending (e.g. lockout of the last rep) and return the full history. */
  finish(): RepRecord[];
  reset(): void;
}
