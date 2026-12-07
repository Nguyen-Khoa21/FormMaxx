import { describe, expect, it } from "vitest";
import { angleFromVertical, imageDistance, jointAngle } from "./angles";
import { OneEuroFilter } from "./smoothing";

const p = (x: number, y: number, z = 0) => ({ x, y, z });

describe("jointAngle", () => {
  it("returns 180 for a straight line", () => {
    expect(jointAngle(p(0, 0), p(0, 1), p(0, 2))).toBeCloseTo(180);
  });
  it("returns 90 for a right angle", () => {
    expect(jointAngle(p(1, 0), p(0, 0), p(0, 1))).toBeCloseTo(90);
  });
  it("works in 3D", () => {
    expect(jointAngle(p(1, 0, 0), p(0, 0, 0), p(0, 0, 1))).toBeCloseTo(90);
    expect(jointAngle(p(1, 0, 0), p(0, 0, 0), p(1, 0, 1))).toBeCloseTo(45);
  });
  it("returns NaN for degenerate input", () => {
    expect(jointAngle(p(0, 0), p(0, 0), p(1, 1))).toBeNaN();
  });
});

describe("angleFromVertical (y-down)", () => {
  it("is 0 when top is straight above bottom", () => {
    expect(angleFromVertical(p(0, 1), p(0, 0))).toBeCloseTo(0);
  });
  it("is 45 for a 45° lean", () => {
    expect(angleFromVertical(p(0, 1), p(1, 0))).toBeCloseTo(45);
  });
  it("is 90 when horizontal", () => {
    expect(angleFromVertical(p(0, 0), p(1, 0))).toBeCloseTo(90);
  });
});

describe("imageDistance", () => {
  it("corrects x by aspect ratio", () => {
    expect(imageDistance(p(0, 0), p(0.5, 0), 2)).toBeCloseTo(1);
  });
});

describe("OneEuroFilter", () => {
  it("passes a constant signal through unchanged", () => {
    const f = new OneEuroFilter();
    let out = 0;
    for (let i = 0; i < 20; i++) out = f.filter(5, i * 33);
    expect(out).toBeCloseTo(5);
  });
  it("reduces jitter", () => {
    const f = new OneEuroFilter(1, 0);
    const outs: number[] = [];
    for (let i = 0; i < 60; i++) outs.push(f.filter(i % 2 === 0 ? 1 : -1, i * 33));
    const tail = outs.slice(30);
    expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(1);
  });
});
