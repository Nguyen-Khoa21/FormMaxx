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

export interface RepRecord {
  index: number;
  /** false = partial rep (did not reach the required range of motion). */
  counted: boolean;
  durationMs: number;
  faults: FaultDef[];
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
  view?: "front" | "side";
  debug: Record<string, number | string | boolean>;
}

export interface ExerciseAnalyzer {
  readonly id: ExerciseId;
  /** Pass `null` when no person was detected in the frame. */
  update(frame: PoseFrame | null): AnalysisResult;
  reset(): void;
}
