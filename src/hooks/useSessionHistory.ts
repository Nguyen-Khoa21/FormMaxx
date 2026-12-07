import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteSession,
  isQuotaError,
  listSessions,
  loadSession,
  MAX_SESSIONS,
  saveSession,
  sessionsToPrune,
  type SessionData,
  type SessionMeta,
} from "../storage/history";

/**
 * The list of past analyses and the writes to it. Writes run one after another
 * (a settings update must not overtake the save of the video it belongs to).
 * Out of space: the oldest analyses are dropped until it fits.
 */
export function useSessionHistory() {
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const refresh = useCallback(async () => {
    try {
      setSessions(await listSessions());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Ask the browser not to evict the stored videos under storage pressure (granted silently or not at all).
    void navigator.storage?.persist?.().catch(() => {});
  }, [refresh]);

  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(job, job);
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  const save = useCallback(
    (meta: SessionMeta, data?: Partial<SessionData> & { id: string }) =>
      enqueue(async () => {
        for (let attempt = 0; ; attempt++) {
          try {
            await saveSession(meta, data);
            break;
          } catch (e) {
            if (!isQuotaError(e) || attempt >= MAX_SESSIONS) {
              setError(isQuotaError(e) ? "Hết dung lượng lưu trữ của trình duyệt — phân tích này không được lưu." : `Không lưu được: ${e instanceof Error ? e.message : String(e)}`);
              return;
            }
            const all = await listSessions();
            const oldest = sessionsToPrune(all, all.length - 1, meta.id)[0];
            if (!oldest) {
              setError("Video quá lớn để lưu trong trình duyệt.");
              return;
            }
            await deleteSession(oldest.id);
          }
        }
        const all = await listSessions();
        for (const s of sessionsToPrune(all, MAX_SESSIONS, meta.id)) await deleteSession(s.id);
        setError(null);
        setSessions(await listSessions());
      }),
    [enqueue],
  );

  const remove = useCallback(
    (id: string) =>
      enqueue(async () => {
        await deleteSession(id);
        setSessions(await listSessions());
      }),
    [enqueue],
  );

  const load = useCallback((id: string) => enqueue(() => loadSession(id)), [enqueue]);

  return { sessions, error, save, remove, load, dismissError: () => setError(null) };
}
