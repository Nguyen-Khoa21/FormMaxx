import { describe, expect, it } from "vitest";
import { pullupFrame } from "../test/synth";
import { levelFrame } from "./calibrate";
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
