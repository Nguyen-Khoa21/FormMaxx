import type { PoseFrame } from "../pose/types";

export type ExerciseId = "squat" | "pullup";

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

export interface ExerciseAnalyzer {
  readonly id: ExerciseId;
  /**
   * Pass `null` when no person was detected in the frame, with `hidden` when
   * that is because someone else is in front of the athlete.
   */
  update(frame: PoseFrame | null, info?: { hidden?: boolean }): AnalysisResult;
  /** End of the clip: judge anything still pending (e.g. lockout of the last rep) and return the full history. */
  finish(): RepRecord[];
  reset(): void;
}
