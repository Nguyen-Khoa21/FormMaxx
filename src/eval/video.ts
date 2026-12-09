/**
 * Still background of a video file for the eval (Node: decoded with ffmpeg),
 * sampled exactly as the app samples it while extracting poses.
 */
import { execFileSync } from "node:child_process";
import { backgroundSampleFrames, backgroundSize, medianImage, type GrayImage } from "../scene/bar";

export function videoBackground(path: string, videoWidth: number, videoHeight: number, frameCount: number): GrayImage | null {
  const { width, height } = backgroundSize(videoWidth, videoHeight);
  const picks = backgroundSampleFrames(frameCount);
  const select = picks.map((i) => `eq(n\\,${i})`).join("+");
  const raw = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", path, "-vf", `select=${select},scale=${width}:${height}:flags=area,format=gray`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"],
    { maxBuffer: 1 << 28 },
  );
  const size = width * height;
  const frames: GrayImage[] = [];
  for (let k = 0; k + size <= raw.length; k += size) frames.push({ width, height, data: new Uint8Array(raw.buffer, raw.byteOffset + k, size) });
  return medianImage(frames);
}
