import { EXERCISES } from "../exercises";
import type { SessionMeta } from "../storage/history";
import { Card } from "./ui";

const when = (t: number) => {
  const d = new Date(t);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? `Hôm nay ${d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}`
    : d.toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** Past analyses kept in this browser. */
export function SessionHistory({
  sessions,
  currentId,
  error,
  onOpen,
  onDelete,
  onDismissError,
}: {
  sessions: SessionMeta[];
  currentId: string | null;
  error: string | null;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onDismissError: () => void;
}) {
  const total = sessions.reduce((sum, s) => sum + s.bytes, 0);
  return (
    <Card
      title="Lịch sử phân tích"
      right={sessions.length > 0 && <span className="text-[11px] text-zinc-500">{sessions.length} clip · {mb(total)} trong trình duyệt</span>}
    >
      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <span className="flex-1">{error}</span>
          <button type="button" onClick={onDismissError} className="text-amber-200/70 hover:text-amber-100">
            ✕
          </button>
        </div>
      )}
      {sessions.length === 0 ? (
        <p className="text-sm text-zinc-500">Chưa có. Mỗi video phân tích sẽ được lưu ở đây (ngay trong trình duyệt này) để mở lại sau, kể cả khi tải lại trang.</p>
      ) : (
        <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
          {sessions.map((s) => {
            const current = s.id === currentId;
            const sum = s.summary;
            return (
              <li
                key={s.id}
                className={`group flex items-center gap-3 rounded-lg px-2 py-1.5 ${current ? "bg-zinc-800 ring-1 ring-lime-300/50" : "bg-zinc-800/50 hover:bg-zinc-800"}`}
              >
                <button type="button" onClick={() => onOpen(s.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left" title="Mở lại phân tích này">
                  {s.thumbnail ? (
                    <img src={s.thumbnail} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-zinc-900 text-lg text-zinc-600">▶</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-zinc-200">{s.fileName}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                      <span>{when(s.updatedAt)}</span>
                      <span>· {EXERCISES[s.exerciseId]?.name ?? s.exerciseId}</span>
                      {sum ? (
                        <>
                          <span className="text-zinc-300">· {sum.reps} rep</span>
                          {sum.partialReps > 0 && <span>+{sum.partialReps} partial</span>}
                          {sum.faultReps > 0 && <span className="rounded bg-red-500/15 px-1 text-red-300">{sum.faultReps} lỗi</span>}
                          {sum.uncertainReps > 0 && <span className="rounded border border-dashed border-zinc-600 px-1 text-zinc-400">{sum.uncertainReps} chưa chắc</span>}
                          {sum.reps > 0 && sum.faultReps === 0 && sum.uncertainReps === 0 && <span className="rounded bg-lime-300/15 px-1 text-lime-300">✓ chuẩn</span>}
                        </>
                      ) : (
                        <span>· chưa phân tích xong</span>
                      )}
                      {s.has3D && <span className="rounded bg-sky-500/15 px-1 text-sky-300">3D</span>}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Xoá "${s.fileName}" khỏi lịch sử? Video và kết quả lưu trong trình duyệt sẽ bị xoá.`)) onDelete(s.id);
                  }}
                  className="shrink-0 rounded px-1.5 py-1 text-xs text-zinc-600 opacity-0 group-hover:opacity-100 hover:bg-zinc-700 hover:text-zinc-200 focus:opacity-100"
                  title="Xoá khỏi lịch sử"
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
