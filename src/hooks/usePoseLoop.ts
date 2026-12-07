import { useEffect, useRef, useState, type RefObject } from "react";
import { drawPose } from "../components/drawPose";
import type { AnalysisResult, ExerciseAnalyzer } from "../exercises/types";
import { PoseSmoother } from "../geometry/smoothing";
import type { PoseEngine } from "../pose/PoseEngine";

interface Options {
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  engine: PoseEngine | null;
  analyzer: ExerciseAnalyzer;
  mirrored: boolean;
  smoothing: boolean;
  active: boolean;
}

/**
 * Per-frame pipeline: video frame -> pose engine -> smoothing -> exercise
 * analyzer -> canvas overlay. Detection only runs when the video shows a new
 * frame, so a paused uploaded clip costs nothing.
 */
export function usePoseLoop({ videoRef, canvasRef, engine, analyzer, mirrored, smoothing, active }: Options) {
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [fps, setFps] = useState(0);
  const latest = useRef({ analyzer, mirrored, smoothing });
  latest.current = { analyzer, mirrored, smoothing };

  // Fresh result panel + overlay when the exercise changes or counts are reset.
  useEffect(() => {
    setResult(null);
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  }, [analyzer, canvasRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!engine || !active || !video) return;

    let raf = 0;
    let lastTs = 0;
    let lastVideoTime = -1;
    let frames = 0;
    let fpsWindowStart = performance.now();
    const smoother = new PoseSmoother();
    const resetSmoother = () => smoother.reset();
    video.addEventListener("seeked", resetSmoother);

    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (video.readyState < 2 || video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;

      // MediaPipe VIDEO mode requires strictly increasing timestamps.
      let ts = performance.now();
      if (ts <= lastTs) ts = lastTs + 1;
      lastTs = ts;

      const { analyzer, mirrored, smoothing } = latest.current;
      const raw = engine.detect(video, ts);
      if (!raw) smoother.reset();
      const frame = raw && smoothing ? smoother.apply(raw) : raw;
      const res = analyzer.update(frame);

      const canvas = canvasRef.current;
      if (canvas) drawPose(canvas, video, frame, res, mirrored);
      setResult(res);

      frames++;
      const now = performance.now();
      if (now - fpsWindowStart >= 500) {
        setFps((frames * 1000) / (now - fpsWindowStart));
        frames = 0;
        fpsWindowStart = now;
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      video.removeEventListener("seeked", resetSmoother);
      const canvas = canvasRef.current;
      canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [engine, active, videoRef, canvasRef]);

  return { result, fps };
}
