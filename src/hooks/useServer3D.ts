import { useEffect, useState } from "react";
import { parsePoseFile, type ImportedClip } from "../pose/importClip";
import { cancelJob, getJob, getResult, health, server3dUrl, submitJob, type JobView } from "../pose/server3d";

export type Server3DState =
  | { phase: "off" }
  /** No local 3D service answering — the browser result is all there is. */
  | { phase: "unavailable" }
  | { phase: "uploading" }
  | { phase: "queued" | "loading" | "running"; job: JobView }
  | { phase: "done"; clip: ImportedClip; engine: string }
  | { phase: "error"; error: string };

const POLL_MS = 1500;

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

/**
 * Sends each loaded clip to the local 3D service (server/pose3d/api.py) and
 * follows the job until its poses are ready. A new file (or none) cancels the
 * job in flight. `retry()` starts over for the same file.
 */
export function useServer3D(file: File | null, fileId: number) {
  const [state, setState] = useState<Server3DState>({ phase: "off" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const base = server3dUrl();
    if (!file || !base) {
      setState({ phase: "off" });
      return;
    }
    const ctl = new AbortController();
    const { signal } = ctl;
    let jobId: string | null = null;
    let finished = false;

    (async () => {
      try {
        await health(base, signal);
      } catch {
        if (!signal.aborted) setState({ phase: "unavailable" });
        return;
      }
      try {
        setState({ phase: "uploading" });
        let job = await submitJob(base, file, signal);
        jobId = job.id;
        while (job.status === "queued" || job.status === "loading" || job.status === "running") {
          setState({ phase: job.status, job });
          await wait(POLL_MS, signal);
          job = await getJob(base, job.id, signal);
        }
        finished = true;
        if (job.status !== "done") throw new Error(job.error ?? (job.status === "cancelled" ? "Đã huỷ." : job.status));
        const clip = parsePoseFile(await getResult(base, job.id, signal));
        setState({ phase: "done", clip, engine: clip.engine });
      } catch (err) {
        if (signal.aborted) return;
        finished = true;
        setState({ phase: "error", error: err instanceof Error ? err.message : String(err) });
      }
    })();

    return () => {
      ctl.abort();
      if (jobId && !finished) cancelJob(base, jobId);
    };
    // fileId: the same File loaded again is a new run.
  }, [file, fileId, attempt]);

  return { state, retry: () => setAttempt((n) => n + 1) };
}
