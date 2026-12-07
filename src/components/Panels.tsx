import type { ExerciseMeta } from "../exercises";
import type { AnalysisResult, FaultVerdict, RepRecord } from "../exercises/types";
import { Card } from "./ui";

const REASON_LABEL: Record<NonNullable<FaultVerdict["reason"]>, string> = {
  wrong_view: "góc máy không phù hợp",
  occluded: "khớp bị che",
  near_threshold: "sát ngưỡng",
  low_quality: "không đủ dữ liệu",
  mode_disabled: "tắt theo chế độ",
};

const VIEW_LABEL: Record<NonNullable<AnalysisResult["view"]>, string> = {
  front: "chính diện",
  oblique: "chéo",
  side: "bên cạnh",
};

const hasUncertain = (r: RepRecord) => r.verdicts.some((v) => v.status === "uncertain");

function verdictTitle(v: FaultVerdict): string {
  const parts = [`${v.fault.label}: ${v.status}`, `độ tin cậy lỗi ${Math.round(v.confidence * 100)}%`];
  if (v.measured !== undefined) parts.push(`đo ${Math.round(v.measured * 1000) / 1000}`);
  if (v.threshold !== undefined) parts.push(`ngưỡng ${v.threshold}`);
  if (v.reason) parts.push(REASON_LABEL[v.reason]);
  return parts.join(" · ");
}

export function RepPanel({ result, exercise }: { result: AnalysisResult | null; exercise: ExerciseMeta }) {
  const counted = result?.history.filter((r) => r.counted && r.faults.length === 0) ?? [];
  const clean = counted.filter((r) => !hasUncertain(r)).length;
  const unsure = counted.length - clean;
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
          <dt className="text-zinc-500">Chưa chắc</dt>
          <dd className="font-mono text-zinc-100 tabular-nums">{unsure}</dd>
          <dt className="text-zinc-500">Rep lỗi</dt>
          <dd className="font-mono text-zinc-100 tabular-nums">{(result?.reps ?? 0) - counted.length}</dd>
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
    <Card title="Góc khớp" right={result?.view && <span className="text-[11px] text-zinc-500">Góc quay: {VIEW_LABEL[result.view]}</span>}>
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
    <Card title="Lỗi tại khung đang xem">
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

export function HistoryPanel({
  result,
  activeRep,
  onSelect,
}: {
  result: AnalysisResult | null;
  /** Index of the rep under the playhead, highlighted in the list. */
  activeRep?: number;
  onSelect?: (rep: RepRecord) => void;
}) {
  const history = result?.history ?? [];
  return (
    <Card title="Lịch sử rep">
      {history.length === 0 ? (
        <p className="text-sm text-zinc-500">Chưa có rep nào.</p>
      ) : (
        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {history.map((r) => {
            const fails = r.verdicts.filter((v) => v.status === "fail");
            const unsure = r.verdicts.filter((v) => v.status === "uncertain");
            const skipped = r.verdicts.filter((v) => v.status === "not_applicable");
            return (
              <li
                key={r.index}
                onClick={() => onSelect?.(r)}
                title={onSelect ? "Bấm để tua tới rep này" : undefined}
                className={`flex items-start gap-3 rounded-lg px-3 py-2 text-xs ${onSelect ? "cursor-pointer hover:bg-zinc-800" : ""} ${
                  r.index === activeRep ? "bg-zinc-800 ring-1 ring-lime-300/50" : "bg-zinc-800/50"
                }`}
              >
                <span className="w-6 shrink-0 font-mono text-zinc-500 tabular-nums">#{r.index}</span>
                <div className="flex-1">
                  <div className="flex flex-wrap gap-1">
                    {!r.counted && <span className="rounded bg-zinc-700 px-1.5 py-0.5 text-zinc-300">Partial</span>}
                    {fails.length === 0 && unsure.length === 0 && r.counted && (
                      <span className="rounded bg-lime-300/15 px-1.5 py-0.5 text-lime-300">✓ Chuẩn</span>
                    )}
                    {fails.map((v) => (
                      <span
                        key={v.fault.id}
                        title={verdictTitle(v)}
                        className={`rounded px-1.5 py-0.5 ${v.fault.severity === "error" ? "bg-red-500/15 text-red-300" : "bg-amber-400/15 text-amber-300"}`}
                      >
                        {v.fault.label}
                      </span>
                    ))}
                    {unsure.map((v) => (
                      <span key={v.fault.id} title={verdictTitle(v)} className="rounded border border-dashed border-zinc-600 px-1.5 py-0.5 text-zinc-400">
                        ? {v.fault.label}
                      </span>
                    ))}
                  </div>
                  {skipped.length > 0 && (
                    <div className="mt-1 text-[10px] text-zinc-500">
                      Không chấm: {skipped.map((v) => `${v.fault.label} (${v.reason ? REASON_LABEL[v.reason] : "—"})`).join(", ")}
                    </div>
                  )}
                  <div className="mt-1 font-mono text-[10px] text-zinc-500">
                    {(r.durationMs / 1000).toFixed(1)}s ·{" "}
                    {Object.entries(r.metrics)
                      .filter(([, v]) => Number.isFinite(v))
                      .map(([k, v]) => `${k} ${v}`)
                      .join(" · ")}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function DebugPanel({ result, info }: { result: AnalysisResult | null; info: Record<string, string | number> }) {
  return (
    <details className="group rounded-xl border border-zinc-800 bg-zinc-900/60">
      <summary className="cursor-pointer list-none px-4 py-2.5 text-[11px] font-semibold tracking-[0.14em] text-zinc-400 uppercase">
        <span className="mr-1 inline-block transition-transform group-open:rotate-90">▸</span> Debug
      </summary>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t border-zinc-800 px-4 py-3 font-mono text-[11px]">
        {Object.entries(info).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-zinc-500">{k}</dt>
            <dd className="text-right text-zinc-200 tabular-nums">{String(v)}</dd>
          </div>
        ))}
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
