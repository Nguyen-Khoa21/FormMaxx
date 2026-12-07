import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { PoseEngine } from "./PoseEngine";
import type { Landmark, ModelVariant, PoseFrame } from "./types";

// Keep the WASM runtime in lock-step with the installed npm package.
const TASKS_VISION_VERSION = "1.3.0";
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm`;

const modelUrl = (variant: ModelVariant) =>
  `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${variant}/float16/latest/pose_landmarker_${variant}.task`;

export interface MediaPipeEngineOptions {
  variant: ModelVariant;
  minDetectionConfidence?: number;
  minTrackingConfidence?: number;
}

const toLandmarks = (pts: ReadonlyArray<{ x: number; y: number; z: number; visibility?: number }>): Landmark[] =>
  pts.map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility ?? 0 }));

export class MediaPipePoseEngine implements PoseEngine {
  readonly name: string;
  backend = "—";
  private landmarker: PoseLandmarker | null = null;
  /** MediaPipe VIDEO mode needs strictly increasing timestamps across ALL calls, even across clips. */
  private lastTs = -Infinity;
  private tsOffset = 0;
  private readonly opts: MediaPipeEngineOptions;

  constructor(opts: MediaPipeEngineOptions) {
    this.opts = opts;
    this.name = `MediaPipe BlazePose (${opts.variant})`;
  }

  async init(): Promise<void> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    const create = (delegate: "GPU" | "CPU") =>
      PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: modelUrl(this.opts.variant), delegate },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: this.opts.minDetectionConfidence ?? 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: this.opts.minTrackingConfidence ?? 0.5,
        outputSegmentationMasks: false,
      });

    try {
      this.landmarker = await create("GPU");
      this.backend = "GPU";
    } catch (err) {
      console.warn("[FormMaxx] GPU delegate failed, falling back to CPU", err);
      this.landmarker = await create("CPU");
      this.backend = "CPU";
    }
  }

  detect(source: HTMLVideoElement, timestampMs: number): PoseFrame | null {
    if (!this.landmarker || source.readyState < 2 || source.videoWidth === 0) return null;
    // A new clip restarts at 0: shift it past the previous one, keeping the real
    // spacing between frames (MediaPipe's internal filtering depends on it).
    if (timestampMs + this.tsOffset <= this.lastTs) this.tsOffset = this.lastTs + 1000 - timestampMs;
    const ts = timestampMs + this.tsOffset;
    this.lastTs = ts;
    const result = this.landmarker.detectForVideo(source, ts);
    const image = result.landmarks[0];
    const world = result.worldLandmarks[0];
    if (!image || !world) return null;
    return {
      image: toLandmarks(image),
      world: toLandmarks(world),
      timestamp: timestampMs,
      aspect: source.videoWidth / source.videoHeight,
    };
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}
