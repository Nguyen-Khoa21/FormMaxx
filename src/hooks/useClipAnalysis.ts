import { useEffect, useRef, useState, type RefObject } from "react";
import { extractPoseSequence, type ExtractProgress, type PoseClip } from "../pose/extractSequence";
import type { PoseEngine } from "../pose/PoseEngine";

export type ClipState =
  | { status: "idle" }
  | { status: "analyzing"; progress: ExtractProgress | null }
  | { status: "done"; clip: PoseClip }
  | { status: "error"; error: string };

/**
 * Runs the pose engine on every frame of the loaded file, once per file and
 * engine. Exercise choice and thresholds don't need this
 * step again — they only re-run the analyzers over the stored frames.
 *
 * `enabled = false` pauses it (the <video> is needed for something else, e.g.
 * reviewing imported poses). A finished result is kept, so turning it back on
 * shows it again without re-analyzing; an unfinished run starts over.
 *
 * `preloaded`: poses of this file kept from an earlier visit (history) — used
 * as is, no analysis.
 */
export function useClipAnalysis(
  videoRef: RefObject<HTMLVideoElement | null>,
  engine: PoseEngine | null,
  fileId: number,
  hasFile: boolean,
  enabled = true,
  preloaded: PoseClip | null = null,
) {
  const [state, setState] = useState<ClipState>({ status: "idle" });
  // Runs share one <video>: a new run waits until the cancelled one has fully stopped.
  const previousRun = useRef<Promise<unknown>>(Promise.resolve());
  const finished = useRef<{ fileId: number; engine: PoseEngine | null; clip: PoseClip } | null>(null);

  useEffect(() => {
    const v = videoRef.current;
    if (!hasFile || !v) {
      finished.current = null;
      setState({ status: "idle" });
      return;
    }
    if (preloaded) {
      finished.current = { fileId, engine, clip: preloaded };
      setState({ status: "done", clip: preloaded });
      return;
    }
    if (!engine) return; // model still loading — the effect re-runs when it is ready
    const done = finished.current;
    if (done && done.fileId === fileId && done.engine === engine) {
      setState({ status: "done", clip: done.clip });
      return;
    }
    if (!enabled) {
      setState({ status: "idle" });
      return;
    }
    const ctrl = new AbortController();
    setState({ status: "analyzing", progress: null });
    let lastUi = 0;
    const run = previousRun.current.then(() => extractPoseSequence(v, engine, {
      signal: ctrl.signal,
      onProgress: (p) => {
        const now = performance.now();
        if (now - lastUi > 100 || p.done === p.total) {
          lastUi = now;
          setState({ status: "analyzing", progress: p });
        }
      },
    }));
    previousRun.current = run.catch(() => undefined);
    run
      .then((clip) => {
        if (ctrl.signal.aborted) return;
        finished.current = { fileId, engine, clip };
        setState({ status: "done", clip });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setState({ status: "error", error: err instanceof Error ? err.message : String(err) });
      });
    return () => ctrl.abort();
  }, [videoRef, engine, fileId, hasFile, enabled, preloaded]);

  return state;
}

/** Index of the analyzed frame the video is currently showing. */
export function usePlayhead(videoRef: RefObject<HTMLVideoElement | null>, clip: PoseClip | null): number {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !clip) return;
    const sync = () => {
      const i = Math.min(clip.candidates.length - 1, Math.max(0, Math.floor((v.currentTime * 1000) / clip.frameDurationMs)));
      setIndex((prev) => (prev === i ? prev : i));
    };
    // Seeks / frame steps while paused: event driven. While playing: every animation frame.
    let raf = 0;
    const loop = () => {
      sync();
      raf = requestAnimationFrame(loop);
    };
    const onPlay = () => {
      cancelAnimationFrame(raf);
      loop();
    };
    const onPause = () => {
      cancelAnimationFrame(raf);
      sync();
    };
    const events = ["seeked", "timeupdate", "loadeddata"] as const;
    events.forEach((e) => v.addEventListener(e, sync));
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    if (v.paused) sync();
    else onPlay();
    return () => {
      cancelAnimationFrame(raf);
      events.forEach((e) => v.removeEventListener(e, sync));
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
    };
  }, [videoRef, clip]);

  return clip ? Math.min(index, clip.candidates.length - 1) : 0;
}
