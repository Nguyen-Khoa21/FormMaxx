import { DEFAULT_OPTIONS, EXERCISES, type ExerciseId, type ExerciseOptions } from "../exercises";
import { PULLUP_FAULTS } from "../exercises/pullup";
import { PUSHUP_FAULTS } from "../exercises/pushup";
import { SQUAT_FAULTS } from "../exercises/squat";
import type { FaultDef, RepRecord } from "../exercises/types";
import type { PoseClip } from "../pose/extractSequence";
import { LANDMARK_COUNT } from "../pose/landmarks";
import type { SubjectPick } from "../pose/selectSubject";
import type { Landmark, PoseFrame } from "../pose/types";
import type { GrayImage } from "../scene/bar";

/**
 * A labeled clip for measuring accuracy (eval/README.md): the poses the app
 * computed for one video, the settings it was judged with, and what a person
 * watching the video says about each rep. No video in it, only poses.
 */
export const EVAL_FORMAT = "formmaxx-eval-v1";

/** What the person labeling sees on one rep for one fault. */
export type FaultLabel = "fault" | "ok" | "unclear";

export interface LabeledRep {
  /** Media time (ms) of the rep: from the start of the movement to its end. */
  startMs: number;
  endMs: number;
  /**
   * true: a rep that should count. false: an attempt that should not count
   * (partial range of motion). null: not labeled yet.
   */
  counted: boolean | null;
  /** Per fault id: "fault" | "ok" | "unclear"; null = not labeled. */
  faults: Record<string, FaultLabel | null>;
  note?: string;
}

export interface EvalLabels {
  /** Set to true once every rep has been checked: unfinished files are skipped. */
  done: boolean;
  labeler?: string;
  note?: string;
  /**
   * Every rep the athlete did or attempted, in order. The template lists the
   * reps the app found: delete ones that are not real reps, add the ones it missed.
   */
  reps: LabeledRep[];
}

/** Poses as stored in a fixture: landmarks packed as flat number arrays. */
export interface PackedClip {
  engine: string;
  video?: string;
  fps: number;
  frameDurationMs: number;
  durationMs: number;
  width: number;
  height: number;
  /** Per video frame, every person found: [timestamp, aspect, image 33×[x,y,z,vis], world 33×[x,y,z,vis], chin [x,y,z,vis]?]. */
  frames: Array<Array<[number, number, number[], number[]] | [number, number, number[], number[], number[]]>>;
  /** Still background (scene/bar.ts), grey pixels in base64: lets the eval find the bar as the app did. */
  background?: { width: number; height: number; base64: string };
}

export interface EvalFixture {
  format: typeof EVAL_FORMAT;
  createdAt: string;
  video: { name: string; durationMs: number; width: number; height: number };
  exercise: ExerciseId;
  options: ExerciseOptions;
  /** The person clicked on as the athlete, in frames of the browser run when there is one. */
  pick: SubjectPick | null;
  /** The faults this exercise checks — what each id in `labels` means. */
  guide: Record<string, { label: string; cue: string }>;
  labels: EvalLabels;
  /** Every pose run of the video that was available: each is scored against the same labels. */
  poses: { browser: PackedClip | null; imported: PackedClip | null };
}

export const FAULTS: Record<ExerciseId, FaultDef[]> = {
  squat: Object.values(SQUAT_FAULTS),
  pullup: Object.values(PULLUP_FAULTS),
  pushup: Object.values(PUSHUP_FAULTS),
};

// ---------------------------------------------------------------------------
// Packing poses. 4 decimals: 0.1 px on a 1000 px frame, 0.1 mm in world space —
// far below what pose models can tell apart.

const round = (x: number, k: number) => Math.round(x * k) / k;

function packPoints(points: Landmark[]): number[] {
  const out: number[] = [];
  for (const p of points) out.push(round(p.x, 1e4), round(p.y, 1e4), round(p.z, 1e4), round(p.visibility, 1e3));
  return out;
}

function unpackPoints(flat: number[], what: string): Landmark[] {
  if (!Array.isArray(flat) || flat.length !== LANDMARK_COUNT * 4 || !flat.every((x) => typeof x === "number" && Number.isFinite(x)))
    throw new Error(`${what}: cần ${LANDMARK_COUNT * 4} số.`);
  const out: Landmark[] = [];
  for (let k = 0; k < LANDMARK_COUNT; k++) out.push({ x: flat[4 * k], y: flat[4 * k + 1], z: flat[4 * k + 2], visibility: flat[4 * k + 3] });
  return out;
}

function unpackPoint(flat: number[], what: string): Landmark {
  if (!Array.isArray(flat) || flat.length !== 4 || !flat.every((x) => typeof x === "number" && Number.isFinite(x))) throw new Error(`${what}: cần 4 số.`);
  return { x: flat[0], y: flat[1], z: flat[2], visibility: flat[3] };
}

export function packClip(clip: PoseClip & { video?: string }): PackedClip {
  return {
    engine: clip.engine,
    ...(clip.video !== undefined ? { video: clip.video } : {}),
    fps: clip.fps,
    frameDurationMs: clip.frameDurationMs,
    durationMs: clip.durationMs,
    width: clip.width,
    height: clip.height,
    frames: clip.candidates.map((people) =>
      people.map((p) => {
        const row: [number, number, number[], number[]] = [round(p.timestamp, 1e3), round(p.aspect, 1e6), packPoints(p.image), packPoints(p.world)];
        return p.chin ? ([...row, packPoints([p.chin])] as [number, number, number[], number[], number[]]) : row;
      }),
    ),
    ...(clip.background ? { background: { width: clip.background.width, height: clip.background.height, base64: toBase64(clip.background.data) } } : {}),
  };
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function unpackBackground(bg: PackedClip["background"], what: string): GrayImage | null {
  if (!bg) return null;
  const data = fromBase64(bg.base64);
  if (!(bg.width > 0) || !(bg.height > 0) || data.length !== bg.width * bg.height) throw new Error(`${what}: "background" không hợp lệ.`);
  return { width: bg.width, height: bg.height, data };
}

export function unpackClip(packed: PackedClip, what = "poses"): PoseClip & { video?: string } {
  if (!packed || !Array.isArray(packed.frames)) throw new Error(`${what}: thiếu "frames".`);
  for (const key of ["fps", "frameDurationMs", "durationMs", "width", "height"] as const)
    if (typeof packed[key] !== "number" || !(packed[key] > 0)) throw new Error(`${what}: "${key}" không hợp lệ.`);
  const candidates = packed.frames.map((people, i) => {
    if (!Array.isArray(people)) throw new Error(`${what}: khung ${i} không hợp lệ.`);
    return people.map(([timestamp, aspect, image, world, chin]): PoseFrame => ({
      timestamp,
      aspect,
      image: unpackPoints(image, `${what}, khung ${i}, image`),
      world: unpackPoints(world, `${what}, khung ${i}, world`),
      ...(chin ? { chin: unpackPoint(chin, `${what}, khung ${i}, chin`) } : {}),
    }));
  });
  return {
    candidates,
    engine: String(packed.engine ?? "?"),
    ...(packed.video !== undefined ? { video: packed.video } : {}),
    fps: packed.fps,
    frameDurationMs: packed.frameDurationMs,
    durationMs: packed.durationMs,
    width: packed.width,
    height: packed.height,
    background: unpackBackground(packed.background, what),
  };
}

// ---------------------------------------------------------------------------

export interface FixtureSource {
  video: EvalFixture["video"];
  exercise: ExerciseId;
  options: ExerciseOptions;
  pick: SubjectPick | null;
  browser: PoseClip | null;
  imported: (PoseClip & { video?: string }) | null;
  /** Reps the app found, used only for their times: nothing it judged is copied into the labels. */
  reps: RepRecord[];
  now?: Date;
}

/**
 * A fixture ready to be labeled. The reps the app found are listed with their
 * times so the person labeling can jump to each one, but every label starts
 * empty (null): copying the app's verdicts would bias the labels towards it.
 */
export function buildFixture(src: FixtureSource): EvalFixture {
  const faults = FAULTS[src.exercise];
  return {
    format: EVAL_FORMAT,
    createdAt: (src.now ?? new Date()).toISOString(),
    video: src.video,
    exercise: src.exercise,
    options: { ...src.options },
    pick: src.pick,
    guide: Object.fromEntries(faults.map((f) => [f.id, { label: f.label, cue: f.cue }])),
    labels: {
      done: false,
      reps: [...src.reps]
        .sort((a, b) => a.startMs - b.startMs)
        .map((r) => ({
          startMs: Math.round(r.startMs),
          endMs: Math.round(r.startMs + r.durationMs),
          counted: null,
          faults: Object.fromEntries(faults.map((f) => [f.id, null])),
        })),
    },
    poses: { browser: src.browser ? packClip(src.browser) : null, imported: src.imported ? packClip(src.imported) : null },
  };
}

/**
 * The fixture as a file meant to be edited by hand: the labels near the top,
 * readable; the poses at the end, one video frame per line.
 */
export function serializeFixture(fx: EvalFixture): string {
  const { poses, ...head } = fx;
  const pretty = JSON.stringify(head, null, 2);
  const clip = (c: PackedClip | null) => {
    if (!c) return "null";
    const { frames, ...meta } = c;
    const lines = frames.map((f) => JSON.stringify(f)).join(",\n");
    return `${JSON.stringify(meta).slice(0, -1)},"frames":[\n${lines}\n]}`;
  };
  return `${pretty.slice(0, -2)},\n  "poses": {\n"browser": ${clip(poses.browser)},\n"imported": ${clip(poses.imported)}\n}\n}\n`;
}

const LABELS: ReadonlyArray<FaultLabel | null> = ["fault", "ok", "unclear", null];

/** Parse and check a fixture file; errors name what to fix. */
export function parseFixture(text: string, name = "fixture"): EvalFixture {
  let data: EvalFixture;
  try {
    data = JSON.parse(text) as EvalFixture;
  } catch (err) {
    throw new Error(`${name}: không đọc được JSON (${err instanceof Error ? err.message : String(err)}).`);
  }
  const fail = (msg: string): never => {
    throw new Error(`${name}: ${msg}`);
  };
  if (data?.format !== EVAL_FORMAT) fail(`cần "format": "${EVAL_FORMAT}".`);
  if (!(data.exercise in EXERCISES)) fail(`bài tập "${String(data.exercise)}" không có.`);
  data.options = { ...DEFAULT_OPTIONS, ...data.options };
  if (!data.poses?.browser && !data.poses?.imported) fail("không có poses nào.");
  if (!data.labels || !Array.isArray(data.labels.reps)) fail('thiếu "labels.reps".');
  const known = new Set(FAULTS[data.exercise].map((f) => f.id));
  data.labels.reps.forEach((r, i) => {
    const at = `labels.reps[${i}]`;
    if (typeof r.startMs !== "number" || typeof r.endMs !== "number" || !(r.endMs > r.startMs)) fail(`${at}: cần startMs < endMs.`);
    if (r.counted !== null && typeof r.counted !== "boolean") fail(`${at}: "counted" phải là true, false hoặc null.`);
    r.faults ??= {};
    for (const [id, label] of Object.entries(r.faults)) {
      if (!known.has(id)) fail(`${at}: lỗi "${id}" không thuộc bài ${data.exercise}.`);
      if (!LABELS.includes(label)) fail(`${at}: "${id}" phải là "fault", "ok", "unclear" hoặc null.`);
    }
  });
  return data;
}
