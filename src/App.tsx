import { useMemo, useRef, useState } from "react";
import { PlaybackControls } from "./components/PlaybackControls";
import { AnglesPanel, DebugPanel, FaultPanel, HistoryPanel, RepPanel } from "./components/Panels";
import { Button, Card, Segmented, Toggle } from "./components/ui";
import { VideoStage } from "./components/VideoStage";
import { EXERCISES, type ExerciseId } from "./exercises";
import { usePoseEngine } from "./hooks/usePoseEngine";
import { usePoseLoop } from "./hooks/usePoseLoop";
import { useVideoSource } from "./hooks/useVideoSource";
import type { ModelVariant } from "./pose/types";

export default function App() {
  const [exerciseId, setExerciseId] = useState<ExerciseId>("squat");
  const [variant, setVariant] = useState<ModelVariant>("heavy");
  const [resetKey, setResetKey] = useState(0);
  const [mirrorWebcam, setMirrorWebcam] = useState(true);
  const [smoothing, setSmoothing] = useState(true);

  const exercise = EXERCISES[exerciseId];
  // A fresh analyzer per exercise / reset — keeps the analyzers stateless from React's view.
  const analyzer = useMemo(() => exercise.create(), [exercise, resetKey]);

  const engineState = usePoseEngine(variant);
  const source = useVideoSource();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mirrored = source.kind === "webcam" && mirrorWebcam;

  const { result, fps } = usePoseLoop({
    videoRef: source.videoRef,
    canvasRef,
    engine: engineState.engine,
    analyzer,
    mirrored,
    smoothing,
    active: source.kind !== "none",
  });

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
            <div className="h-6 w-px bg-zinc-800" />
            <Button variant={source.kind === "webcam" ? "primary" : "default"} onClick={() => source.startWebcam(source.deviceId)}>
              ● Webcam
            </Button>
            <Button variant={source.kind === "file" ? "primary" : "default"} onClick={() => fileInput.current?.click()}>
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
            {source.kind !== "none" && (
              <Button variant="ghost" onClick={source.stop}>
                ■ Dừng
              </Button>
            )}
            <div className="ml-auto flex items-center gap-4">
              <Toggle label="Làm mượt" checked={smoothing} onChange={setSmoothing} />
              {source.kind === "webcam" && <Toggle label="Lật gương" checked={mirrorWebcam} onChange={setMirrorWebcam} />}
              <Button variant="ghost" onClick={() => setResetKey((k) => k + 1)}>
                ↺ Reset đếm
              </Button>
            </div>
          </div>

          {source.kind === "webcam" && source.devices.length > 1 && (
            <select
              value={source.deviceId}
              onChange={(e) => source.startWebcam(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200"
            >
              {source.devices.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${i + 1}`}
                </option>
              ))}
            </select>
          )}

          {source.error && <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">{source.error}</div>}

          <VideoStage
            videoRef={source.videoRef}
            canvasRef={canvasRef}
            kind={source.kind}
            mirrored={mirrored}
            result={result}
            exercise={exercise}
            engineReady={engineState.status === "ready"}
            onDropFile={source.loadFile}
          />

          {source.kind === "file" && (
            <>
              <PlaybackControls videoRef={source.videoRef} />
              <p className="truncate text-xs text-zinc-500">{source.fileName}</p>
            </>
          )}

          <Card title={`Góc quay cho ${exercise.name}`}>
            <p className="text-sm text-zinc-400">{exercise.cameraTip}</p>
          </Card>
        </section>

        <aside className="space-y-4">
          <RepPanel result={result} exercise={exercise} />
          <FaultPanel result={result} />
          <AnglesPanel result={result} />
          <HistoryPanel result={result} />
          <DebugPanel result={result} fps={fps} backend={engineState.engine?.backend ?? "—"} />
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
