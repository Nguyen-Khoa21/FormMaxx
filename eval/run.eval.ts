import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { evaluateFiles, formatReport } from "../src/eval/report";

// Scores every labeled clip in eval/fixtures (or EVAL_FIXTURES) and writes
// eval/out/report.md and report.json. A measurement, not a pass/fail gate:
// it fails only when a fixture can't be read.
const dir = resolve(process.env.EVAL_FIXTURES ?? "eval/fixtures");
const outDir = resolve("eval/out");

it("scores the labeled clips", () => {
  const names = readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
  const input = evaluateFiles(names.map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") })));
  const report = formatReport(input);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "report.md"), report);
  // Samples per fault (labels next to what the app measured) for further analysis.
  writeFileSync(join(outDir, "report.json"), JSON.stringify({ scores: input.scores, summaries: input.summaries, unfinished: input.unfinished, invalid: input.invalid }, null, 1));
  console.log(report);
  console.log(`→ ${join(outDir, "report.md")}`);
  expect(input.invalid).toEqual([]);
});
