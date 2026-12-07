import { useCallback, useEffect, useRef, useState } from "react";

export type SourceKind = "none" | "webcam" | "file";

export function useVideoSource() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const urlRef = useRef<string | null>(null);
  const [kind, setKind] = useState<SourceKind>("none");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | undefined>();

  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.srcObject = null;
      v.removeAttribute("src");
      v.load();
    }
  }, []);

  const startWebcam = useCallback(
    async (id?: string) => {
      setError(null);
      release();
      try {
        const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
        const stream = await navigator.mediaDevices.getUserMedia({
          video: id ? { ...size, deviceId: { exact: id } } : { ...size, facingMode: "user" },
          audio: false,
        });
        streamRef.current = stream;
        const v = videoRef.current!;
        v.srcObject = stream;
        v.muted = true;
        v.loop = false;
        await v.play();
        setKind("webcam");
        setFileName(null);
        setDeviceId(stream.getVideoTracks()[0]?.getSettings().deviceId);
        const all = await navigator.mediaDevices.enumerateDevices();
        setDevices(all.filter((d) => d.kind === "videoinput"));
      } catch (err) {
        setKind("none");
        const name = err instanceof DOMException ? err.name : "";
        setError(
          name === "NotAllowedError"
            ? "Trình duyệt đã chặn quyền truy cập camera. Hãy cho phép camera rồi thử lại."
            : name === "NotFoundError"
              ? "Không tìm thấy camera nào."
              : `Không mở được camera: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [release],
  );

  const loadFile = useCallback(
    (file: File) => {
      if (!file.type.startsWith("video/")) {
        setError("File không phải video.");
        return;
      }
      setError(null);
      release();
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      const v = videoRef.current!;
      v.src = url;
      v.muted = true;
      v.loop = true;
      setKind("file");
      setFileName(file.name);
      v.play().catch(() => {
        /* autoplay can be blocked; the user can press play */
      });
    },
    [release],
  );

  const stop = useCallback(() => {
    release();
    setKind("none");
    setFileName(null);
  }, [release]);

  // On unmount (and on StrictMode / Fast Refresh effect re-runs) release the
  // camera/blob and keep state in sync, so the UI never shows a dead source.
  useEffect(
    () => () => {
      release();
      setKind("none");
      setFileName(null);
    },
    [release],
  );

  return { videoRef, kind, fileName, error, devices, deviceId, startWebcam, loadFile, stop };
}
