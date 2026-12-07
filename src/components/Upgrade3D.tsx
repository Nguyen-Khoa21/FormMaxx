import type { ReactNode } from "react";
import type { VerdictStatus } from "../exercises/types";
import type { Server3DState } from "../hooks/useServer3D";
import type { RepChange, UpgradeDiff } from "../pose/server3d";
import { Button } from "./ui";

const STATUS_LABEL: Record<VerdictStatus, string> = {
  pass: "đạt",
  fail: "lỗi",
  uncertain: "chưa chắc",
  not_applicable: "không chấm",
};

const STATUS_COLOR: Record<VerdictStatus, string> = {
  pass: "text-lime-300",
  fail: "text-red-300",
  uncertain: "text-zinc-300",
  not_applicable: "text-zinc-500",
};

function duration(s: number) {
  return s < 60 ? `${Math.max(1, Math.round(s))} giây` : `${Math.round(s / 60)} phút`;
}

function ChangeLine({ c }: { c: RepChange }) {
  switch (c.kind) {
    case "verdict":
      return (
        <>
          {c.fault}: <span className={STATUS_COLOR[c.from]}>{STATUS_LABEL[c.from]}</span> →{" "}
          <span className={`font-semibold ${STATUS_COLOR[c.to]}`}>{STATUS_LABEL[c.to]}</span>
        </>
      );
    case "counted":
      return <>{c.to ? "Partial → được tính rep" : "Được tính → partial (chưa đủ biên độ)"}</>;
    case "added":
      return <>Rep mới ({c.counted ? "được tính" : "partial"}) — MediaPipe không thấy</>;
    case "removed":
      return <>MediaPipe đếm rep này ({c.counted ? "được tính" : "partial"}), 3D thì không</>;
  }
}

const Shell = ({ tone, children }: { tone: "zinc" | "sky" | "lime" | "red"; children: ReactNode }) => {
  const tones = {
    zinc: "border-zinc-800 bg-zinc-900/60 text-zinc-400",
    sky: "border-sky-500/30 bg-sky-500/10 text-sky-200",
    lime: "border-lime-300/30 bg-lime-300/10 text-lime-100",
    red: "border-red-500/40 bg-red-500/10 text-red-300",
  };
  return <div className={`rounded-lg border px-4 py-2 text-sm ${tones[tone]}`}>{children}</div>;
};

/** Status of the background 3D analysis, and once it is in, what it changed. */
export function Upgrade3D({
  state,
  retry,
  diff,
  showing3D,
  onShowBrowser,
  waitingForBrowser = false,
}: {
  state: Server3DState;
  retry: () => void;
  diff: UpgradeDiff | null;
  showing3D: boolean;
  onShowBrowser: () => void;
  /** 3D poses are in, but the browser run they are compared with is still going. */
  waitingForBrowser?: boolean;
}) {
  switch (state.phase) {
    case "off":
      return null;
    case "unavailable":
      return (
        <Shell tone="zinc">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Đang dùng MediaPipe. Máy chủ 3D chưa chạy — bật{" "}
              <code className="rounded bg-zinc-800 px-1 font-mono text-xs text-zinc-300">server/.venv/bin/python server/pose3d/api.py</code> để tự
              nâng cấp lên SAM 3D Body.
            </span>
            <Button variant="ghost" onClick={retry}>
              ↻ Thử lại
            </Button>
          </div>
        </Shell>
      );
    case "error":
      return (
        <Shell tone="red">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Nâng cấp 3D thất bại: {state.error}. Vẫn đang dùng kết quả MediaPipe.</span>
            <Button variant="ghost" onClick={retry}>
              ↻ Thử lại
            </Button>
          </div>
        </Shell>
      );
    case "uploading":
    case "queued":
    case "loading":
    case "running": {
      const job = state.phase === "uploading" ? null : state.job;
      const { done = 0, total = 0 } = job?.progress ?? {};
      const pct = total ? (done / total) * 100 : 0;
      const text =
        state.phase === "uploading"
          ? "Đang gửi video lên máy chủ 3D…"
          : state.phase === "queued"
            ? `Đang chờ đến lượt${job?.queuePosition ? ` (còn ${job.queuePosition} clip trước)` : ""}…`
            : state.phase === "loading"
              ? "Đang nạp model SAM 3D Body (lần đầu mất khoảng 15–60 giây)…"
              : `Đang phân tích 3D: khung ${done}/${total}${job?.etaS != null ? ` · còn khoảng ${duration(job.etaS)}` : ""}`;
      return (
        <Shell tone="sky">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400" />
            <span>{text}</span>
            <span className="ml-auto text-xs text-sky-300/70">Kết quả bên dưới là MediaPipe — sẽ tự chuyển khi xong</span>
          </div>
          {state.phase === "running" && (
            <div className="mt-2 h-1 overflow-hidden rounded bg-sky-950">
              <div className="h-full bg-sky-400 transition-[width] duration-700" style={{ width: `${pct}%` }} />
            </div>
          )}
        </Shell>
      );
    }
    case "done": {
      if (waitingForBrowser)
        return (
          <Shell tone="sky">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400" />
              <span>Phân tích 3D đã xong — chờ MediaPipe xong để so sánh rồi tự chuyển…</span>
            </div>
          </Shell>
        );
      const changes = diff?.changes ?? [];
      const countChanged = diff && (diff.reps.before !== diff.reps.after || diff.partialReps.before !== diff.partialReps.after);
      return (
        <Shell tone="lime">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold">✓ Đã nâng cấp lên phân tích 3D ({state.engine})</span>
            {diff && (
              <span className="text-lime-200/80">
                {changes.length === 0 ? "— kết quả giống MediaPipe." : `— ${changes.length} điểm khác so với MediaPipe:`}
              </span>
            )}
            {showing3D && (
              <button type="button" onClick={onShowBrowser} className="ml-auto text-xs text-lime-200/70 underline hover:text-lime-100">
                Xem lại kết quả MediaPipe
              </button>
            )}
          </div>
          {diff && (changes.length > 0 || countChanged) && (
            <ul className="mt-1.5 space-y-0.5 text-xs text-zinc-300">
              {countChanged && (
                <li>
                  Số rep: {diff.reps.before} → <b>{diff.reps.after}</b>
                  {(diff.partialReps.before > 0 || diff.partialReps.after > 0) && ` · partial: ${diff.partialReps.before} → ${diff.partialReps.after}`}
                </li>
              )}
              {changes.map((c, i) => (
                <li key={i}>
                  <span className="font-mono text-zinc-500">Rep {c.rep}</span> · <ChangeLine c={c} />
                </li>
              ))}
            </ul>
          )}
        </Shell>
      );
    }
  }
}
