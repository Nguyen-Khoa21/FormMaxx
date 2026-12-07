import type { FrameRange } from "../pose/selectSubject";

interface Props {
  /** When other people were in the video (frame indices). */
  ranges: FrameRange[];
  frameDurationMs: number;
  totalFrames: number;
  /** Frames where the athlete was hidden and not analyzed. */
  occludedFrames: number;
  /** Reps whose verdicts were softened to "uncertain" because they were largely hidden. */
  uncertainReps: number;
  /** Reps counted although their top (pull-up) / bottom (squat) was hidden. */
  hiddenTurnReps: number;
  onSeek: (ms: number) => void;
}

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
/** "0:09–0:12", or just "0:09" when it all happens within that second. */
const span = (from: number, to: number) => (clock(from) === clock(to) ? clock(from) : `${clock(from)}–${clock(to)}`);

/** Tells the user someone else was in the video and what the app did about it. */
export function PasserByNotice({ ranges, frameDurationMs, totalFrames, occludedFrames, uncertainReps, hiddenTurnReps, onSeek }: Props) {
  if (!ranges.length) return null;
  const covered = ranges.reduce((sum, r) => sum + r.end - r.start + 1, 0);
  // Someone there most of the clip is a coach or spotter rather than a passer-by.
  const title = covered >= 0.6 * totalFrames ? "Có người khác trong khung hình" : "Có người đi ngang qua video";
  const hiddenSec = (occludedFrames * frameDurationMs) / 1000;

  return (
    <div role="status" className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-semibold text-amber-300">⚠ {title}</span>
        <div className="flex flex-wrap gap-1.5">
          {ranges.map((r) => (
            <button
              key={r.start}
              type="button"
              onClick={() => onSeek(r.start * frameDurationMs)}
              className="rounded-md border border-amber-400/40 px-2 py-0.5 font-mono text-xs text-amber-200 hover:bg-amber-400/15"
              title="Xem đoạn này"
            >
              {span(r.start * frameDurationMs, (r.end + 1) * frameDurationMs)}
            </button>
          ))}
        </div>
      </div>
      <ul className="mt-2 space-y-0.5 text-zinc-300">
        <li>App vẫn bám theo người tập; người kia được vẽ nét đứt màu xám và không được chấm.</li>
        {occludedFrames > 0 && (
          <li>
            Người tập bị che {occludedFrames} khung hình (~{hiddenSec.toFixed(1)}s): các khung này được bỏ qua.
          </li>
        )}
        {uncertainReps > 0 && <li>{uncertainReps} rep bị che nhiều nên được đánh "Chưa chắc" thay vì báo lỗi.</li>}
        {hiddenTurnReps > 0 && (
          <li>
            {hiddenTurnReps} rep bị che đúng lúc lên đỉnh / xuống đáy: vẫn được tính, nhưng độ cao / độ sâu đánh "Chưa chắc".
          </li>
        )}
        <li className="text-zinc-400">Chọn nhầm người? Click vào người tập trên video.</li>
      </ul>
    </div>
  );
}
