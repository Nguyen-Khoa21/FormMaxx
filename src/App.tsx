import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analyzeTracked, trackBrowserRun, trackClip } from "./analysis/pipeline";
import { drawPose } from "./components/drawPose";
import { PlaybackControls } from "./components/PlaybackControls";
import { Upgrade3D } from "./components/Upgrade3D";
import { AnglesPanel, DebugPanel, FaultPanel, HistoryPanel, RepPanel } from "./components/Panels";
import { PasserByNotice } from "./components/PasserByNotice";
import { SessionHistory } from "./components/SessionHistory";
import { Button, Card, Segmented } from "./components/ui";
import { VideoStage } from "./components/VideoStage";
import { DEFAULT_OPTIONS, EXERCISES, type ExerciseId, type ExerciseOptions } from "./exercises";
import { PUSHUP_VARIANT_LABELS } from "./exercises/pushup";
import type { AnalysisResult, ClipContext } from "./exercises/types";
import { useClipAnalysis, usePlayhead, type ClipState } from "./hooks/useClipAnalysis";
import { usePoseEngine } from "./hooks/usePoseEngine";
import { useServer3D } from "./hooks/useServer3D";
import { useSessionHistory } from "./hooks/useSessionHistory";
import { useVideoSource } from "./hooks/useVideoSource";
import type { PoseClip } from "./pose/extractSequence";
import { mismatchWarnings, parsePoseFile, type ImportedClip } from "./pose/importClip";
import { otherPeopleRanges, type SubjectPick, type TrackedClip } from "./pose/selectSubject";
import { diffRuns } from "./pose/server3d";
import { buildFixture, serializeFixture } from "./eval/fixture";
import {
  clipBytes,
  findSameFile,
  lastSessionId,
  newSessionId,
  setLastSessionId,
  summarize,
  type SessionData,
  type SessionMeta,
} from "./storage/history";

/** What an analysis reopened from history brings back, applied when its file is loaded. */
interface Restore {
  fileId: number;
  browserClip: PoseClip | null;
  imported: ImportedClip | null;
  use3D: boolean;
  pick: SubjectPick | null;
}

function thumbnailOf(video: HTMLVideoElement | null): string | null {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const w = 160;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = Math.round((w * video.videoHeight) / video.videoWidth);
  try {
    c.getContext("2d")?.drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.7);
  } catch {
    return null;
  }
}

export default function App() {
  const [exerciseId, setExerciseId] = useState<ExerciseId>("squat");
  const [options, setOptions] = useState<ExerciseOptions>(DEFAULT_OPTIONS);
  const setOption =
    <K extends keyof ExerciseOptions>(key: K) =>
    (value: ExerciseOptions[K]) =>
      setOptions((o) => ({ ...o, [key]: value }));

  const exercise = EXERCISES[exerciseId];
  const engineState = usePoseEngine();
  const source = useVideoSource();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const poseFileInput = useRef<HTMLInputElement>(null);
  const history = useSessionHistory();
  /** The analysis being shown, as stored in history (null: not stored, e.g. after deleting it). */
  const session = useRef<SessionMeta | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [restore, setRestore] = useState<Restore | null>(null);
  /** The user opened something themselves: don't reopen the last analysis over it. */
  const userOpened = useRef(false);

  // Poses computed outside the browser (server/pose3d, e.g. SAM 3D Body) for the loaded video.
  const [imported, setImported] = useState<ImportedClip | null>(null);
  const [useImported, setUseImported] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  /** Last finished MediaPipe run of this file, kept to show what the 3D poses changed. */
  const [browserClip, setBrowserClip] = useState<PoseClip | null>(null);
  const [pick, setPick] = useState<SubjectPick | null>(null);
  const restored = restore && restore.fileId === source.fileId ? restore : null;
  useEffect(() => {
    // New file: start clean, or from what history kept of it.
    setImported(restored?.imported ?? null);
    setUseImported(!!restored?.imported && restored.use3D);
    setImportError(null);
    setBrowserClip(restored?.browserClip ?? null);
    setPick(restored?.pick ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.fileId]);
  const showingImported = useImported && imported !== null;

  // 1) Everyone the model sees, in every frame — once per file (paused while reviewing imported poses).
  const browserState = useClipAnalysis(source.videoRef, engineState.engine, source.fileId, source.hasFile, !showingImported, restored?.browserClip ?? null);
  useEffect(() => {
    if (browserState.status === "done") setBrowserClip(browserState.clip);
  }, [browserState]);

  // 1b) Meanwhile the local 3D service (server/pose3d/api.py) analyzes the same clip; its poses take over when ready.
  //     It takes over only once MediaPipe is through (or can't run): the two share the <video>,
  //     and the browser run decides who the athlete is and what the 3D poses changed.
  //     (Not again for an analysis reopened from history with its 3D poses.)
  const server3d = useServer3D(restored?.imported ? null : source.file, source.fileId);
  const browserSettled = browserClip !== null || browserState.status === "error" || engineState.status === "error";
  const adopted = useRef<unknown>(null);
  useEffect(() => {
    const s = server3d.state;
    if (s.phase !== "done" || adopted.current === s || !browserSettled) return;
    adopted.current = s;
    setImported(s.clip);
    setUseImported(true);
    setImportError(null);
  }, [server3d.state, browserSettled]);
  const clipState: ClipState = showingImported ? { status: "done", clip: imported } : browserState;
  const clip = clipState.status === "done" ? clipState.clip : null;
  const v = source.videoRef.current;
  const importWarnings =
    imported && v ? mismatchWarnings(imported, { durationS: v.duration, width: v.videoWidth, height: v.videoHeight, name: source.fileName }) : [];

  // 2) Who is the athlete (ignores passers-by, flags frames where they hide the athlete).
  //    The user can click on a person to override the automatic choice.
  //    Imported poses (one person per frame) are matched against the athlete the browser run tracked.
  //    `pick` is in frames of the browser run when there is one (imported clips can have another frame rate).
  const browserRun = useMemo(() => (browserClip ? trackBrowserRun(browserClip, pick) : null), [browserClip, pick]);
  const trackedOf = useCallback((c: PoseClip) => trackClip(c, pick, browserRun), [browserRun, pick]);
  const tracked = useMemo(() => (clip ? trackedOf(clip) : null), [clip, trackedOf]);

  // 3) Exercise analysis over the athlete's frames — cheap, re-runs when exercise/options change.
  const analyze = useCallback(
    (c: PoseClip, t: TrackedClip) => analyzeTracked(exerciseId, options, c, t, browserClip),
    [exerciseId, options, browserClip],
  );
  const analysis = useMemo(() => (clip && tracked ? analyze(clip, tracked) : null), [clip, tracked, analyze]);

  // When other people were in the video, joined if less than half a second apart.
  const passerBy = useMemo(
    () => (clip && tracked ? otherPeopleRanges(tracked, Math.round(500 / clip.frameDurationMs)) : []),
    [clip, tracked],
  );
  const seek = (ms: number) => {
    const v = source.videoRef.current;
    if (!v) return;
    v.pause();
    v.currentTime = ms / 1000;
  };

  // What switching from MediaPipe to the imported 3D poses changed, rep by rep.
  const upgradeDiff = useMemo(() => {
    if (!imported || !browserClip) return null;
    const history = (c: PoseClip) => (c === clip && analysis ? analysis : analyze(c, trackedOf(c))).history;
    return diffRuns(history(browserClip), history(imported));
  }, [imported, browserClip, clip, analysis, analyze, trackedOf]);

  // 5) History: every analysis is kept in the browser, so a reload or a later visit shows it again.
  const openFile = useCallback(
    (file: File, from?: { meta: SessionMeta; data: SessionData }) => {
      const fileId = source.loadFile(file);
      if (fileId === null) return;
      const now = Date.now();
      if (from) {
        const { meta, data } = from;
        setRestore({ fileId, browserClip: data.browserClip, imported: data.imported, use3D: meta.use3D, pick: meta.pick });
        setExerciseId(meta.exerciseId);
        setOptions({
          barPosition: meta.barPosition,
          pullupMode: meta.pullupMode,
          pushupVariant: meta.pushupVariant ?? DEFAULT_OPTIONS.pushupVariant,
          pushupDepth: meta.pushupDepth ?? DEFAULT_OPTIONS.pushupDepth,
        });
        session.current = { ...meta, updatedAt: now };
        void history.save(session.current);
      } else {
        setRestore(null);
        session.current = {
          id: newSessionId(),
          createdAt: now,
          updatedAt: now,
          fileName: file.name,
          fileSize: file.size,
          fileLastModified: file.lastModified,
          fileType: file.type,
          exerciseId,
          ...options,
          use3D: true,
          pick: null,
          summary: null,
          has3D: false,
          thumbnail: null,
          bytes: file.size,
        };
        // The video first: a reload before the analysis ends still finds it (and analyzes it again).
        void history.save(session.current, { id: session.current.id, video: file, browserClip: null, imported: null });
      }
      setSessionId(session.current.id);
      setLastSessionId(session.current.id);
    },
    [source, history, exerciseId, options],
  );

  /** A file picked or dropped: one analyzed before opens with its saved result. */
  const openUpload = useCallback(
    async (file: File) => {
      userOpened.current = true;
      const same = findSameFile(history.sessions, file);
      const saved = same ? await history.load(same.id).catch(() => null) : null;
      openFile(file, saved ? { meta: saved.meta, data: { ...saved.data, video: file } } : undefined);
    },
    [history, openFile],
  );

  const openSession = useCallback(
    async (id: string) => {
      userOpened.current = true;
      const saved = await history.load(id).catch(() => null);
      if (!saved) {
        void history.remove(id); // its video was never stored (e.g. out of space)
        return;
      }
      const { meta, data } = saved;
      openFile(new File([data.video], meta.fileName, { type: meta.fileType || "video/mp4", lastModified: meta.fileLastModified }), saved);
    },
    [history, openFile],
  );

  // Reopen the last analysis after a reload (unless the user already picked something).
  const startupDone = useRef(false);
  useEffect(() => {
    if (startupDone.current) return;
    startupDone.current = true;
    const id = lastSessionId();
    if (!id) return;
    void history.load(id).then((saved) => {
      if (!saved || userOpened.current) return;
      const { meta, data } = saved;
      openFile(new File([data.video], meta.fileName, { type: meta.fileType || "video/mp4", lastModified: meta.fileLastModified }), saved);
    }, () => {});
  }, [history, openFile]);

  // Save the poses as they come in (not the ones just restored from history).
  useEffect(() => {
    const s = session.current;
    if (!s || !browserClip || browserClip === restored?.browserClip) return;
    s.thumbnail = thumbnailOf(source.videoRef.current) ?? s.thumbnail;
    s.bytes = s.fileSize + clipBytes(browserClip) + clipBytes(imported);
    void history.save({ ...s, updatedAt: Date.now() }, { id: s.id, browserClip });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserClip]);
  useEffect(() => {
    const s = session.current;
    if (!s || !imported || imported === restored?.imported) return;
    s.has3D = true;
    s.bytes = s.fileSize + clipBytes(browserClip) + clipBytes(imported);
    void history.save({ ...s, updatedAt: Date.now() }, { id: s.id, imported });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imported]);
  // Settings and the result summary: small, saved shortly after they settle.
  useEffect(() => {
    const s = session.current;
    if (!s || s.id !== sessionId) return;
    const t = setTimeout(() => {
      Object.assign(s, {
        exerciseId,
        ...options,
        use3D: useImported,
        pick,
        summary: analysis ? summarize(analysis, showingImported ? imported.engine : "MediaPipe") : s.summary,
      });
      void history.save({ ...s });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, exerciseId, options, useImported, pick, analysis]);

  /** A file for the evaluation set (eval/README.md): these poses and settings, with the reps found here to label. */
  const exportForLabeling = () => {
    const v = source.videoRef.current;
    if (!analysis || !clip) return;
    const name = source.fileName ?? "video";
    const fx = buildFixture({
      video: {
        name,
        durationMs: Math.round(v && Number.isFinite(v.duration) ? v.duration * 1000 : clip.durationMs),
        width: v?.videoWidth || clip.width,
        height: v?.videoHeight || clip.height,
      },
      exercise: exerciseId,
      options,
      pick,
      browser: browserClip,
      imported,
      reps: analysis.history,
    });
    const url = URL.createObjectURL(new Blob([serializeFixture(fx)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name.replace(/\.[^.]+$/, "")}.${exerciseId}.eval.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const closeVideo = () => {
    source.stop();
    session.current = null;
    setSessionId(null);
    setRestore(null);
    setLastSessionId(null);
  };

  // 4) Review: show the frame under the playhead.
  const frameIndex = usePlayhead(source.videoRef, clip);
  const occluded = tracked?.occluded[frameIndex] ?? false;
  const current: AnalysisResult | null = analysis?.perFrame[frameIndex] ?? null;
  const summary: AnalysisResult | null =
    analysis && current ? { ...current, reps: analysis.reps, partialReps: analysis.partialReps, history: analysis.history } : null;
  const activeRep = useMemo(() => {
    if (!analysis || !clip) return undefined;
    const t = frameIndex * clip.frameDurationMs;
    return analysis.history.find((r) => t >= r.startMs && t <= r.startMs + r.durationMs)?.index;
  }, [analysis, clip, frameIndex]);

  // Poses can be ready before the video is (reopened from history): draw again once its size is known.
  const [videoSize, setVideoSize] = useState("");
  useEffect(() => {
    const v = source.videoRef.current;
    if (!v) return;
    const onSize = () => setVideoSize(`${v.videoWidth}x${v.videoHeight}`);
    v.addEventListener("loadedmetadata", onSize);
    v.addEventListener("resize", onSize);
    return () => {
      v.removeEventListener("loadedmetadata", onSize);
      v.removeEventListener("resize", onSize);
    };
  }, [source.videoRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = source.videoRef.current;
    if (!canvas || !video) return;
    if (!tracked || !current) {
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    drawPose(canvas, video, tracked.subject[frameIndex], current, tracked.others[frameIndex], analysis?.context.bar ?? null);
  }, [tracked, current, frameIndex, source.videoRef, videoSize, analysis]);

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
            {exerciseId === "squat" && (
              <Segmented
                size="sm"
                value={options.barPosition}
                onChange={setOption("barPosition")}
                options={[
                  { value: "none", label: "Không tạ" },
                  { value: "high", label: "High-bar" },
                  { value: "low", label: "Low-bar" },
                ]}
              />
            )}
            {exerciseId === "pullup" && (
              <Segmented
                size="sm"
                value={options.pullupMode}
                onChange={setOption("pullupMode")}
                options={[
                  { value: "strict", label: "Strict" },
                  { value: "kipping", label: "Kipping" },
                ]}
              />
            )}
            {exerciseId === "pushup" && (
              <>
                <Segmented
                  size="sm"
                  value={options.pushupVariant}
                  onChange={setOption("pushupVariant")}
                  options={(["standard", "knee", "incline"] as const).map((v) => ({ value: v, label: PUSHUP_VARIANT_LABELS[v] }))}
                />
                <Segmented
                  size="sm"
                  value={options.pushupDepth}
                  onChange={setOption("pushupDepth")}
                  options={[
                    { value: "elbow90", label: "Khuỷu 90°" },
                    { value: "chest", label: "Ngực sát sàn" },
                  ]}
                />
              </>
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
                if (f) void openUpload(f);
                e.target.value = "";
              }}
            />
            {source.hasFile && (
              <Button variant="ghost" onClick={closeVideo}>
                ✕ Bỏ video
              </Button>
            )}
            {source.hasFile && (
              <Button variant="ghost" onClick={() => poseFileInput.current?.click()} title="File .app.json tạo bằng server/pose3d/export_app.py">
                ⇪ Nạp kết quả 3D
              </Button>
            )}
            {analysis && (
              <Button variant="ghost" onClick={exportForLabeling} title="Tư thế + cài đặt của video này, để gắn nhãn cho bộ đánh giá (eval/README.md)">
                ⇩ Xuất để gắn nhãn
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
            waitingForBrowser={server3d.state.phase === "done" && !browserSettled}
            showing3D={showingImported}
            onShowBrowser={() => setUseImported(false)}
          />

          {source.error && <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">{source.error}</div>}
          {importError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">Không nạp được kết quả 3D: {importError}</div>
          )}
          {analysis?.context.variantWarning && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">{analysis.context.variantWarning}</div>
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
            onDropFile={(f) => void openUpload(f)}
            people={tracked?.people ?? 0}
            occluded={occluded}
            onPickSubject={(x, y) => {
              // Picks are in the browser run's frames, which decides who the athlete is.
              const frame = clip && browserClip && clip !== browserClip
                ? Math.min(browserClip.candidates.length - 1, Math.floor(((frameIndex + 0.5) * clip.frameDurationMs) / browserClip.frameDurationMs))
                : frameIndex;
              setPick({ frame, x, y });
            }}
          />

          {clip && <PlaybackControls videoRef={source.videoRef} frameDurationMs={clip.frameDurationMs} />}
          {clip && tracked && analysis && (
            <PasserByNotice
              ranges={passerBy}
              frameDurationMs={clip.frameDurationMs}
              totalFrames={clip.candidates.length}
              occludedFrames={tracked.occluded.filter(Boolean).length}
              uncertainReps={analysis.history.filter((r) => r.metrics.occludedPct !== undefined).length}
              hiddenTurnReps={analysis.history.filter((r) => r.metrics.topHidden || r.metrics.bottomHidden).length}
              onSeek={seek}
            />
          )}
          {source.hasFile && <p className="truncate text-xs text-zinc-500">{source.fileName}</p>}

          <SessionHistory
            sessions={history.sessions}
            currentId={sessionId}
            error={history.error}
            onOpen={(id) => void openSession(id)}
            onDelete={(id) => {
              if (id === session.current?.id) {
                session.current = null;
                setSessionId(null);
                setLastSessionId(null);
              }
              void history.remove(id);
            }}
            onDismissError={history.dismissError}
          />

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
            onSelect={(r) => seek(r.startMs)} // frame timestamps are frame centres
          />
          <DebugPanel
            result={current}
            info={{
              backend: showingImported ? imported.engine : (engineState.engine?.backend ?? "—"),
              frame: clip ? `${frameIndex + 1} / ${clip.candidates.length}` : "—",
              fps: clip ? clip.fps.toFixed(2) : "—",
              detected: tracked ? pct(tracked.subject.filter(Boolean).length, tracked.subject.length) : "—",
              occluded: tracked ? pct(tracked.occluded.filter(Boolean).length, tracked.occluded.length) : "—",
              people: tracked ? String(tracked.people) : "—",
              view: analysis && Number.isFinite(analysis.context.yaw) ? `${analysis.context.view} (${Math.round(analysis.context.yaw)}°)` : "—",
              roll: analysis ? rollText(analysis.context) : "—",
              ...(exerciseId === "pullup"
                ? { bar: analysis ? barText(analysis.context) : "—", barAngle: analysis ? barAngleText(analysis.context) : "—" }
                : {}),
            }}
          />
        </aside>
      </main>
    </div>
  );
}

/** Camera roll undone for this clip, or what was measured when it was too small (or too unsure) to undo. */
function rollText(ctx: ClipContext): string {
  if (ctx.rollDeg) return `${ctx.rollDeg.toFixed(1)}° (đã chỉnh, ${ctx.rollFrames} khung)`;
  if (Number.isNaN(ctx.measuredRollDeg)) return "— (không đủ khung để đo)";
  return `0 (đo ${ctx.measuredRollDeg.toFixed(1)}°)`;
}

/** The pull-up bar: found in the picture, or guessed from the hands. */
function barText(ctx: ClipContext): string {
  if (!ctx.bar) return "đoán từ tay (không thấy rõ xà trong hình)";
  return `thấy trong hình (nghiêng ${ctx.bar.angleDeg.toFixed(1)}°, rõ ×${Number.isFinite(ctx.bar.distinctness) ? ctx.bar.distinctness.toFixed(1) : "∞"})`;
}

/** Which way the bar runs to the camera (0° = square-on), where that came from, and the arm nearer the camera. */
function barAngleText(ctx: ClipContext): string {
  const bv = ctx.barView;
  if (!bv) return "— (không đủ khung treo người)";
  const src = bv.source === "image" ? "từ độ nghiêng xà trong hình" : bv.rough ? "từ tay (độ sâu MediaPipe, ước lượng)" : "từ tay 3D";
  const near = bv.nearSide ? `, tay gần camera: ${bv.nearSide === "left" ? "trái" : "phải"}` : ", chính diện";
  return `${Math.abs(bv.yawDeg).toFixed(0)}° ${src}${near}`;
}

const pct = (part: number, total: number) => `${total ? Math.round((part / total) * 100) : 0}%`;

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
