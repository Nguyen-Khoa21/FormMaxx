import { describe, expect, it } from "vitest";
import { LM } from "../pose/landmarks";
import { pullupFrame } from "../test/synth";
import { BAR_VIEW_CONFIG, barYawFromImage, correctDepth, elbowPath, fuseBarView, gripAxis } from "./barView";

const DEG = Math.PI / 180;

/** A horizontal bar `height` m above a level pinhole camera, `dist` m away, turned by `yaw` (+ = right end farther), as the picture shows it. */
function barInPicture(yaw: number, aspect: number, height = 0.8, dist = 3, fovDeg = BAR_VIEW_CONFIG.cameraFovDeg) {
  const f = Math.max(aspect, 1) / 2 / Math.tan((fovDeg / 2) * DEG);
  const project = (s: number) => {
    const X = s * Math.cos(yaw * DEG), Z = dist + s * Math.sin(yaw * DEG), Y = -height;
    return { x: (aspect / 2 + (f * X) / Z) / aspect, y: 0.5 + (f * Y) / Z };
  };
  return { a: project(-0.6), b: project(0.6), mid: project(0) };
}

describe("bar yaw from its tilt in the picture", () => {
  for (const aspect of [16 / 9, 9 / 16]) {
    for (const yaw of [0, 20, -35, 50]) {
      it(`aspect ${aspect.toFixed(2)}, yaw ${yaw}°`, () => {
        const bar = barInPicture(yaw, aspect);
        expect(barYawFromImage(bar, bar.mid, aspect)).toBeCloseTo(yaw, 3);
      });
    }
  }

  it("a bar seen below the camera works too", () => {
    const bar = barInPicture(30, 16 / 9, -0.8);
    expect(barYawFromImage(bar, bar.mid, 16 / 9)).toBeCloseTo(30, 3);
  });

  it("a bar at the camera's height (near the horizon) cannot tell its direction", () => {
    const bar = barInPicture(30, 16 / 9, 0.1);
    expect(barYawFromImage(bar, bar.mid, 16 / 9)).toBeNaN();
  });
});

describe("bar direction from the hands, and the near arm", () => {
  const pairsAt = (yaw: number) =>
    Array.from({ length: 10 }, (_, i) => {
      const f = pullupFrame({ elbow: 175, yaw }, i * 33);
      return { left: f.world[LM.LEFT_WRIST], right: f.world[LM.RIGHT_WRIST] };
    });

  it("turned 45° (left hand farther): yaw +45, right arm nearer", () => {
    const grip = gripAxis(pairsAt(45));
    expect(grip?.yawDeg).toBeCloseTo(45, 5);
    const v = fuseBarView({ imageYawDeg: NaN, grip, bodyModel: true, leftRightImageX: { left: 0.6, right: 0.4 } });
    expect(v?.source).toBe("grips");
    expect(v?.rough).toBe(false);
    expect(v?.nearSide).toBe("right");
  });

  it("square-on: no near arm", () => {
    const v = fuseBarView({ imageYawDeg: NaN, grip: gripAxis(pairsAt(0)), bodyModel: true, leftRightImageX: null });
    expect(v?.yawDeg).toBeCloseTo(0, 5);
    expect(v?.nearSide).toBeNull();
  });

  it("MediaPipe prefers the bar seen in the picture; without it, its own hand depth (rough)", () => {
    const grip = gripAxis(pairsAt(10));
    const hands = { left: 0.6, right: 0.4 };
    const withBar = fuseBarView({ imageYawDeg: -30, grip, bodyModel: false, leftRightImageX: hands });
    expect(withBar?.source).toBe("image");
    expect(withBar?.yawDeg).toBe(-30);
    // Image-right end nearer; the left hand is on the right of the picture → left arm nearer.
    expect(withBar?.nearSide).toBe("left");
    const without = fuseBarView({ imageYawDeg: NaN, grip, bodyModel: false, leftRightImageX: hands });
    expect(without?.source).toBe("grips");
    expect(without?.rough).toBe(true);
  });

  it("a 3D body model keeps its own hands over the picture", () => {
    const v = fuseBarView({ imageYawDeg: -30, grip: gripAxis(pairsAt(20)), bodyModel: true, leftRightImageX: { left: 0.6, right: 0.4 } });
    expect(v?.source).toBe("grips");
    expect(v?.yawDeg).toBeCloseTo(20, 5);
  });
});

describe("MediaPipe depth from the bar's direction", () => {
  it("gives flattened hands and shoulders back the depth the bar implies", () => {
    const truth = pullupFrame({ elbow: 90, yaw: 40 }, 0).world;
    // MediaPipe-like: depth squashed to a third.
    const flat = truth.map((l) => ({ ...l, z: l.z / 3 }));
    const axis = { x: Math.cos(40 * DEG), z: Math.sin(40 * DEG) };
    const fixed = correctDepth(flat, { axis });
    for (const [l, r] of [
      [LM.LEFT_WRIST, LM.RIGHT_WRIST],
      [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER],
    ]) {
      expect(fixed[l].z - fixed[r].z).toBeCloseTo(truth[l].z - truth[r].z, 6);
      expect(fixed[l].z + fixed[r].z).toBeCloseTo(flat[l].z + flat[r].z, 6); // mean depth kept
    }
    expect(fixed[LM.LEFT_HIP]).toEqual(flat[LM.LEFT_HIP]);
  });
});

describe("elbow path in the bar's frame", () => {
  it("an even pull reads the same for both arms from any angle", () => {
    for (const yaw of [0, 30, 60]) {
      const w = pullupFrame({ elbow: 90, yaw }, 0).world;
      const axis = { x: Math.cos(yaw * DEG), z: Math.sin(yaw * DEG) };
      const p = elbowPath(w, axis);
      expect(p.left.out).toBeCloseTo(p.right.out, 6);
      expect(p.left.fore).toBeCloseTo(p.right.fore, 6);
    }
  });

  it("an elbow pushed out along the bar reads as flared on that arm only", () => {
    const yaw = 45;
    const w = pullupFrame({ elbow: 90, yaw }, 0).world;
    const axis = { x: Math.cos(yaw * DEG), z: Math.sin(yaw * DEG) };
    // Move the left elbow 8 cm further out along the bar (towards the left).
    const e = w[LM.LEFT_ELBOW];
    w[LM.LEFT_ELBOW] = { ...e, x: e.x + 0.08 * axis.x, z: e.z + 0.08 * axis.z };
    const p = elbowPath(w, axis);
    expect(p.left.out).toBeGreaterThan(0.2);
    expect(p.right.out).toBeCloseTo(0, 6);
  });
});
