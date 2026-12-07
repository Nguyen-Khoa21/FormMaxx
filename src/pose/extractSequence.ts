import type { PoseEngine } from "./PoseEngine";
import type { PoseFrame } from "./types";

/** Poses for every frame of an uploaded clip. */
export interface PoseClip {
  /**
   * One entry per video frame: every person found in it (empty = nobody).
   * Which one is the athlete is decided over the whole clip by `selectSubject`.
   */
  candidates: PoseFrame[][];
  frameDurationMs: number;
  fps: number;
  durationMs: number;
  width: number;
  height: number;
  engine: string;
}

export interface ExtractProgress {
  done: number;
  total: number;
}

const FALLBACK_FPS = 30;

function once<K extends keyof HTMLVideoElementEventMap>(v: HTMLVideoElement, type: K, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      v.removeEventListener(type, done);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const done = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    v.addEventListener(type, done, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function seek(v: HTMLVideoElement, t: number, signal?: AbortSignal) {
  if (Math.abs(v.currentTime - t) < 1e-6 && !v.seeking) return;
  const seeked = once(v, "seeked", signal);
  v.currentTime = t;
  await seeked;
}

/**
 * HTML video exposes no frame rate. Play a short stretch and read the media
 * time of each presented frame (requestVideoFrameCallback); the smallest
 * common step between frames is the frame duration.
 */
async function estimateFrameDuration(v: HTMLVideoElement, signal?: AbortSignal): Promise<number> {
  if (!("requestVideoFrameCallback" in v)) return 1 / FALLBACK_FPS;
  const times: number[] = [];
  await seek(v, 0, signal);
  const wasMuted = v.muted;
  v.muted = true;
  await new Promise<void>((resolve) => {
    const stopAt = performance.now() + 1500;
    const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
      times.push(meta.mediaTime);
      if (times.length >= 24 || performance.now() > stopAt || signal?.aborted || v.ended) resolve();
      else v.requestVideoFrameCallback(onFrame);
    };
    v.requestVideoFrameCallback(onFrame);
    v.play().catch(() => resolve());
    setTimeout(resolve, 2000);
    signal?.addEventListener("abort", () => resolve(), { once: true });
  });
  v.pause();
  v.muted = wasMuted;
  const diffs = times
    .slice(1)
    .map((t, i) => t - times[i])
    .filter((d) => d > 0.004)
    .sort((a, b) => a - b);
  if (diffs.length < 3) return 1 / FALLBACK_FPS;
  // Low quantile: skipped presentations only ever make a step longer.
  const d = diffs[Math.floor(diffs.length * 0.25)];
  return Math.min(1 / 10, Math.max(1 / 240, d));
}

/**
 * Run the pose engine on EVERY frame of a loaded video by seeking frame by
 * frame. Slower than real time, but no frame is skipped and the result does
 * not depend on how fast the machine is.
 */
export async function extractPoseSequence(
  v: HTMLVideoElement,
  engine: PoseEngine,
  opts: { onProgress?: (p: ExtractProgress) => void; signal?: AbortSignal } = {},
): Promise<PoseClip> {
  const { onProgress, signal } = opts;
  if (v.readyState < 1) await once(v, "loadedmetadata", signal);
  v.pause();

  const frameDur = await estimateFrameDuration(v, signal);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const duration = v.duration;
  const total = Math.max(1, Math.floor(duration / frameDur + 1e-6));
  const candidates: PoseFrame[][] = [];

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    // Middle of the frame interval, so rounding never lands on the neighbour.
    const t = Math.min((i + 0.5) * frameDur, Math.max(0, duration - frameDur / 4));
    await seek(v, t, signal);
    candidates.push(engine.detect(v, t * 1000));
    onProgress?.({ done: i + 1, total });
  }

  // Park on the middle of the first frame, so frame steps land on frame centres too.
  await seek(v, frameDur / 2, signal);
  return {
    candidates,
    frameDurationMs: frameDur * 1000,
    fps: 1 / frameDur,
    durationMs: duration * 1000,
    width: v.videoWidth,
    height: v.videoHeight,
    engine: engine.name,
  };
}
