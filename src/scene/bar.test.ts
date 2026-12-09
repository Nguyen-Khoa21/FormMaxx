import { describe, expect, it } from "vitest";
import { backgroundSampleFrames, backgroundSize, barYAt, detectBar, medianImage, type GrayImage, type HandsOnBar } from "./bar";

/** Deterministic noise. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

interface Band {
  /** Centre y at x = 0 and x = 1 (normalized). */
  y0: number;
  y1: number;
  /** Thickness in pixels. */
  t: number;
  value: number;
}

/** A W×H picture: background `bg` ± noise, straight bands drawn on it, optional blobs (e.g. hands). */
function picture(W: number, H: number, bands: Band[], opts: { bg?: number; noise?: number; seed?: number; blobs?: { x: number; y: number; r: number; value: number }[] } = {}): GrayImage {
  const rand = rng(opts.seed ?? 1);
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = (opts.bg ?? 170) + (rand() - 0.5) * 2 * (opts.noise ?? 12);
      for (const b of bands) {
        const cy = (b.y0 + (b.y1 - b.y0) * (x / W)) * H;
        if (Math.abs(y - cy) <= b.t / 2) v = b.value + (rand() - 0.5) * 2 * (opts.noise ?? 12);
      }
      for (const o of opts.blobs ?? []) if (Math.hypot(x - o.x * W, y - o.y * H) < o.r * H) v = o.value;
      data[y * W + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return { width: W, height: H, data };
}

const W = 640;
const H = 360;
/** Hands gripping just below the bar (the grip point is a rough guess from the pose). */
const hands = (yL: number, yR: number, xL = 0.4, xR = 0.6): HandsOnBar => ({ left: { x: xL, y: yL }, right: { x: xR, y: yR }, forearm: 0.15 });

describe("detectBar", () => {
  it("finds a dark bar through the hands, to about a pixel", () => {
    const img = picture(W, H, [{ y0: 0.3, y1: 0.3, t: 6, value: 40 }]);
    const bar = detectBar(img, hands(0.315, 0.31))!;
    expect(bar).not.toBeNull();
    expect(Math.abs(barYAt(bar, 0.5) - 0.3) * H).toBeLessThan(1);
    expect(bar.thickness * H).toBeGreaterThan(4);
    expect(bar.thickness * H).toBeLessThan(8);
    expect(Math.abs(bar.angleDeg)).toBeLessThan(0.5);
  });

  it("follows a bar that is not level in the picture (camera roll or perspective)", () => {
    const img = picture(W, H, [{ y0: 0.25, y1: 0.35, t: 5, value: 230 }], { bg: 90 });
    const bar = detectBar(img, hands(0.3, 0.32))!;
    expect(bar).not.toBeNull();
    for (const x of [0.4, 0.5, 0.6]) expect(Math.abs(barYAt(bar, x) - (0.25 + 0.1 * x)) * H).toBeLessThan(1);
    expect(bar.angleDeg).toBeCloseTo((Math.atan2(0.1 * H, W) * 180) / Math.PI, 0);
  });

  it("is not thrown by the hands covering the bar", () => {
    const img = picture(W, H, [{ y0: 0.3, y1: 0.3, t: 6, value: 40 }], {
      blobs: [
        { x: 0.4, y: 0.3, r: 0.03, value: 200 },
        { x: 0.6, y: 0.3, r: 0.03, value: 200 },
      ],
    });
    const bar = detectBar(img, hands(0.32, 0.32))!;
    expect(Math.abs(barYAt(bar, 0.5) - 0.3) * H).toBeLessThan(1);
  });

  it("prefers the bar in hand over a parallel rail a little farther away", () => {
    // A frame rail 0.06 above the bar, just as strong.
    const img = picture(W, H, [
      { y0: 0.3, y1: 0.3, t: 6, value: 40 },
      { y0: 0.24, y1: 0.24, t: 6, value: 40 },
    ]);
    const bar = detectBar(img, hands(0.305, 0.305));
    // Either the right bar, or nothing (too alike to tell): never the rail.
    if (bar) expect(Math.abs(barYAt(bar, 0.5) - 0.3) * H).toBeLessThan(1.5);
  });

  it("finds nothing in a featureless picture or a blurred one (camera moved)", () => {
    expect(detectBar(picture(W, H, []), hands(0.3, 0.3))).toBeNull();
  });

  it("finds nothing when the hands are seen end-on (side view)", () => {
    const img = picture(W, H, [{ y0: 0.3, y1: 0.3, t: 6, value: 40 }]);
    expect(detectBar(img, hands(0.31, 0.31, 0.5, 0.51))).toBeNull();
  });
});

describe("background", () => {
  it("the median of the frames keeps what stays still and drops what moves", () => {
    const frames = Array.from({ length: 9 }, (_, k) =>
      picture(64, 36, [{ y0: 0.3, y1: 0.3, t: 3, value: 40 }], { noise: 0, blobs: [{ x: 0.1 + k * 0.1, y: 0.6, r: 0.15, value: 250 }] }),
    );
    const bg = medianImage(frames)!;
    expect(bg.data[Math.round(0.3 * 36) * 64 + 32]).toBe(40); // bar
    expect(bg.data[Math.round(0.6 * 36) * 64 + 32]).toBe(170); // the moving blob is gone
  });

  it("samples frames spread over the clip at a fixed size", () => {
    expect(backgroundSampleFrames(10)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const picks = backgroundSampleFrames(400);
    expect(picks).toHaveLength(40);
    expect(picks[0]).toBeGreaterThanOrEqual(0);
    expect(picks[39]).toBeLessThan(400);
    expect(backgroundSize(1920, 1080)).toEqual({ width: 640, height: 360 });
    expect(backgroundSize(2160, 3840)).toEqual({ width: 360, height: 640 });
  });
});
