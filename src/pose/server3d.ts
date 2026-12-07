import type { RepRecord, VerdictStatus } from "../exercises/types";

/**
 * Client for the local 3D pose service (server/pose3d/api.py): the clip is
 * uploaded while the user already reviews MediaPipe's result, and SAM 3D
 * Body's poses replace it when they are ready.
 */

const ENV_URL = (import.meta.env.VITE_POSE3D_URL as string | undefined)?.replace(/\/$/, "");

/** The service runs on the user's own machine: only used from a local dev page unless VITE_POSE3D_URL says where it is. */
export function server3dUrl(): string | null {
  if (ENV_URL) return ENV_URL;
  const host = typeof location !== "undefined" ? location.hostname : "";
  return host === "localhost" || host === "127.0.0.1" ? "http://localhost:8780" : null;
}

export type JobStatus = "queued" | "loading" | "running" | "done" | "error" | "cancelled";

export interface JobView {
  id: string;
  video: string;
  status: JobStatus;
  progress: { done: number; total: number };
  queuePosition: number | null;
  etaS: number | null;
  error: string | null;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) msg = body.detail;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function health(base: string, signal?: AbortSignal): Promise<{ engine: string; mode: string }> {
  const timeout = AbortSignal.timeout(2000);
  return json(await fetch(`${base}/health`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout }));
}

export async function submitJob(base: string, file: File, signal?: AbortSignal): Promise<JobView> {
  const body = new FormData();
  body.append("video", file, file.name);
  return json(await fetch(`${base}/jobs`, { method: "POST", body, signal }));
}

export async function getJob(base: string, id: string, signal?: AbortSignal): Promise<JobView> {
  return json(await fetch(`${base}/jobs/${id}`, { signal }));
}

export async function getResult(base: string, id: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${base}/jobs/${id}/result`, { signal });
  if (!res.ok) await json(res);
  return res.text();
}

export function cancelJob(base: string, id: string): void {
  // keepalive: still sent when the page is closing.
  fetch(`${base}/jobs/${id}`, { method: "DELETE", keepalive: true }).catch(() => {});
}

// ---------------------------------------------------------------------------
// What changed when the 3D poses replaced MediaPipe's.

export type RepChange =
  | { kind: "verdict"; rep: number; fault: string; from: VerdictStatus; to: VerdictStatus }
  | { kind: "counted"; rep: number; from: boolean; to: boolean }
  | { kind: "added"; rep: number; counted: boolean }
  | { kind: "removed"; rep: number; counted: boolean };

export interface UpgradeDiff {
  reps: { before: number; after: number };
  partialReps: { before: number; after: number };
  changes: RepChange[];
}

const overlap = (a: RepRecord, b: RepRecord) =>
  Math.min(a.startMs + a.durationMs, b.startMs + b.durationMs) - Math.max(a.startMs, b.startMs);

/**
 * Pair each rep of the new run with the old rep it overlaps most in time (rep
 * numbers can shift when one model counts a rep the other missed) and list
 * every verdict that differs.
 */
export function diffRuns(before: RepRecord[], after: RepRecord[]): UpgradeDiff {
  const oldReps = [...before].sort((a, b) => a.startMs - b.startMs);
  const newReps = [...after].sort((a, b) => a.startMs - b.startMs);
  const used = new Set<RepRecord>();
  const changes: RepChange[] = [];

  for (const rep of newReps) {
    let match: RepRecord | undefined;
    let best = 0;
    for (const old of oldReps) {
      const o = overlap(rep, old);
      if (!used.has(old) && o > best) [match, best] = [old, o];
    }
    if (!match) {
      changes.push({ kind: "added", rep: rep.index, counted: rep.counted });
      continue;
    }
    used.add(match);
    if (match.counted !== rep.counted) changes.push({ kind: "counted", rep: rep.index, from: match.counted, to: rep.counted });
    for (const v of rep.verdicts) {
      const prev = match.verdicts.find((p) => p.fault.id === v.fault.id);
      if (prev && prev.status !== v.status) changes.push({ kind: "verdict", rep: rep.index, fault: v.fault.label, from: prev.status, to: v.status });
    }
  }
  for (const old of oldReps) if (!used.has(old)) changes.push({ kind: "removed", rep: old.index, counted: old.counted });

  const count = (reps: RepRecord[], counted: boolean) => reps.filter((r) => r.counted === counted).length;
  return {
    reps: { before: count(before, true), after: count(after, true) },
    partialReps: { before: count(before, false), after: count(after, false) },
    changes,
  };
}
