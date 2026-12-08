import { FAULTS, parseFixture } from "./fixture";
import { faultRates, scoreFixture, suggestCuts, summarize, type ClipScore, type EngineSummary } from "./evaluate";

/** Markdown report of an evaluation run (written to eval/out/report.md). */

const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : "—");
const num = (x: number, digits = 3) => (Number.isFinite(x) ? String(Number(x.toFixed(digits))) : "—");

const LABELS: Record<string, string> = Object.fromEntries(
  Object.values(FAULTS)
    .flat()
    .map((f) => [f.id, f.label]),
);

export interface ReportInput {
  scores: ClipScore[];
  summaries: EngineSummary[];
  /** Fixture files not scored yet (labels.done is false). */
  unfinished: string[];
  /** Fixture files that could not be read, with why. */
  invalid: Array<{ name: string; error: string }>;
}

export function formatReport({ scores, summaries, unfinished, invalid }: ReportInput): string {
  const out: string[] = ["# FormMaxx — đánh giá trên clip đã gắn nhãn", ""];
  out.push(`Clip đã chấm: ${new Set(scores.map((s) => s.fixture)).size}. Chưa gắn nhãn xong (bỏ qua): ${unfinished.length}. Lỗi đọc file: ${invalid.length}.`, "");
  for (const bad of invalid) out.push(`- ⚠ ${bad.name}: ${bad.error}`);
  if (invalid.length) out.push("");
  if (!scores.length) {
    out.push("Chưa có clip nào để chấm. Xem eval/README.md để tạo và gắn nhãn.");
    return out.join("\n") + "\n";
  }

  for (const s of summaries) {
    const c = s.counts;
    out.push(`## ${s.engine} — ${s.clips} clip`, "");
    out.push("### Đếm rep", "");
    out.push("| | |", "|---|---|");
    out.push(`| Rep tính (nhãn / app) | ${c.labeledCounted} / ${c.appCounted} |`);
    out.push(`| Rep không tính (nhãn / app) | ${c.labeledPartial} / ${c.appPartial} |`);
    out.push(`| Sai số đếm trung bình mỗi clip | ${num(s.countMae, 2)} rep |`);
    out.push(`| Clip đếm đúng hoàn toàn | ${s.exactCount} / ${s.clips} |`);
    out.push(`| Rep thật app bỏ sót | ${c.missed} |`);
    out.push(`| Rep app thấy nhưng không có thật | ${c.extra} |`);
    out.push(`| Tính / không tính: đồng ý | ${c.agree} (app tính nhầm ${c.falseCount}, app bỏ nhầm ${c.falsePartial}) |`);
    out.push("");

    out.push("### Lỗi kỹ thuật", "");
    out.push("Precision: trong các rep app báo lỗi, bao nhiêu là lỗi thật. Recall: trong các lỗi thật app đã chấm (đạt/lỗi), bao nhiêu được báo. Recall (tất cả): tính cả rep app không chấm hoặc bỏ sót. Phủ: tỷ lệ rep app dám kết luận.", "");
    out.push("| Lỗi | Nhãn lỗi / ổn | TP | FP | FN | TN | Không chắc (lỗi/ổn) | Không áp dụng (lỗi/ổn) | Precision | Recall | Recall (tất cả) | F1 | Phủ |");
    out.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const [id, t] of Object.entries(s.faults)) {
      const r = faultRates(t);
      if (r.labeledFault + r.labeledOk + t.missedRep === 0) continue;
      out.push(
        `| ${LABELS[id] ?? id} | ${r.labeledFault} / ${r.labeledOk} | ${t.tp} | ${t.fp} | ${t.fn} | ${t.tn} | ${t.uncertain.fault}/${t.uncertain.ok} | ${t.notApplicable.fault}/${t.notApplicable.ok} | ${pct(r.precision)} | ${pct(r.recall)} | ${pct(r.recallAll)} | ${pct(r.f1)} | ${pct(r.coverage)} |`,
      );
    }
    out.push("");

    const cuts = Object.entries(s.faults).flatMap(([id, t]) => suggestCuts(t.samples).map((cut) => ({ id, cut })));
    if (cuts.length) {
      out.push("### Ngưỡng theo dữ liệu", "");
      out.push("Ngưỡng tách nhãn lỗi / ổn tốt nhất trên các số đo của app (chỉ để tham khảo, cần đủ mẫu mới đáng tin).", "");
      out.push("| Lỗi | Mẫu (lỗi/ổn) | Ngưỡng hiện tại | Độ chính xác cân bằng | Ngưỡng đề xuất | Độ chính xác cân bằng |");
      out.push("|---|---|---|---|---|---|");
      for (const { id, cut } of cuts) {
        const dir = cut.failAbove ? ">" : "<";
        out.push(
          `| ${LABELS[id] ?? id} | ${cut.n.fault}/${cut.n.ok} | lỗi khi ${dir} ${num(cut.threshold)} | ${pct(cut.currentBalancedAccuracy)} | lỗi khi ${dir} ${num(cut.cut)} | ${pct(cut.balancedAccuracy)} |`,
        );
      }
      out.push("");
    }
  }

  out.push("## Từng clip", "");
  out.push("| Clip | Engine | Góc quay | Nghiêng camera | Rep tính (nhãn / app) | Bỏ sót | Thừa | Lỗi báo sai (FP) | Lỗi bỏ qua (FN) |");
  out.push("|---|---|---|---|---|---|---|---|---|");
  for (const s of scores) {
    const fp = Object.values(s.faults).reduce((a, t) => a + t.fp, 0);
    const fn = Object.values(s.faults).reduce((a, t) => a + t.fn, 0);
    const roll = s.context.rollDeg ? `${num(s.context.rollDeg, 1)}°` : "—";
    out.push(
      `| ${s.fixture} | ${s.engine} | ${s.context.view} (${Math.round(s.context.yaw)}°) | ${roll} | ${s.counts.labeledCounted} / ${s.counts.appCounted} | ${s.counts.missed} | ${s.counts.extra} | ${fp} | ${fn} |`,
    );
  }
  for (const name of unfinished) out.push(`| ${name} | — | chưa gắn nhãn xong | | | | | | |`);
  return out.join("\n") + "\n";
}

/** Read, score and summarize fixture files (names and contents; no file system here). */
export function evaluateFiles(files: Array<{ name: string; text: string }>): ReportInput {
  const scores: ClipScore[] = [];
  const unfinished: string[] = [];
  const invalid: ReportInput["invalid"] = [];
  for (const { name, text } of files) {
    try {
      const fx = parseFixture(text, name);
      if (!fx.labels.done) {
        unfinished.push(name);
        continue;
      }
      scores.push(...scoreFixture(fx, name));
    } catch (err) {
      invalid.push({ name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { scores, summaries: summarize(scores), unfinished, invalid };
}
