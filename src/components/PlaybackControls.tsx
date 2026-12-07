import { useEffect, useState, type RefObject } from "react";
import { Button, Segmented, Toggle } from "./ui";

const fmt = (s: number) => {
  if (!Number.isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};

const RATES = ["0.25", "0.5", "1"] as const;

/** Controls for reviewing an analyzed clip: play/pause, frame step, seek, slow-motion, loop. */
export function PlaybackControls({ videoRef, frameDurationMs }: { videoRef: RefObject<HTMLVideoElement | null>; frameDurationMs: number }) {
  const step = frameDurationMs / 1000;
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(true);
  const [rate, setRate] = useState<(typeof RATES)[number]>("1");
  const [loop, setLoop] = useState(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const sync = () => {
      setTime(v.currentTime);
      setDuration(v.duration);
      setPaused(v.paused);
      setLoop(v.loop);
    };
    const events = ["timeupdate", "play", "pause", "loadedmetadata", "durationchange"] as const;
    events.forEach((e) => v.addEventListener(e, sync));
    sync();
    return () => events.forEach((e) => v.removeEventListener(e, sync));
  }, [videoRef]);

  const v = videoRef.current;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2">
      <Button variant="primary" onClick={() => (v?.paused ? v.play() : v?.pause())}>
        {paused ? "▶ Play" : "❚❚ Pause"}
      </Button>
      <Button
        variant="ghost"
        title="Lùi 1 khung"
        onClick={() => {
          if (!v) return;
          v.pause();
          v.currentTime = Math.max(step / 2, v.currentTime - step);
        }}
      >
        ◀︎
      </Button>
      <Button
        variant="ghost"
        title="Tới 1 khung"
        onClick={() => {
          if (!v) return;
          v.pause();
          v.currentTime = Math.min(v.duration, v.currentTime + step);
        }}
      >
        ▶︎
      </Button>
      <span className="font-mono text-xs text-zinc-400 tabular-nums">
        {fmt(time)} / {fmt(duration)}
      </span>
      <input
        type="range"
        min={0}
        max={Number.isFinite(duration) ? duration : 0}
        step={0.01}
        value={time}
        onChange={(e) => v && (v.currentTime = Number(e.target.value))}
        className="min-w-40 flex-1 accent-lime-300"
      />
      <Segmented
        size="sm"
        value={rate}
        options={RATES.map((r) => ({ value: r, label: `${r}×` }))}
        onChange={(r) => {
          setRate(r);
          if (v) v.playbackRate = Number(r);
        }}
      />
      <Toggle
        label="Loop"
        checked={loop}
        onChange={(l) => {
          setLoop(l);
          if (v) v.loop = l;
        }}
      />
    </div>
  );
}
