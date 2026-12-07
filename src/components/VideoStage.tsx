import { useEffect, useState, type MouseEvent, type RefObject } from "react";
import type { ExerciseMeta } from "../exercises";
import type { AnalysisResult } from "../exercises/types";
import type { ClipState } from "../hooks/useClipAnalysis";

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  hasFile: boolean;
  clip: ClipState;
  /** Analysis at the frame being shown. */
  result: AnalysisResult | null;
  exercise: ExerciseMeta;
  engineReady: boolean;
  onDropFile: (f: File) => void;
  /** People seen in the clip; with more than one, clicking picks who to analyze. */
  people: number;
  /** Click on the video, normalized image coords (0..1). */
  onPickSubject?: (x: number, y: number) => void;
  /** The athlete is hidden by someone else in the frame being shown. */
  occluded: boolean;
}

export function VideoStage({ videoRef, canvasRef, hasFile, clip, result, exercise, engineReady, onDropFile, people, onPickSubject, occluded }: Props) {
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
  const canPick = clip.status === "done" && people > 1 && !!onPickSubject;

  /** Click → normalized video coords, accounting for object-contain letterboxing. */
  const pick = (e: MouseEvent<HTMLDivElement>) => {
    const v = videoRef.current;
    if (!canPick || !v?.videoWidth) return;
    const r = e.currentTarget.getBoundingClientRect();
    const scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const w = v.videoWidth * scale;
    const h = v.videoHeight * scale;
    const x = (e.clientX - r.left - (r.width - w) / 2) / w;
    const y = (e.clientY - r.top - (r.height - h) / 2) / h;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    onPickSubject?.(x, y);
  };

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
      <div
        className={`relative mx-auto max-h-[72vh] ${canPick ? "cursor-crosshair" : ""}`}
        style={{ aspectRatio: aspect }}
        onClick={pick}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          className={`absolute inset-0 h-full w-full object-contain ${hasFile ? "" : "invisible"}`}
        />
        <canvas
          ref={canvasRef}
          className={`pointer-events-none absolute inset-0 h-full w-full ${clip.status === "done" ? "" : "invisible"}`}
        />

        {!hasFile && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-2xl border border-zinc-800 bg-zinc-900 text-2xl">◎</div>
            <p className="text-lg font-semibold text-zinc-100">Kéo thả video vào đây</p>
            <p className="max-w-md text-sm text-zinc-400">
              App phân tích lần lượt TỪNG khung hình bằng model Heavy, xong mới cho xem lại kèm kết quả.
            </p>
            <p className="max-w-md text-sm text-zinc-500">{exercise.cameraTip}</p>
          </div>
        )}

        {clip.status === "done" && result && (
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

            {(occluded || !result.tracking) && (
              <div className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto w-fit max-w-[80%] -translate-y-1/2 rounded-lg bg-zinc-950/85 px-4 py-2 text-center text-sm text-zinc-200">
                {occluded ? "Bị người khác che, tạm bỏ qua khung này" : result.trackingMessage}
              </div>
            )}

            {canPick && (
              <div className="pointer-events-none absolute top-3 right-3 rounded-lg bg-zinc-950/80 px-3 py-1.5 text-xs text-zinc-300 backdrop-blur">
                {people} người · Click để chọn người tập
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

        {hasFile && !engineReady && (
          <div className="absolute inset-0 grid place-items-center bg-zinc-950/60 text-sm text-zinc-300">Đang tải model pose…</div>
        )}

        {hasFile && engineReady && clip.status === "analyzing" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-zinc-950/75 p-6 text-center">
            <div className="text-sm font-semibold text-zinc-100">Đang phân tích từng khung hình…</div>
            <div className="h-2 w-72 max-w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-lime-300 transition-[width]"
                style={{ width: `${clip.progress ? (clip.progress.done / clip.progress.total) * 100 : 0}%` }}
              />
            </div>
            <div className="font-mono text-xs text-zinc-400 tabular-nums">
              {clip.progress ? `${clip.progress.done} / ${clip.progress.total} khung` : "Đang đo tốc độ khung hình…"}
            </div>
          </div>
        )}

        {hasFile && clip.status === "error" && (
          <div className="absolute inset-0 grid place-items-center bg-zinc-950/75 p-6 text-center text-sm text-red-300">
            Phân tích thất bại: {clip.error}
          </div>
        )}
      </div>
    </div>
  );
}
