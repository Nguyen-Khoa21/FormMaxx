import { useEffect, useMemo, useRef, useState } from "react";
import { drawPose } from "./components/drawPose";
import { PlaybackControls } from "./components/PlaybackControls";
import { AnglesPanel, DebugPanel, FaultPanel, HistoryPanel, RepPanel } from "./components/Panels";
import { Button, Card, Segmented } from "./components/ui";
import { VideoStage } from "./components/VideoStage";
import { DEFAULT_OPTIONS, EXERCISES, type BarPosition, type ExerciseId, type PullupMode } from "./exercises";
import { analyzeClip } from "./exercises/analyzeClip";
import type { AnalysisResult } from "./exercises/types";
import { useClipAnalysis, usePlayhead } from "./hooks/useClipAnalysis";
import { usePoseEngine } from "./hooks/usePoseEngine";
import { useVideoSource } from "./hooks/useVideoSource";
import type { ModelVariant } from "./pose/types";

export default function App() {
  const [exerciseId, setExerciseId] = useState<ExerciseId>("squat");
  const [variant, setVariant] = useState<ModelVariant>("heavy");
  const [barPosition, setBarPosition] = useState<BarPosition>(DEFAULT_OPTIONS.barPosition);
  const [pullupMode, setPullupMode] = useState<PullupMode>(DEFAULT_OPTIONS.pullupMode);

  const exercise = EXERCISES[exerciseId];
  const engineState = usePoseEngine(variant);
  const source = useVideoSource();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // 1) Pose for every frame — once per file and model variant.
  const clipState = useClipAnalysis(source.videoRef, engineState.engine, source.fileId, source.hasFile);
  const clip = clipState.status === "done" ? clipState.clip : null;

  // 2) Exercise analysis over the stored frames — cheap, re-runs when exercise/options change.
  const analysis = useMemo(
    () => (clip ? analyzeClip(exercise.create({ barPosition, pullupMode }), clip.frames) : null),
    [clip, exercise, barPosition, pullupMode],
  );

  // 3) Review: show the frame under the playhead.
  const frameIndex = usePlayhead(source.videoRef, clip);
  const current: AnalysisResult | null = analysis?.perFrame[frameIndex] ?? null;
  const summary: AnalysisResult | null =
    analysis && current ? { ...current, reps: analysis.reps, partialReps: analysis.partialReps, history: analysis.history } : null;
  const activeRep = useMemo(() => {
    if (!analysis || !clip) return undefined;
    const t = frameIndex * clip.frameDurationMs;
    return analysis.history.find((r) => t >= r.startMs && t <= r.startMs + r.durationMs)?.index;
  }, [analysis, clip, frameIndex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = source.videoRef.current;
    if (!canvas || !video) return;
    if (!clip || !current) {
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    drawPose(canvas, video, clip.frames[frameIndex], current);
  }, [clip, current, frameIndex, source.videoRef]);

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-4 px-5 py-3">
          <div className="flex items-baseline gap-2">
            <span className="text-xl font-black tracking-tight">
              Form<span className="text-lime-300">Maxx</span>
            </span>
            <span className="rounded border border-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold tracking-widest text-zinc-500 uppercase">
              Test lab
            </span>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <EngineBadge state={engineState} />
            <Segmented
              size="sm"
              value={variant}
              onChange={setVariant}
              options={[
                { value: "lite", label: "Lite" },
                { value: "full", label: "Full" },
                { value: "heavy", label: "Heavy" },
              ]}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1500px] gap-5 px-5 py-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              value={exerciseId}
              onChange={setExerciseId}
              options={Object.values(EXERCISES).map((e) => ({ value: e.id, label: e.name }))}
            />
            {exerciseId === "squat" ? (
              <Segmented
                size="sm"
                value={barPosition}
                onChange={setBarPosition}
                options={[
                  { value: "none", label: "Không tạ" },
                  { value: "high", label: "High-bar" },
                  { value: "low", label: "Low-bar" },
                ]}
              />
            ) : (
              <Segmented
                size="sm"
                value={pullupMode}
                onChange={setPullupMode}
                options={[
                  { value: "strict", label: "Strict" },
                  { value: "kipping", label: "Kipping" },
                ]}
              />
            )}
            <div className="h-6 w-px bg-zinc-800" />
            <Button variant={source.hasFile ? "default" : "primary"} onClick={() => fileInput.current?.click()}>
              ⇪ Upload video
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) source.loadFile(f);
                e.target.value = "";
              }}
            />
            {source.hasFile && (
              <Button variant="ghost" onClick={source.stop}>
                ✕ Bỏ video
              </Button>
            )}
          </div>

          {source.error && <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">{source.error}</div>}

          <VideoStage
            videoRef={source.videoRef}
            canvasRef={canvasRef}
            hasFile={source.hasFile}
            clip={clipState}
            result={current}
            exercise={exercise}
            engineReady={engineState.status === "ready"}
            onDropFile={source.loadFile}
          />

          {clip && <PlaybackControls videoRef={source.videoRef} frameDurationMs={clip.frameDurationMs} />}
          {source.hasFile && <p className="truncate text-xs text-zinc-500">{source.fileName}</p>}

          <Card title={`Góc quay cho ${exercise.name}`}>
            <p className="text-sm text-zinc-400">{exercise.cameraTip}</p>
          </Card>
        </section>

        <aside className="space-y-4">
          <RepPanel result={summary} exercise={exercise} />
          <FaultPanel result={current} />
          <AnglesPanel result={current} />
          <HistoryPanel
            result={summary}
            activeRep={activeRep}
            onSelect={(r) => {
              const v = source.videoRef.current;
              if (!v || !clip) return;
              v.pause();
              v.currentTime = r.startMs / 1000; // frame timestamps are frame centres
            }}
          />
          <DebugPanel
            result={current}
            info={{
              backend: engineState.engine?.backend ?? "—",
              frame: clip ? `${frameIndex + 1} / ${clip.frames.length}` : "—",
              fps: clip ? clip.fps.toFixed(2) : "—",
              detected: clip ? `${Math.round((clip.frames.filter(Boolean).length / clip.frames.length) * 100)}%` : "—",
            }}
          />
        </aside>
      </main>
    </div>
  );
}

function EngineBadge({ state }: { state: ReturnType<typeof usePoseEngine> }) {
  const map = {
    loading: { dot: "bg-amber-400 animate-pulse", text: "Đang tải model…" },
    ready: { dot: "bg-lime-300", text: state.engine?.name ?? "" },
    error: { dot: "bg-red-500", text: "Lỗi tải model" },
  } as const;
  const s = map[state.status];
  return (
    <span className="flex items-center gap-2 text-xs text-zinc-400" title={state.status === "error" ? state.error : undefined}>
      <span className={`h-2 w-2 rounded-full ${s.dot}`} />
      {s.text}
      {state.status === "ready" && <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">{state.engine.backend}</span>}
    </span>
  );
}
