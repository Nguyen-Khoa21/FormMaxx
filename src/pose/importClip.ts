import type { PoseClip } from "./extractSequence";
import { LANDMARK_COUNT } from "./landmarks";
import type { Landmark, PoseFrame } from "./types";

/**
 * Poses computed outside the browser (server/pose3d/export_app.py — e.g. SAM 3D
 * Body), in MediaPipe's 33-landmark layout so the analyzers run on them as is.
 */
export const IMPORT_FORMAT = "formmaxx-pose-v1";

/**
 * Poses from a fitted 3D body model, as named in the file's "engine":
 * SAM 3D Body (server/pose3d) or NLF's SMPL-X fit (server/nlf).
 */
export const isBodyModel = (engine: string): boolean => /SAM 3D Body|\bNLF\b/i.test(engine);

interface FileFrame {
  /** Video frame index. */
  i: number;
  missing?: boolean;
  /** 33 × [x, y, z, visibility], x/y normalized to 0..1. */
  image?: number[][];
  /** 33 × [x, y, z] meters, origin between the hips, y down. */
  world?: number[][];
  /** Optional chin, [x, y, z, visibility] like an `image` point. */
  chin?: number[];
}

interface PoseFile {
  format: string;
  engine: string;
  video: string;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  frames: FileFrame[];
}

export interface ImportedClip extends PoseClip {
  /** File name of the video the poses were computed on. */
  video: string;
}

const fail = (msg: string): never => {
  throw new Error(msg);
};

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function landmarks(rows: unknown, width: number, what: string, frame: number): Landmark[] {
  if (!Array.isArray(rows) || rows.length !== LANDMARK_COUNT) fail(`Khung ${frame}: "${what}" phải có ${LANDMARK_COUNT} điểm.`);
  return (rows as unknown[]).map((row, k) => {
    if (!Array.isArray(row) || row.length < width || !row.slice(0, width).every(isNum)) fail(`Khung ${frame}: điểm ${k} của "${what}" không hợp lệ.`);
    const r = row as number[];
    return { x: r[0], y: r[1], z: r[2], visibility: width === 4 ? r[3] : (r[3] ?? 1) };
  });
}

type Pose = { image: Landmark[]; world: Landmark[]; chin?: Landmark };

function point(row: unknown): Landmark | undefined {
  if (!Array.isArray(row) || row.length < 4 || !row.slice(0, 4).every(isNum)) return undefined;
  return { x: row[0], y: row[1], z: row[2], visibility: row[3] };
}

/** Longest run of skipped frames (in video frames) that is filled by interpolation. */
const MAX_INTERP_GAP = 8;

const lerp = (a: Landmark, b: Landmark, w: number): Landmark => ({
  x: a.x + (b.x - a.x) * w,
  y: a.y + (b.y - a.y) * w,
  z: a.z + (b.z - a.z) * w,
  visibility: Math.min(a.visibility, b.visibility),
});

/**
 * Pose between two computed frames. Joint motion between two samples ~1/15 s
 * apart is close to linear: on real pull-up clips sampled every 2nd frame,
 * joint angles of the in-between frames came out within ~0.5° on average of
 * running the model on them (copying the nearest frame: ~2.7°).
 */
function lerpPose(a: Pose, b: Pose, w: number): Pose {
  const pose: Pose = { image: a.image.map((p, i) => lerp(p, b.image[i], w)), world: a.world.map((p, i) => lerp(p, b.world[i], w)) };
  if (a.chin && b.chin) pose.chin = lerp(a.chin, b.chin, w);
  return pose;
}

/** Parse an exported pose file into a clip with one entry per video frame. */
export function parsePoseFile(text: string): ImportedClip {
  let data: PoseFile;
  try {
    data = JSON.parse(text) as PoseFile;
  } catch {
    return fail("File không phải JSON.");
  }
  if (data?.format !== IMPORT_FORMAT) fail(`Không đúng định dạng (cần "${IMPORT_FORMAT}", tạo bằng server/pose3d/export_app.py).`);
  const { fps, frameCount, width, height } = data;
  if (![fps, frameCount, width, height].every((n) => isNum(n) && n > 0)) fail("Thiếu fps, số khung hoặc kích thước video.");
  if (!Array.isArray(data.frames) || data.frames.length === 0) fail("File không có khung nào.");

  const frameDur = 1000 / fps;
  const aspect = width / height;
  const records = data.frames
    .map((f) => {
      if (!Number.isInteger(f?.i) || f.i < 0) fail("Có khung thiếu chỉ số i.");
      if (f.missing) return { i: f.i, pose: null };
      const pose: Pose = { image: landmarks(f.image, 4, "image", f.i), world: landmarks(f.world, 3, "world", f.i) };
      const chin = point(f.chin);
      if (chin) pose.chin = chin;
      return { i: f.i, pose };
    })
    .sort((a, b) => a.i - b.i);

  // Every video frame takes the nearest computed frame (files may skip frames with --stride).
  // One person per frame (the exporter tracks a single athlete), or nobody.
  // Frames the file skips (--stride) are interpolated between the computed frames around them;
  // past either end, or next to a frame with no pose, the nearest computed frame is used.
  const candidates: PoseFrame[][] = Array.from({ length: Math.round(frameCount) }, () => []);
  let k = 0;
  for (let j = 0; j < candidates.length; j++) {
    while (k + 1 < records.length && records[k + 1].i <= j) k++;
    const before = records[k];
    const after = records[k + 1];
    let pose: Pose | null;
    if (before.i === j || !after || j < before.i) pose = before.pose;
    else if (before.pose && after.pose && after.i - before.i <= MAX_INTERP_GAP) pose = lerpPose(before.pose, after.pose, (j - before.i) / (after.i - before.i));
    else pose = j - before.i <= after.i - j ? before.pose : after.pose;
    if (pose) candidates[j] = [{ ...pose, timestamp: (j + 0.5) * frameDur, aspect }];
  }

  return {
    candidates,
    frameDurationMs: frameDur,
    fps,
    durationMs: candidates.length * frameDur,
    width,
    height,
    engine: String(data.engine || "Imported"),
    video: String(data.video || ""),
  };
}

/** Human-readable reasons the file may not belong to the loaded video, empty if it looks right. */
export function mismatchWarnings(clip: ImportedClip, video: { durationS: number; width: number; height: number; name: string | null }): string[] {
  const out: string[] = [];
  if (video.width && video.height && (video.width !== clip.width || video.height !== clip.height))
    out.push(`kích thước ${clip.width}×${clip.height} khác video ${video.width}×${video.height}`);
  if (Number.isFinite(video.durationS) && Math.abs(video.durationS * 1000 - clip.durationMs) > Math.max(500, 2 * clip.frameDurationMs))
    out.push(`dài ${(clip.durationMs / 1000).toFixed(1)}s, video dài ${video.durationS.toFixed(1)}s`);
  if (clip.video && video.name && clip.video !== video.name) out.push(`tạo từ "${clip.video}", không phải "${video.name}"`);
  return out;
}
