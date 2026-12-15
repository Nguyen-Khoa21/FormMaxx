import { describe, expect, it } from "vitest";
import { pullupFrame } from "../test/synth";
import { estimateRollFromLevel, levelFrame, levelPoint, tiltFromHorizontal } from "./calibrate";
import { LM } from "../pose/landmarks";

describe("levelFrame", () => {
  it("turns the model's chin with the rest of the picture", () => {
    const f = pullupFrame({ elbow: 90, modelChin: true }, 0);
    const level = levelFrame(f, 10);
    // The chin keeps its place relative to the nose: same distance, turned by the same angle.
    const rel = (g: typeof f) => ({ x: (g.chin!.x - g.image[LM.NOSE].x) * g.aspect, y: g.chin!.y - g.image[LM.NOSE].y });
    const a = rel(f);
    const b = rel(level);
    expect(Math.hypot(b.x, b.y)).toBeCloseTo(Math.hypot(a.x, a.y), 6);
    expect(Math.abs(Math.atan2(b.y, b.x) - Math.atan2(a.y, a.x)) * (180 / Math.PI)).toBeCloseTo(10, 4);
    expect(level.chin!.visibility).toBe(f.chin!.visibility);
    expect(levelFrame(pullupFrame({ elbow: 90 }, 0), 10).chin).toBeUndefined();
  });
});

describe("roll from a level segment", () => {
  it("has the same sign as levelFrame's roll and ignores the order of the ends", () => {
    // The right end lower = the picture turned clockwise = positive roll.
    expect(tiltFromHorizontal({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.6 }, 1)).toBeCloseTo((Math.atan2(0.1, 0.6) * 180) / Math.PI, 6);
    expect(tiltFromHorizontal({ x: 0.8, y: 0.6 }, { x: 0.2, y: 0.5 }, 1)).toBeCloseTo((Math.atan2(0.1, 0.6) * 180) / Math.PI, 6);
    expect(tiltFromHorizontal({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, 1)).toBeCloseTo(0, 6);
    expect(tiltFromHorizontal({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 1)).toBeNaN();
  });

  it("levelling by the estimate puts the segment back level", () => {
    const f = pullupFrame({ elbow: 90 }, 0);
    const a = { x: 0.3, y: 0.5 };
    const b = { x: 0.6, y: 0.55 };
    const roll = estimateRollFromLevel(Array.from({ length: 12 }, () => f), () => ({ a, b }));
    expect(roll.frames).toBe(12);
    expect(roll.rollDeg).toBeCloseTo((Math.atan2(0.05, 0.3) * 180) / Math.PI, 6);
    const la = levelPoint(a, roll.rollDeg, 1);
    const lb = levelPoint(b, roll.rollDeg, 1);
    expect(lb.y - la.y).toBeCloseTo(0, 6);
  });

  it("leaves a level or wildly tilted floor line alone", () => {
    const f = pullupFrame({ elbow: 90 }, 0);
    const frames = Array.from({ length: 12 }, () => f);
    const flat = estimateRollFromLevel(frames, () => ({ a: { x: 0.2, y: 0.5 }, b: { x: 0.8, y: 0.51 } }));
    expect(flat.rollDeg).toBe(0);
    const steep = estimateRollFromLevel(frames, () => ({ a: { x: 0.2, y: 0.5 }, b: { x: 0.8, y: 0.8 } }));
    expect(steep.rollDeg).toBe(0);
    expect(steep.measuredDeg).toBeGreaterThan(12);
    expect(estimateRollFromLevel(frames.slice(0, 5), () => ({ a: { x: 0.2, y: 0.5 }, b: { x: 0.8, y: 0.55 } })).frames).toBe(5);
  });
});
