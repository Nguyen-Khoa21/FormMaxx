import type { Landmark, PoseFrame } from "../pose/types";

/**
 * One Euro Filter (Casiez et al., 2012): low lag when moving fast,
 * strong smoothing when still. Standard for pose jitter.
 */
export class OneEuroFilter {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(
    private minCutoff = 1.0,
    private beta = 0.02,
    private dCutoff = 1.0,
  ) {}

  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(x: number, tMs: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.tPrev = tMs;
      return x;
    }
    const dt = Math.max((tMs - this.tPrev) / 1000, 1e-3);
    const dx = (x - this.xPrev) / dt;
    const aD = OneEuroFilter.alpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = OneEuroFilter.alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = tMs;
    return xHat;
  }

  reset() {
    this.xPrev = null;
    this.tPrev = null;
    this.dxPrev = 0;
  }
}

export interface SmootherSettings {
  minCutoff: number;
  beta: number;
}

/** Applies a One Euro filter to x/y/z of every landmark in a pose frame. */
export class PoseSmoother {
  private image: OneEuroFilter[][] = [];
  private world: OneEuroFilter[][] = [];

  constructor(private settings: SmootherSettings = { minCutoff: 1.2, beta: 0.05 }) {}

  private smoothSet(points: Landmark[], filters: OneEuroFilter[][], t: number): Landmark[] {
    return points.map((p, i) => {
      if (!filters[i]) {
        filters[i] = [0, 1, 2].map(() => new OneEuroFilter(this.settings.minCutoff, this.settings.beta));
      }
      const [fx, fy, fz] = filters[i];
      return { x: fx.filter(p.x, t), y: fy.filter(p.y, t), z: fz.filter(p.z, t), visibility: p.visibility };
    });
  }

  apply(frame: PoseFrame): PoseFrame {
    return {
      ...frame,
      image: this.smoothSet(frame.image, this.image, frame.timestamp),
      world: this.smoothSet(frame.world, this.world, frame.timestamp),
    };
  }

  reset() {
    this.image = [];
    this.world = [];
  }
}
