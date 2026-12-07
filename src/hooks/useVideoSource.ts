import { useCallback, useEffect, useRef, useState } from "react";

/** An uploaded video file loaded into a <video> element (not played automatically). */
export function useVideoSource() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const urlRef = useRef<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const fileName = file?.name ?? null;
  /** Changes on every load, so the same file loaded twice is analyzed again. */
  const [fileId, setFileId] = useState(0);
  const idRef = useRef(0);
  const [error, setError] = useState<string | null>(null);

  const release = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.removeAttribute("src");
      v.load();
    }
  }, []);

  const loadFile = useCallback(
    /** Returns the new fileId (null if the file was refused). */
    (file: File): number | null => {
      if (!file.type.startsWith("video/")) {
        setError("File không phải video.");
        return null;
      }
      setError(null);
      release();
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      const v = videoRef.current!;
      v.preload = "auto";
      v.muted = true;
      v.loop = false;
      v.src = url;
      setFile(file);
      setFileId(++idRef.current);
      return idRef.current;
    },
    [release],
  );

  const stop = useCallback(() => {
    release();
    setFile(null);
    setFileId(++idRef.current);
  }, [release]);

  // On unmount (and on StrictMode / Fast Refresh effect re-runs) release the blob.
  useEffect(
    () => () => {
      release();
      setFile(null);
    },
    [release],
  );

  return { videoRef, file, fileName, fileId, hasFile: fileName !== null, error, loadFile, stop };
}
