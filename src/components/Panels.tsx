import type { ExerciseMeta } from "../exercises";
import type { AnalysisResult } from "../exercises/types";
import { Card } from "./ui";

export function RepPanel({ result, exercise }: { result: AnalysisResult | null; exercise: ExerciseMeta }) {
  const clean = result?.history.filter((r) => r.counted && r.faults.length === 0).length ?? 0;
  return (
    <Card>
      <div className="flex items-end justify-between">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.14em] text-zinc-400 uppercase">Reps</div>
          <div className="font-mono text-7xl leading-none font-bold text-lime-300 tabular-nums">{result?.reps ?? 0}</div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-right text-xs">
          <dt className="text-zinc-500">Chuẩn form</dt>
          <dd className="font-mono text-zinc-100 tabular-nums">{clean}</dd>
          <dt className="text-zinc-500">Rep lỗi</dt>
          <dd className="font-mono text-zinc-100 tabular-nums">{(result?.reps ?? 0) - clean}</dd>
          <dt className="text-zinc-500">Partial</dt>
          <dd className="font-mono text-zinc-100 tabular-nums">{result?.partialReps ?? 0}</dd>
        </dl>
      </div>
      <ol className="mt-4 grid grid-cols-5 gap-1">
        {exercise.phases.map((p) => {
          const active = result?.phase === p.id;
          return (
            <li
              key={p.id}
              className={`rounded-md px-1 py-1.5 text-center text-[11px] font-medium transition-colors ${
                active ? "bg-lime-300 text-zinc-950" : "bg-zinc-800/70 text-zinc-500"
              }`}
            >
              {p.label}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

export function AnglesPanel({ result }: { result: AnalysisResult | null }) {
  const angles = result?.angles ?? [];
  return (
    <Card title="Góc khớp" right={result?.view && <span className="text-[11px] text-zinc-500">View: {result.view === "front" ? "chính diện" : "nghiêng"}</span>}>
      {angles.length === 0 ? (
        <p className="text-sm text-zinc-500">Chưa có dữ liệu.</p>
      ) : (
        <ul className="space-y-2.5">
          {angles.map((a) => (
            <li key={a.key}>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-zinc-400">{a.label}</span>
                <span className="font-mono text-zinc-100 tabular-nums">{Number.isFinite(a.value) ? `${Math.round(a.value)}°` : "—"}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <div className="h-full rounded-full bg-lime-300/80" style={{ width: `${Math.min(100, Math.max(0, (a.value / 180) * 100))}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function FaultPanel({ result }: { result: AnalysisResult | null }) {
  const faults = result?.liveFaults ?? [];
  return (
    <Card title="Lỗi form (realtime)">
      {faults.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-zinc-500">
          <span className="h-2 w-2 rounded-full bg-lime-300" /> Không phát hiện lỗi
        </p>
      ) : (
        <ul className="space-y-2">
          {faults.map((f) => (
            <li
              key={f.id}
              className={`rounded-lg border px-3 py-2 ${f.severity === "error" ? "border-red-500/40 bg-red-500/10" : "border-amber-400/40 bg-amber-400/10"}`}
            >
              <div className={`text-sm font-semibold ${f.severity === "error" ? "text-red-300" : "text-amber-300"}`}>{f.label}</div>
              <div className="text-xs text-zinc-300">{f.cue}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function HistoryPanel({ result }: { result: AnalysisResult | null }) {
  const history = result?.history ?? [];
  return (
    <Card title="Lịch sử rep">
      {history.length === 0 ? (
        <p className="text-sm text-zinc-500">Chưa có rep nào.</p>
      ) : (
        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {history.map((r) => (
            <li key={r.index} className="flex items-start gap-3 rounded-lg bg-zinc-800/50 px-3 py-2 text-xs">
              <span className="w-6 shrink-0 font-mono text-zinc-500 tabular-nums">#{r.index}</span>
              <div className="flex-1">
                <div className="flex flex-wrap gap-1">
                  {!r.counted && <span className="rounded bg-zinc-700 px-1.5 py-0.5 text-zinc-300">Partial</span>}
                  {r.faults.length === 0 && r.counted && <span className="rounded bg-lime-300/15 px-1.5 py-0.5 text-lime-300">✓ Chuẩn</span>}
                  {r.faults.map((f) => (
                    <span
                      key={f.id}
                      className={`rounded px-1.5 py-0.5 ${f.severity === "error" ? "bg-red-500/15 text-red-300" : "bg-amber-400/15 text-amber-300"}`}
                    >
                      {f.label}
                    </span>
                  ))}
                </div>
                <div className="mt-1 font-mono text-[10px] text-zinc-500">
                  {(r.durationMs / 1000).toFixed(1)}s ·{" "}
                  {Object.entries(r.metrics)
                    .filter(([, v]) => Number.isFinite(v))
                    .map(([k, v]) => `${k} ${v}`)
                    .join(" · ")}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function DebugPanel({ result, fps, backend }: { result: AnalysisResult | null; fps: number; backend: string }) {
  return (
    <details className="group rounded-xl border border-zinc-800 bg-zinc-900/60">
      <summary className="cursor-pointer list-none px-4 py-2.5 text-[11px] font-semibold tracking-[0.14em] text-zinc-400 uppercase">
        <span className="mr-1 inline-block transition-transform group-open:rotate-90">▸</span> Debug
      </summary>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t border-zinc-800 px-4 py-3 font-mono text-[11px]">
        <dt className="text-zinc-500">fps</dt>
        <dd className="text-right text-zinc-200 tabular-nums">{fps.toFixed(1)}</dd>
        <dt className="text-zinc-500">backend</dt>
        <dd className="text-right text-zinc-200">{backend}</dd>
        <dt className="text-zinc-500">tracking</dt>
        <dd className="text-right text-zinc-200">{String(result?.tracking ?? "—")}</dd>
        {Object.entries(result?.debug ?? {}).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-zinc-500">{k}</dt>
            <dd className="text-right text-zinc-200 tabular-nums">{String(v)}</dd>
          </div>
        ))}
      </dl>
      <p className="px-4 pb-3 text-[11px] text-zinc-500">
        Ngưỡng nằm ở <code className="text-zinc-300">src/exercises/config.ts</code>
      </p>
    </details>
  );
}
