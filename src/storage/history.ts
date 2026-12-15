import type { BarPosition, ExerciseId, PullupMode, PushupDepth, PushupVariant } from "../exercises";
import type { ClipAnalysis } from "../exercises/analyzeClip";
import type { PoseClip } from "../pose/extractSequence";
import type { ImportedClip } from "../pose/importClip";
import type { SubjectPick } from "../pose/selectSubject";

/**
 * Past analyses, kept in the browser (IndexedDB) so a reload or a later visit
 * shows them again without re-running the pose models: the video itself, the
 * poses of every frame (MediaPipe, and SAM 3D Body when it came back) and the
 * choices made on it. Nothing leaves the machine.
 */

export interface SessionSummary {
  reps: number;
  partialReps: number;
  /** Reps with at least one clear fault. */
  faultReps: number;
  /** Reps with no fault but something uncertain. */
  uncertainReps: number;
  /** Pose model the summary was computed from. */
  engine: string;
}

/** What the history list shows — small, loaded all at once. */
export interface SessionMeta {
  id: string;
  createdAt: number;
  updatedAt: number;
  fileName: string;
  fileSize: number;
  fileLastModified: number;
  fileType: string;
  exerciseId: ExerciseId;
  barPosition: BarPosition;
  pullupMode: PullupMode;
  /** Missing in sessions saved before push-up existed. */
  pushupVariant?: PushupVariant;
  pushupDepth?: PushupDepth;
  /** Shown with the 3D poses (else MediaPipe's) when reopened. */
  use3D: boolean;
  pick: SubjectPick | null;
  summary: SessionSummary | null;
  has3D: boolean;
  /** Small JPEG data URL. */
  thumbnail: string | null;
  /** Bytes stored for this session (video + poses), roughly. */
  bytes: number;
}

/** The heavy part, loaded only when a session is opened. */
export interface SessionData {
  id: string;
  video: Blob;
  browserClip: PoseClip | null;
  imported: ImportedClip | null;
}

export type SessionSettings = Pick<SessionMeta, "exerciseId" | "barPosition" | "pullupMode" | "pushupVariant" | "pushupDepth" | "use3D" | "pick">;

/** Keep at most this many analyses; the oldest go first. */
export const MAX_SESSIONS = 20;

// ---------------------------------------------------------------------------
// Pure helpers (tested without a browser)

export function summarize(analysis: ClipAnalysis, engine: string): SessionSummary {
  const fails = analysis.history.filter((r) => r.verdicts.some((v) => v.status === "fail"));
  const unsure = analysis.history.filter((r) => !fails.includes(r) && r.verdicts.some((v) => v.status === "uncertain"));
  return { reps: analysis.reps, partialReps: analysis.partialReps, faultReps: fails.length, uncertainReps: unsure.length, engine };
}

/** The same file picked again (name, size and modification time all equal). */
export function findSameFile(sessions: SessionMeta[], file: Pick<File, "name" | "size" | "lastModified">): SessionMeta | undefined {
  return sessions.find((s) => s.fileName === file.name && s.fileSize === file.size && s.fileLastModified === file.lastModified);
}

/** Sessions to delete to stay within `max`, oldest (least recently used) first. `keep` is never deleted. */
export function sessionsToPrune(sessions: SessionMeta[], max: number, keep?: string): SessionMeta[] {
  const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  const kept = new Set(sorted.filter((s) => s.id === keep).map((s) => s.id));
  for (const s of sorted) {
    if (kept.size >= max) break;
    kept.add(s.id);
  }
  return sorted.filter((s) => !kept.has(s.id)).reverse();
}

/** Rough size of the poses (numbers dominate: ~8 bytes each in IndexedDB). */
export function clipBytes(clip: PoseClip | null): number {
  if (!clip) return 0;
  let points = 0;
  for (const people of clip.candidates) for (const p of people) points += p.image.length + p.world.length;
  return points * 4 * 8 + (clip.background?.data.length ?? 0);
}

export const newSessionId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ---------------------------------------------------------------------------
// IndexedDB

const DB_NAME = "formmaxx";
const DB_VERSION = 1;
const META = "sessions";
const DATA = "sessionData";
const LAST_KEY = "formmaxx.lastSession";

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("Trình duyệt không hỗ trợ IndexedDB."));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(META)) d.createObjectStore(META, { keyPath: "id" });
        if (!d.objectStoreNames.contains(DATA)) d.createObjectStore(DATA, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => (dbPromise = null));
  }
  return dbPromise;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Giao dịch IndexedDB bị huỷ."));
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function listSessions(): Promise<SessionMeta[]> {
  const tx = (await db()).transaction(META, "readonly");
  const all = await result(tx.objectStore(META).getAll() as IDBRequest<SessionMeta[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadSession(id: string): Promise<{ meta: SessionMeta; data: SessionData } | null> {
  const tx = (await db()).transaction([META, DATA], "readonly");
  const [meta, data] = await Promise.all([
    result(tx.objectStore(META).get(id) as IDBRequest<SessionMeta | undefined>),
    result(tx.objectStore(DATA).get(id) as IDBRequest<SessionData | undefined>),
  ]);
  return meta && data ? { meta, data } : null;
}

/** Write meta and (optionally) data together. Fields of `data` left out are kept. */
export async function saveSession(meta: SessionMeta, data?: Partial<SessionData> & { id: string }): Promise<void> {
  const tx = (await db()).transaction([META, DATA], "readwrite");
  const finished = done(tx);
  if (data) {
    const store = tx.objectStore(DATA);
    const get = store.get(data.id) as IDBRequest<SessionData | undefined>;
    // Merge inside the request callback: the transaction stays open only while requests are pending.
    get.onsuccess = () => {
      const merged = { ...(get.result ?? { browserClip: null, imported: null }), ...data } as SessionData;
      if (!merged.video) return tx.abort();
      store.put(merged);
    };
  }
  tx.objectStore(META).put(meta);
  await finished;
}

export async function deleteSession(id: string): Promise<void> {
  const tx = (await db()).transaction([META, DATA], "readwrite");
  tx.objectStore(META).delete(id);
  tx.objectStore(DATA).delete(id);
  await done(tx);
  if (lastSessionId() === id) setLastSessionId(null);
}

export function lastSessionId(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

export function setLastSessionId(id: string | null) {
  try {
    if (id) localStorage.setItem(LAST_KEY, id);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    /* private mode etc. */
  }
}

export const isQuotaError = (e: unknown) => e instanceof DOMException && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED");
