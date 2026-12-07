import { useEffect, useMemo, useRef, useState } from "react";
import { drawPose } from "./components/drawPose";
import { PlaybackControls } from "./components/PlaybackControls";
import { Upgrade3D } from "./components/Upgrade3D";
import { AnglesPanel, DebugPanel, FaultPanel, HistoryPanel, RepPanel } from "./components/Panels";
import { Button, Card, Segmented } from "./components/ui";
import { VideoStage } from "./components/VideoStage";
import { DEFAULT_OPTIONS, EXERCISES, type BarPosition, type ExerciseId, type PullupMode } from "./exercises";
import { analyzeClip } from "./exercises/analyzeClip";
import type { AnalysisResult } from "./exercises/types";
import { useClipAnalysis, usePlayhead, type ClipState } from "./hooks/useClipAnalysis";
import { usePoseEngine } from "./hooks/usePoseEngine";
import { useServer3D } from "./hooks/useServer3D";
import { useVideoSource } from "./hooks/useVideoSource";
import type { PoseClip } from "./pose/extractSequence";
import { mismatchWarnings, parsePoseFile, type ImportedClip } from "./pose/importClip";
import { diffRuns } from "./pose/server3d";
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
  const poseFileInput = useRef<HTMLInputElement>(null);

  // Poses computed outside the browser (server/pose3d, e.g. SAM 3D Body) for the loaded video.
  const [imported, setImported] = useState<ImportedClip | null>(null);
  const [useImported, setUseImported] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  /** Last finished MediaPipe run of this file, kept to show what the 3D poses changed. */
  const [browserClip, setBrowserClip] = useState<PoseClip | null>(null);
  useEffect(() => {
    setImported(null);
    setUseImported(false);
    setImportError(null);
    setBrowserClip(null);
  }, [source.fileId]);
  const showingImported = useImported && imported !== null;

  // 1) Pose for every frame — once per file and model variant (paused while reviewing imported poses).
  const browserState = useClipAnalysis(source.videoRef, engineState.engine, source.fileId, source.hasFile, !showingImported);
  useEffect(() => {
    if (browserState.status === "done") setBrowserClip(browserState.clip);
  }, [browserState]);

  // 1b) Meanwhile the local 3D service (server/pose3d/api.py) analyzes the same clip; its poses take over when ready.
  const server3d = useServer3D(source.file, source.fileId);
  useEffect(() => {
    if (server3d.state.phase !== "done") return;
    setImported(server3d.state.clip);
    setUseImported(true);
    setImportError(null);
  }, [server3d.state]);
  const clipState: ClipState = showingImported ? { status: "done", clip: imported } : browserState;
  const clip = clipState.status === "done" ? clipState.clip : null;
  const v = source.videoRef.current;
  const importWarnings =
    imported && v ? mismatchWarnings(imported, { durationS: v.duration, width: v.videoWidth, height: v.videoHeight, name: source.fileName }) : [];

  // 2) Exercise analysis over the stored frames — cheap, re-runs when exercise/options change.
  const analysis = useMemo(
    () => (clip ? analyzeClip(exercise.create({ barPosition, pullupMode }), clip.frames) : null),
    [clip, exercise, barPosition, pullupMode],
  );

  // What switching from MediaPipe to the imported 3D poses changed, rep by rep.
  const upgradeDiff = useMemo(() => {
    if (!imported || !browserClip) return null;
    const run = (c: PoseClip) => analyzeClip(exercise.create({ barPosition, pullupMode }), c.frames).history;
    return diffRuns(run(browserClip), run(imported));
  }, [imported, browserClip, exercise, barPosition, pullupMode]);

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
            {source.hasFile && (
              <Button variant="ghost" onClick={() => poseFileInput.current?.click()} title="File .app.json tạo bằng server/pose3d/export_app.py">
                ⇪ Nạp kết quả 3D
              </Button>
            )}
            <input
              ref={poseFileInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                try {
                  setImported(parsePoseFile(await f.text()));
                  setUseImported(true);
                  setImportError(null);
                } catch (err) {
                  setImportError(err instanceof Error ? err.message : String(err));
                }
              }}
            />
            {imported && (
              <Segmented
                size="sm"
                value={useImported ? "imported" : "browser"}
                onChange={(val) => setUseImported(val === "imported")}
                options={[
                  { value: "browser", label: "MediaPipe (trình duyệt)" },
                  { value: "imported", label: imported.engine },
                ]}
              />
            )}
          </div>

          <Upgrade3D
            state={server3d.state}
            retry={server3d.retry}
            diff={upgradeDiff}
            showing3D={showingImported}
            onShowBrowser={() => setUseImported(false)}
          />

          {source.error && <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">{source.error}</div>}
          {importError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">Không nạp được kết quả 3D: {importError}</div>
          )}
          {importWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">
              Kết quả 3D có thể không thuộc video này: {importWarnings.join("; ")}.
            </div>
          )}

          <VideoStage
            videoRef={source.videoRef}
            canvasRef={canvasRef}
            hasFile={source.hasFile}
            clip={clipState}
            result={current}
            exercise={exercise}
            engineReady={showingImported || engineState.status === "ready"}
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
              backend: showingImported ? imported.engine : (engineState.engine?.backend ?? "—"),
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
