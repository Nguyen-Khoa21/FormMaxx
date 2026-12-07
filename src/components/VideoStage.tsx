import { useEffect, useState, type RefObject } from "react";
import type { ExerciseMeta } from "../exercises";
import type { AnalysisResult } from "../exercises/types";
import type { SourceKind } from "../hooks/useVideoSource";

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  kind: SourceKind;
  mirrored: boolean;
  result: AnalysisResult | null;
  exercise: ExerciseMeta;
  engineReady: boolean;
  onDropFile: (f: File) => void;
}

export function VideoStage({ videoRef, canvasRef, kind, mirrored, result, exercise, engineReady, onDropFile }: Props) {
  const [aspect, setAspect] = useState(16 / 9);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const update = () => v.videoWidth && setAspect(v.videoWidth / v.videoHeight);
    v.addEventListener("loadedmetadata", update);
    v.addEventListener("resize", update);
    return () => {
      v.removeEventListener("loadedmetadata", update);
      v.removeEventListener("resize", update);
    };
  }, [videoRef]);

  const phaseLabel = result ? (exercise.phases.find((p) => p.id === result.phase)?.label ?? result.phase) : null;
  const topFault = result?.liveFaults[0];

  return (
    <div
      className={`relative overflow-hidden rounded-xl border bg-black ${dragOver ? "border-lime-300" : "border-zinc-800"}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onDropFile(f);
      }}
    >
      <div className="relative mx-auto max-h-[72vh]" style={{ aspectRatio: aspect }}>
        <video
          ref={videoRef}
          playsInline
          muted
          className={`absolute inset-0 h-full w-full object-contain ${kind === "none" ? "invisible" : ""}`}
          style={{ transform: mirrored ? "scaleX(-1)" : undefined }}
        />
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        {kind === "none" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-2xl border border-zinc-800 bg-zinc-900 text-2xl">◎</div>
            <p className="text-lg font-semibold text-zinc-100">Bật webcam hoặc kéo thả video vào đây</p>
            <p className="max-w-md text-sm text-zinc-500">{exercise.cameraTip}</p>
          </div>
        )}

        {kind !== "none" && result && (
          <>
            {/* HUD: big enough to read from a few meters away */}
            <div className="absolute top-3 left-3 flex items-stretch gap-2">
              <div className="rounded-lg bg-zinc-950/80 px-3 py-1.5 backdrop-blur">
                <div className="text-[10px] tracking-widest text-zinc-500 uppercase">Reps</div>
                <div className="font-mono text-4xl leading-none font-bold text-lime-300 tabular-nums">{result.reps}</div>
              </div>
              <div className="flex flex-col justify-center rounded-lg bg-zinc-950/80 px-3 py-1.5 backdrop-blur">
                <div className="text-[10px] tracking-widest text-zinc-500 uppercase">Phase</div>
                <div className="text-base font-semibold text-zinc-100">{phaseLabel}</div>
              </div>
            </div>

            {!result.tracking && (
              <div className="absolute inset-x-0 top-1/2 mx-auto w-fit max-w-[80%] -translate-y-1/2 rounded-lg bg-zinc-950/85 px-4 py-2 text-center text-sm text-zinc-200">
                {result.trackingMessage}
              </div>
            )}

            {topFault && (
              <div
                className={`absolute inset-x-3 bottom-3 rounded-lg px-4 py-2.5 text-center text-base font-semibold backdrop-blur ${
                  topFault.severity === "error" ? "bg-red-500/85 text-white" : "bg-amber-400/90 text-zinc-950"
                }`}
              >
                {topFault.label}: <span className="font-normal">{topFault.cue}</span>
              </div>
            )}
          </>
        )}

        {kind !== "none" && !engineReady && (
          <div className="absolute inset-0 grid place-items-center bg-zinc-950/60 text-sm text-zinc-300">Đang tải model pose…</div>
        )}
      </div>
    </div>
  );
}
