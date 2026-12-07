import type { PoseFrame } from "./types";

/**
 * Anything that turns a video frame into body landmarks.
 * MediaPipe is the first implementation; MoveNet / RTMPose / a native mobile
 * SDK can be added later behind the same interface.
 */
export interface PoseEngine {
  readonly name: string;
  /** Which compute backend ended up being used (e.g. "GPU", "CPU"). */
  readonly backend: string;
  init(): Promise<void>;
  /**
   * Every person found in the frame (empty = nobody). Order carries no meaning:
   * picking out the athlete is done later over the whole clip (selectSubject).
   * `timestampMs` is stored on the returned frames (e.g. media time of the frame).
   */
  detect(source: HTMLVideoElement, timestampMs: number): PoseFrame[];
  dispose(): void;
}
