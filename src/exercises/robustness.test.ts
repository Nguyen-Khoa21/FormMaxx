/**
 * Real footage is not the clean geometry of the other tests: pose models jitter,
 * phones stand a little crooked, and 3D models can lack face points. These tests
 * run the analyzers on such input and check that verdicts don't change with it.
 * (Each was written against a bug found that way: see the comments.)
 */
import { describe, expect, it } from "vitest";
import { LM } from "../pose/landmarks";
import type { PoseFrame } from "../pose/types";
import { path, pullupFrame, rollCamera, seededRandom, squatFrame, withNoise, type PullupPose, type SquatPose } from "../test/synth";
import { analyzeClip } from "./analyzeClip";
import { bodyYaw, ViewTracker } from "./common";
import { PULLUP_FAULTS, PullupAnalyzer } from "./pullup";
import { SQUAT_FAULTS, SquatAnalyzer } from "./squat";
import type { RepRecord, VerdictStatus } from "./types";

const statusOf = (rep: RepRecord | undefined, id: string): VerdictStatus | undefined => rep?.verdicts.find((v) => v.fault.id === id)?.status;

/** Count verdict statuses per fault over many reps. */
function tally(reps: RepRecord[]) {
  const out: Record<string, Partial<Record<VerdictStatus, number>>> = {};
  for (const rep of reps) for (const v of rep.verdicts) (out[v.fault.id] ??= {})[v.status] = (out[v.fault.id][v.status] ?? 0) + 1;
  return out;
}

/** Five reps down to `minKnee`, standing still in between. */
const squatKnees = (minKnee: number, reps = 5) => {
  const k = Array<number>(15).fill(178);
  for (let r = 0; r < reps; r++) k.push(...path([178, minKnee, 178], 4), ...Array<number>(25).fill(178));
  return k;
};
const squatClip = (knees: number[], pose: Omit<SquatPose, "knee"> = {}, disturb: (f: PoseFrame) => PoseFrame = (f) => f) =>
  knees.map((knee, i) => disturb(squatFrame({ knee, ...pose }, i * 33)));

const pullupElbows = (top: number, reps = 1) => {
  const e = Array<number>(15).fill(175);
  for (let r = 0; r < reps; r++) e.push(...path([175, top, 175], 5), ...Array<number>(25).fill(175));
  return e;
};
const pullupClip = (elbows: number[], pose: Omit<PullupPose, "elbow"> = {}, disturb: (f: PoseFrame) => PoseFrame = (f) => f) =>
  elbows.map((elbow, i) => disturb(pullupFrame({ elbow, ...pose }, i * 33)));

describe("camera view from body yaw", () => {
  // Bug: the shoulder and hip lines were added as vectors, flipped by the sign of their sideways
  // offset — which is ~0 side-on, so 1 mm of noise could cancel them out and read "front".
  it("side-on stays side-on when shoulders and hips jitter by a millimetre", () => {
    const f = squatFrame({ knee: 178, view: "side" }, 0);
    const nudge = (dxShoulder: number, dxHip: number): PoseFrame => ({
      ...f,
      world: f.world.map((l, i) => (i === LM.LEFT_SHOULDER ? { ...l, x: l.x + dxShoulder } : i === LM.LEFT_HIP ? { ...l, x: l.x + dxHip } : l)),
    });
    for (const [s, h] of [
      [0.001, -0.001],
      [-0.001, 0.001],
      [0.001, 0.001],
      [-0.002, 0.002],
    ])
      expect(bodyYaw(nudge(s, h))).toBeGreaterThan(85);
  });

  it("a whole side-on clip with jitter is classified side, frame by frame", () => {
    const rnd = seededRandom(42);
    const tracker = new ViewTracker(30, 55);
    const views = new Set(squatClip(squatKnees(40, 2), {}, (f) => withNoise(f, 0.01, rnd)).map((f) => tracker.update(f)));
    expect([...views]).toEqual(["side"]);
  });

  it("front and diagonal views still read as such", () => {
    expect(bodyYaw(squatFrame({ knee: 178, view: "front" }, 0))).toBeLessThan(5);
    expect(bodyYaw(squatFrame({ knee: 178, yaw: 45 }, 0))).toBeCloseTo(45, 0);
  });
});

describe("squat on noisy poses", () => {
  // Before the yaw fix: 0.5 cm of jitter made 18% of these deep, clean reps "too shallow"
  // and left torso / heel / lockout unjudged ("not applicable") on ~75% of reps.
  it("side view, ~1 cm jitter: clean deep reps stay clean and every side-view check is judged", () => {
    const reps: RepRecord[] = [];
    let counted = 0;
    let partial = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = seededRandom(seed * 7919);
      const out = analyzeClip(new SquatAnalyzer(), squatClip(squatKnees(35), { view: "side" }, (f) => withNoise(f, 0.01, rnd)));
      expect(out.context.view).toBe("side");
      counted += out.reps;
      partial += out.partialReps;
      reps.push(...out.history);
    }
    expect(counted).toBe(100);
    expect(partial).toBe(0);
    const t = tally(reps);
    expect(t[SQUAT_FAULTS.shallow.id].pass ?? 0).toBeGreaterThanOrEqual(98);
    for (const f of [SQUAT_FAULTS.torsoLean, SQUAT_FAULTS.heelLift, SQUAT_FAULTS.noLockout]) {
      expect(t[f.id].not_applicable ?? 0).toBe(0);
      expect(t[f.id].fail ?? 0).toBe(0);
    }
  });

  it("front view, ~0.5 cm jitter: no knee-caving or asymmetry flag on straight knees", () => {
    const reps: RepRecord[] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = seededRandom(seed * 31);
      reps.push(...analyzeClip(new SquatAnalyzer(), squatClip(squatKnees(35), { view: "front" }, (f) => withNoise(f, 0.005, rnd))).history);
    }
    const t = tally(reps);
    expect(t[SQUAT_FAULTS.valgus.id].fail ?? 0).toBe(0);
    expect(t[SQUAT_FAULTS.asymmetry.id].fail ?? 0).toBe(0);
  });
});

describe("squat filmed with a rolled camera", () => {
  // Depth is hip vs knee height in the image: a 2° roll moved it by about the whole
  // uncertainty band, flipping pass ↔ fail on reps near parallel.
  const depthAt = (minKnee: number, roll: number) => {
    const out = analyzeClip(new SquatAnalyzer(), squatClip(squatKnees(minKnee, 2), {}, (f) => rollCamera(f, roll)));
    return { out, rep: out.history[out.history.length - 1] };
  };

  it("finds the roll from the standing frames and levels the frames before judging depth", () => {
    for (const minKnee of [44, 48, 52]) {
      const level = depthAt(minKnee, 0);
      expect(level.out.context.rollDeg).toBe(0);
      for (const roll of [-8, -5, -3, 3, 5, 8]) {
        const { out, rep } = depthAt(minKnee, roll);
        expect(out.context.rollDeg).toBeCloseTo(roll, 0);
        expect(statusOf(rep, SQUAT_FAULTS.shallow.id)).toBe(statusOf(level.rep, SQUAT_FAULTS.shallow.id));
        expect(Math.abs(rep.metrics.hipBelowKnee - level.rep.metrics.hipBelowKnee)).toBeLessThan(0.003);
      }
    }
  });

  it("leaves a tilt of a degree or two alone (that much is posture, not the camera)", () => {
    const { out } = depthAt(40, 1.5);
    expect(out.context.rollDeg).toBe(0);
    expect(out.context.measuredRollDeg).toBeCloseTo(1.5, 0);
  });
});

describe("squat at different frame rates", () => {
  // "Held for 3 frames" meant 200 ms at 15 fps and 25 ms at 120 fps: the clip's frame
  // rate now sets how many frames a per-rep extreme must be held.
  const kneeAt = (tMs: number) => {
    const cycle = 3500; // 1 s standing, 1.25 s down, 1.25 s up
    const c = tMs % cycle;
    if (c < 1000) return 178;
    const p = c < 2250 ? (c - 1000) / 1250 : 1 - (c - 2250) / 1250;
    return 178 - (178 - 40) * (0.5 - 0.5 * Math.cos(Math.PI * p));
  };
  const clipAt = (fps: number) => {
    const dt = 1000 / fps;
    return Array.from({ length: Math.floor((3 * 3500 + 1500) / dt) }, (_, i) => squatFrame({ knee: kneeAt((i + 0.5) * dt) }, (i + 0.5) * dt));
  };

  it("15, 30, 60 and 120 fps give the same reps and verdicts", () => {
    const results = [15, 30, 60, 120].map((fps) => analyzeClip(new SquatAnalyzer(), clipAt(fps)));
    for (const r of results) {
      expect(r.reps).toBe(3);
      expect(r.partialReps).toBe(0);
    }
    const verdicts = (r: (typeof results)[number]) => r.history.map((rep) => rep.verdicts.map((v) => `${v.fault.id}:${v.status}`).sort());
    for (const r of results.slice(1)) expect(verdicts(r)).toEqual(verdicts(results[0]));
  });
});

describe("pull-up chin over bar", () => {
  // Before: the bar was the wrists (~7 cm below the real bar), the chin one nose→mouth
  // distance below the mouth (too high), and SAM 3D Body poses (no mouth) used the ears as
  // the chin (~10 cm too high) — which also gated whether a pull could start at all.
  const runTop = (top: number, pose: Omit<PullupPose, "elbow"> = {}) => {
    const out = analyzeClip(new PullupAnalyzer(), pullupClip(pullupElbows(top), pose));
    return { out, chin: statusOf(out.history[0], PULLUP_FAULTS.chinNotOver.id), above: out.history[0]?.metrics.chinAboveBar };
  };
  const tops = [30, 40, 50, 55, 60, 65, 70, 80, 90];

  it("3D poses without mouth points never turn a fail into a pass (or back)", () => {
    for (const top of tops) {
      const mp = runTop(top);
      const sam = runTop(top, { noMouth: true });
      const opposite = (a?: VerdictStatus, b?: VerdictStatus) => (a === "pass" && b === "fail") || (a === "fail" && b === "pass");
      expect(opposite(mp.chin, sam.chin)).toBe(false);
      expect(Math.abs(sam.above - mp.above)).toBeLessThan(0.01);
    }
  });

  it("a pull starts the same way with or without mouth points", () => {
    for (const top of [30, 40, 45]) {
      expect(runTop(top, { noMouth: true }).out.reps).toBe(1);
      expect(runTop(top).out.reps).toBe(1);
    }
    expect(runTop(90, { noMouth: true }).out.partialReps).toBe(1);
  });

  it("a chin given by the pose model is used as is: precise from behind, no rough-chin doubt", () => {
    for (const top of tops) {
      const model = runTop(top, { noMouth: true, modelChin: true });
      expect(model.out.perFrame.at(-1)!.debug.chinSource).toBe("model");
      // The synthetic chin is where the mouth estimate puts it: same reading as a visible face.
      expect(Math.abs(model.above - runTop(top).above)).toBeLessThan(0.003);
    }
    const conf = (pose: Omit<PullupPose, "elbow">) =>
      runTop(30, pose).out.history[0].verdicts.find((v) => v.fault.id === PULLUP_FAULTS.chinNotOver.id)!.confidence;
    expect(conf({ noMouth: true, modelChin: true })).toBeCloseTo(conf({}));
    // The ears-only guess is softened towards 0.5 ("can't tell"); the model chin is not.
    expect(Math.abs(conf({ noMouth: true }) - 0.5)).toBeLessThan(Math.abs(conf({}) - 0.5));
  });

  it("the bar from the knuckles and from wrist + forearm agree within a centimetre", () => {
    for (const top of tops) expect(Math.abs(runTop(top, { noKnuckles: true }).above - runTop(top).above)).toBeLessThan(0.005);
  });

  it("a clear full rep passes and a half rep fails, either way the bar and chin are found", () => {
    for (const pose of [{}, { noMouth: true }, { noKnuckles: true }, { noMouth: true, noKnuckles: true }]) {
      expect(runTop(30, pose).chin).toBe("pass");
      expect(runTop(80, pose).chin).toBe("fail");
    }
  });

  it("~0.5 cm jitter: every rep counted, chin over bar still passes", () => {
    const reps: RepRecord[] = [];
    let counted = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = seededRandom(seed * 104729);
      const out = analyzeClip(new PullupAnalyzer(), pullupClip(pullupElbows(35, 5), {}, (f) => withNoise(f, 0.005, rnd)));
      counted += out.reps;
      reps.push(...out.history);
    }
    expect(counted).toBeGreaterThanOrEqual(100);
    expect(counted).toBeLessThanOrEqual(102);
    expect(tally(reps)[PULLUP_FAULTS.chinNotOver.id].fail ?? 0).toBe(0);
  });

  it("a rolled camera is levelled from the dead hang", () => {
    const level = runTop(40);
    for (const roll of [-6, 4]) {
      const out = analyzeClip(new PullupAnalyzer(), pullupClip(pullupElbows(40), {}, (f) => rollCamera(f, roll)));
      expect(out.context.rollDeg).toBeCloseTo(roll, 0);
      expect(Math.abs(out.history[0].metrics.chinAboveBar - level.above)).toBeLessThan(0.003);
    }
  });
});
