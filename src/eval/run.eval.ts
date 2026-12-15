/**
 * Run the analyzers over the labelled eval clips and write a report.
 *
 *     npx vitest run --config src/eval/vitest.config.ts
 *
 * Clips are listed in eval manifests (EVAL_DIR, default server/jobs/eval):
 * - ec3d/app/manifest.json — EC3D squats, see server/eval/ec3d_to_app.py
 * - labels/pexels_src.json — pull-up reps labelled by hand, see labelledClips
 * Writes EVAL_DIR/report.md and report.json.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { it } from "vitest";
import { PULLUP_FAULTS } from "../exercises/pullup";
import { SQUAT_FAULTS } from "../exercises/squat";
import type { ClipScene } from "../exercises/types";
import { expectedFullReps, scoreClip, summarize, toMarkdown, type ClipOutcome, type EvalClip, type PullupClipLabels } from "./score";
import { videoBackground } from "./video";

const DIR = resolve(process.env.EVAL_DIR ?? "server/jobs/eval");

/**
 * What each EC3D label means for the squat analyzer's faults (performed on
 * purpose, so clean labels). "front_bent" is knees travelling forward with an
 * upright torso (see server/eval/ec3d_to_app.py): not a fault, and certainly
 * not a torso lean — it checks the analyzer does not call it one.
 * Every sequence starts and ends standing, so a correct rep also locks out.
 *
 * "correct" is relative to each person: Sena's correct squats stop with the hip
 * 0.1–0.28 thigh lengths ABOVE the knee (her "shallow" ones −0.5 to −0.64), shallow
 * by the hip-vs-knee standard. The depth "false alarms" on correct reps (hip vs
 * knee: side view, or any view read as 3D) are hers; the other three people's
 * correct and shallow squats are split by hip = knee with no overlap.
 */
const EC3D_EXPECT: Record<string, Record<string, boolean>> = {
  correct: { [SQUAT_FAULTS.shallow.id]: false, [SQUAT_FAULTS.valgus.id]: false, [SQUAT_FAULTS.torsoLean.id]: false, [SQUAT_FAULTS.noLockout.id]: false },
  shallow: { [SQUAT_FAULTS.shallow.id]: true },
  knees_inward: { [SQUAT_FAULTS.valgus.id]: true },
  front_bent: { [SQUAT_FAULTS.torsoLean.id]: false },
  feet_wide: {},
};

function ec3dClips(): { clip: EvalClip; path: string }[] {
  const dir = join(DIR, "ec3d/app");
  const path = join(dir, "manifest.json");
  if (!existsSync(path)) return [];
  const rows = JSON.parse(readFileSync(path, "utf8")) as { file: string; label: string; view: string; reps: number }[];
  return rows
    .filter((r) => Object.keys(EC3D_EXPECT[r.label]).length)
    .map((r) => ({
      path: join(dir, r.file),
      clip: { file: r.file, exercise: "squat", view: r.view, source: "EC3D", reps: r.reps, labels: [{ faults: EC3D_EXPECT[r.label] }] },
    }));
}

/** Hand labels for pull-up clips (labels/pexels_src.json), scored on both pose models' output. */
const SHORT: Record<string, string> = {
  chin: PULLUP_FAULTS.chinNotOver.id,
  lockout: PULLUP_FAULTS.noLockout.id,
  kip: PULLUP_FAULTS.kip.id,
  swing: PULLUP_FAULTS.swing.id,
  asym: PULLUP_FAULTS.asymmetry.id,
};

type ClipLabels = PullupClipLabels & { view: string };

function labelledClips(): { clip: EvalClip; path: string; video: string }[] {
  const path = join(DIR, "labels/pexels_src.json");
  if (!existsSync(path)) return [];
  const doc = JSON.parse(readFileSync(path, "utf8")) as Record<string, ClipLabels | string>;
  const out: { clip: EvalClip; path: string; video: string }[] = [];
  for (const [id, entry] of Object.entries(doc)) {
    if (typeof entry === "string") continue;
    const labels = entry.reps.map(({ t, ...faults }) => ({
      atMs: t * 1000,
      faults: Object.fromEntries(Object.entries(faults).filter(([k]) => SHORT[k]).map(([k, v]) => [SHORT[k], v === 1])),
    }));
    for (const [engine, source] of [["sam3d", "Pexels pull-up — SAM 3D Body"], ["mediapipe", "Pexels pull-up — MediaPipe Heavy (Python)"]] as const) {
      const file = `runs/${id}.${engine}.app.json`;
      out.push({ path: join(DIR, file), video: join(DIR, `pexels/${id}.mp4`), clip: { file, exercise: "pullup", view: entry.view, source, reps: expectedFullReps(entry), labels } });
    }
  }
  return out;
}

/**
 * The still background of the clip's video, as the app keeps it from its own run
 * (finds the pull-up bar in the picture). EVAL_NO_SCENE=1 leaves it out, to compare.
 */
const backgrounds = new Map<string, ClipScene>();
function sceneOf(video: string | undefined, poseText: string): ClipScene | undefined {
  if (!video || process.env.EVAL_NO_SCENE || !existsSync(video)) return undefined;
  if (!backgrounds.has(video)) {
    const { width, height, frameCount } = JSON.parse(poseText) as { width: number; height: number; frameCount: number };
    backgrounds.set(video, { background: videoBackground(video, width, height, frameCount) });
  }
  return backgrounds.get(video);
}

it("eval", { timeout: 600_000 }, () => {
  const sets: { clip: EvalClip; path: string; video?: string }[] = [...ec3dClips(), ...labelledClips()];
  const results: (ClipOutcome & { source: string; exercise: string })[] = [];
  for (const { clip, path, video } of sets) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    const scene = sceneOf(video, text);
    results.push({ ...scoreClip(clip, text, undefined, scene), source: clip.source, exercise: clip.exercise });
    // EC3D is real 3D (several cameras): read it again as a 3D body model's poses are read,
    // the ceiling of what SAM 3D Body can give a squat filmed from any angle.
    if (clip.source === "EC3D") {
      const source = "EC3D — đọc như mô hình 3D";
      results.push({ ...scoreClip({ ...clip, source }, text, undefined, { bodyModel: true }), source, exercise: clip.exercise });
    }
  }
  const sections: string[] = [];
  for (const source of [...new Set(results.map((r) => r.source))]) {
    const rs = results.filter((r) => r.source === source);
    const counted = rs.filter((r) => r.repsExpected !== undefined);
    const exact = counted.filter((r) => r.repsCounted === r.repsExpected).length;
    sections.push(
      `## ${source}\n\n${rs.length} clip. Đếm đúng số rep: ${exact}/${counted.length}.\n\n${toMarkdown(summarize(rs.flatMap((r) => r.outcomes)))}`,
    );
  }
  writeFileSync(join(DIR, "report.md"), `# Kết quả chấm thử\n\n${sections.join("\n\n")}\n`);
  writeFileSync(join(DIR, "report.json"), JSON.stringify(results, null, 1));
  console.log(sections.join("\n\n"));
});
