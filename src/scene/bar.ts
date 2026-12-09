/**
 * Find the pull-up bar in the picture, without the user marking it.
 *
 * The bar does not move while the athlete does: the per-pixel median of frames
 * spread over the clip (`medianImage`) keeps the bar and the background and
 * mostly wipes out the moving body. On that image the bar is a straight band
 * with an edge on each side, passing through both hands while they hang.
 * `detectBar` searches the straight bands near the hands and keeps the
 * strongest one, if it clearly stands out; otherwise it returns null and the
 * caller keeps guessing the bar from the hands.
 *
 * All positions given and returned are normalized image coordinates
 * (x, y in 0..1 of the width / height, y down), like the pose landmarks.
 */

export interface GrayImage {
  width: number;
  height: number;
  /** Row-major, one byte per pixel. */
  data: Uint8Array;
}

export interface P2 {
  x: number;
  y: number;
}

export interface BarLine {
  /** Two points on the bar's centre line (left, right), normalized image coordinates. */
  a: P2;
  b: P2;
  /** Bar thickness in units of image height. */
  thickness: number;
  /** Slope of the bar in the picture, degrees (y down: positive = right end lower). */
  angleDeg: number;
  /** Mean edge strength of the bar's two sides (grey levels per pixel). */
  contrast: number;
  /** How much the bar stands out from the next best band (best / runner-up score). */
  distinctness: number;
}

/** Where the hands hang from the bar (median over the hanging frames). */
export interface HandsOnBar {
  left: P2;
  right: P2;
  /** Forearm length in units of image height: sets the scale of the search. */
  forearm: number;
}

export const BAR_CONFIG = {
  /** Search the bar's centre this many forearm lengths above / below each hand's grip point. */
  searchForearms: 0.5,
  /** Bar thickness range, forearm lengths (a ~3 cm bar on a ~26 cm forearm ≈ 0.12). */
  minThicknessForearms: 0.04,
  maxThicknessForearms: 0.3,
  /** Steepest bar considered (camera roll and perspective), degrees. */
  maxAngleDeg: 20,
  /** Look along the bar this far beyond each hand, in hand spans (distance between the hands)... */
  beyondHandsSpans: 0.75,
  /** ...and at least this many forearm lengths (a narrow grip still has bar on both sides). */
  beyondHandsForearms: 1,
  /** Skip this many forearm lengths around each hand: the hand covers the bar there. */
  handHalfForearms: 0.25,
  /**
   * The hands hold the bar: a band is weighted down the farther its centre is from
   * the grip points, by exp(−½(d/σ)²) with σ this many forearm lengths. Keeps a
   * parallel rail or the gap between two bars from winning over the bar in hand.
   */
  gripSigmaForearms: 0.25,
  /** At least this much bar length (forearm lengths) must be seen in total. */
  minLengthForearms: 0.6,
  /** Hands closer than this (forearm lengths, along x) are seen end-on (side view): no bar to follow. */
  minSpanForearms: 0.5,
  /** Accept the bar only if both edges are at least this strong (grey levels per pixel)... */
  minContrast: 6,
  /** ...and it beats every other band at least this much. */
  minDistinctness: 1.25,
};
export type BarConfig = typeof BAR_CONFIG;

/** How the still background is sampled: frames spread over the clip, scaled so the long side is this many pixels. */
export const BACKGROUND = { frames: 40, longSide: 640 };

/** Size of the background image for a video of this size (aspect kept, long side `BACKGROUND.longSide`). */
export function backgroundSize(videoWidth: number, videoHeight: number): { width: number; height: number } {
  const k = BACKGROUND.longSide / Math.max(videoWidth, videoHeight, 1);
  return { width: Math.max(16, Math.round(videoWidth * k)), height: Math.max(16, Math.round(videoHeight * k)) };
}

/** Frame indices to sample for the background: `count` spread evenly over the clip. */
export function backgroundSampleFrames(total: number, count = BACKGROUND.frames): number[] {
  if (total <= count) return Array.from({ length: total }, (_, i) => i);
  return Array.from({ length: count }, (_, k) => Math.round(((k + 0.5) * total) / count - 0.5));
}

/** Per-pixel median of same-sized frames (the moving body fades, still things stay). */
export function medianImage(frames: GrayImage[]): GrayImage | null {
  if (!frames.length) return null;
  const { width, height } = frames[0];
  const same = frames.filter((f) => f.width === width && f.height === height);
  const n = same.length;
  const out = new Uint8Array(width * height);
  const hist = new Uint16Array(256);
  const half = Math.floor((n - 1) / 2);
  for (let p = 0; p < width * height; p++) {
    hist.fill(0);
    for (let k = 0; k < n; k++) hist[same[k].data[p]]++;
    let acc = 0;
    let v = 0;
    for (; v < 256; v++) {
      acc += hist[v];
      if (acc > half) break;
    }
    out[p] = v;
  }
  return { width, height, data: out };
}

/** Vertical and horizontal intensity gradients of a 3×3-smoothed image (Sobel). */
function gradients(img: GrayImage): { gx: Float32Array; gy: Float32Array } {
  const { width: W, height: H, data } = img;
  const gx = new Float32Array(W * H);
  const gy = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const tl = data[i - W - 1], t = data[i - W], tr = data[i - W + 1];
      const l = data[i - 1], r = data[i + 1];
      const bl = data[i + W - 1], b = data[i + W], br = data[i + W + 1];
      gx[i] = (tr + 2 * r + br - tl - 2 * l - bl) / 8;
      gy[i] = (bl + 2 * b + br - tl - 2 * t - tr) / 8;
    }
  }
  return { gx, gy };
}

/**
 * The bar through the hands, or null if no straight band near them clearly
 * stands out (no bar in view, camera moved, side view, or several look-alikes).
 */
export function detectBar(img: GrayImage, hands: HandsOnBar, cfg: BarConfig = BAR_CONFIG): BarLine | null {
  const { width: W, height: H } = img;
  let L = { x: hands.left.x * W, y: hands.left.y * H };
  let R = { x: hands.right.x * W, y: hands.right.y * H };
  if (L.x > R.x) [L, R] = [R, L];
  const F = hands.forearm * H;
  const span = R.x - L.x;
  if (!(F > 2) || span < cfg.minSpanForearms * F) return null;

  const { gx, gy } = gradients(img);
  const reach = Math.max(2, Math.round(cfg.searchForearms * F));
  const n = 2 * reach + 1; // candidate heights at each hand, 1 px apart
  const yA0 = Math.round(L.y) - reach;
  const yB0 = Math.round(R.y) - reach;
  const ext = Math.max(cfg.beyondHandsSpans * span, cfg.beyondHandsForearms * F);
  const hand = cfg.handHalfForearms * F;
  const xs: number[] = [];
  const seg: number[] = []; // 0 = left of both hands, 1 = between them, 2 = right of both
  for (let x = Math.max(1, Math.ceil(L.x - ext)); x <= Math.min(W - 2, Math.floor(R.x + ext)); x++) {
    if (Math.abs(x - L.x) < hand || Math.abs(x - R.x) < hand) continue;
    xs.push(x);
    seg.push(x < L.x ? 0 : x < R.x ? 1 : 2);
  }
  const maxSlope = Math.tan((cfg.maxAngleDeg * Math.PI) / 180);

  // Signed mean edge strength across each candidate line, per segment.
  // A line is (yA at the left hand, yB at the right hand).
  const E = new Float32Array(n * n * 3);
  const C = new Uint16Array(n * n * 3);
  for (let ia = 0; ia < n; ia++) {
    for (let ib = 0; ib < n; ib++) {
      const yA = yA0 + ia;
      const slope = (yB0 + ib - yA) / span;
      if (Math.abs(slope) > maxSlope) continue;
      const norm = 1 / Math.sqrt(1 + slope * slope); // unit normal (−slope, 1)·norm points down
      const base = (ia * n + ib) * 3;
      for (let k = 0; k < xs.length; k++) {
        const x = xs[k];
        const y = yA + slope * (x - L.x);
        const y0 = Math.floor(y);
        if (y0 < 1 || y0 >= H - 2) continue;
        const f = y - y0;
        const i0 = y0 * W + x;
        const i1 = i0 + W;
        const gxv = gx[i0] * (1 - f) + gx[i1] * f;
        const gyv = gy[i0] * (1 - f) + gy[i1] * f;
        E[base + seg[k]] += (gyv - slope * gxv) * norm;
        C[base + seg[k]]++;
      }
      for (let s = 0; s < 3; s++) if (C[base + s]) E[base + s] /= C[base + s];
    }
  }

  // A bar: two parallel lines t px apart whose edges have opposite signs (dark band on light, or the reverse).
  const tMin = Math.max(2, Math.round(cfg.minThicknessForearms * F));
  const tMax = Math.max(tMin + 1, Math.round(cfg.maxThicknessForearms * F));
  const minLen = cfg.minLengthForearms * F;
  const minSegLen = 0.2 * F;
  const sigma = cfg.gripSigmaForearms * F;
  type Cand = { ia: number; ib: number; t: number; score: number; contrast: number };
  const cands: Cand[] = [];
  for (let ia = 0; ia < n; ia++) {
    for (let ib = 0; ib < n; ib++) {
      const top = (ia * n + ib) * 3;
      if (!C[top] && !C[top + 1] && !C[top + 2]) continue;
      let best: Cand | null = null;
      for (let t = tMin; t <= tMax && ia + t < n && ib + t < n; t++) {
        const bot = ((ia + t) * n + ib + t) * 3;
        let sum = 0;
        let len = 0;
        for (let s = 0; s < 3; s++) {
          const c = Math.min(C[top + s], C[bot + s]);
          if (c < minSegLen) continue;
          const e1 = E[top + s];
          const e2 = E[bot + s];
          // Opposite signs; the weaker edge is what the segment shows of a bar. Segments disagreeing count as 0.
          if (e1 * e2 < 0) sum += c * Math.min(Math.abs(e1), Math.abs(e2));
          len += c;
        }
        if (len < minLen) continue;
        const contrast = sum / len;
        const dA = ia + t / 2 - reach + (Math.round(L.y) - L.y);
        const dB = ib + t / 2 - reach + (Math.round(R.y) - R.y);
        const d = (Math.abs(dA) + Math.abs(dB)) / 2 / sigma;
        const score = contrast * Math.exp(-0.5 * d * d);
        if (!best || score > best.score) best = { ia, ib, t, score, contrast };
      }
      if (best) cands.push(best);
    }
  }
  if (!cands.length) return null;
  cands.sort((p, q) => q.score - p.score);
  const top = cands[0];
  const centre = (c: Cand) => [yA0 + c.ia + c.t / 2, yB0 + c.ib + c.t / 2];
  const [cA, cB] = centre(top);
  // Runner-up: the best band that is not the same bar (its centre clearly elsewhere at either hand).
  const apart = Math.max(top.t, 0.1 * F);
  const rival = cands.find((c) => {
    const [a, b] = centre(c);
    return Math.abs(a - cA) > apart || Math.abs(b - cB) > apart;
  });
  const distinctness = rival && rival.score > 0 ? top.score / rival.score : Infinity;
  if (top.contrast < cfg.minContrast || distinctness < cfg.minDistinctness) return null;

  const slope = (cB - cA) / span;
  return {
    a: { x: L.x / W, y: cA / H },
    b: { x: R.x / W, y: cB / H },
    thickness: (top.t / Math.sqrt(1 + slope * slope)) / H,
    angleDeg: (Math.atan(slope) * 180) / Math.PI,
    contrast: top.contrast,
    distinctness,
  };
}

/** Height of the bar's centre line (image y) at image x. */
export const barYAt = (bar: Pick<BarLine, "a" | "b">, x: number): number =>
  bar.b.x === bar.a.x ? (bar.a.y + bar.b.y) / 2 : bar.a.y + ((x - bar.a.x) * (bar.b.y - bar.a.y)) / (bar.b.x - bar.a.x);
