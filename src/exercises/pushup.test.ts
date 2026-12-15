import { describe, expect, it } from "vitest";
import type { PoseFrame } from "../pose/types";
import { path, pushupFrame, rollCamera, seededRandom, withNoise, type PushupPose } from "../test/synth";
import { analyzeClip } from "./analyzeClip";
import type { PushupConfig } from "./config";
import { PUSHUP_FAULTS, PushupAnalyzer } from "./pushup";
import type { AnalysisResult, ClipScene, RepRecord, VerdictReason, VerdictStatus } from "./types";

type Pose = Omit<PushupPose, "elbow">;
type Extra = Pose | ((elbow: number, i: number) => Pose);

const TOP = 175;
const hold = (n = 25) => Array<number>(n).fill(TOP);
/** `reps` push-ups down to `bottom`, holding the top before, between and after. */
const reps = (bottom: number, n = 1) => {
  const e = hold(10);
  for (let r = 0; r < n; r++) e.push(...path([TOP, bottom, TOP]).slice(1), ...hold());
  return e;
};

function frames(elbows: number[], extra: Extra = {}, disturb: (f: PoseFrame, i: number) => PoseFrame = (f) => f) {
  return elbows.map((elbow, i) => disturb(pushupFrame({ elbow, ...(typeof extra === "function" ? extra(elbow, i) : extra) }, i * 33), i));
}

function clip(elbows: number[], extra: Extra = {}, cfg: Partial<PushupConfig> = {}, scene?: ClipScene, disturb?: (f: PoseFrame, i: number) => PoseFrame) {
  return analyzeClip(new PushupAnalyzer(cfg), frames(elbows, extra, disturb), undefined, scene);
}

const verdict = (rep: RepRecord | undefined, id: string) => rep?.verdicts.find((v) => v.fault.id === id);
const status = (rep: RepRecord | undefined, id: string): VerdictStatus | undefined => verdict(rep, id)?.status;
const reason = (rep: RepRecord | undefined, id: string): VerdictReason | undefined => verdict(rep, id)?.reason;
const F = PUSHUP_FAULTS;

describe("PushupAnalyzer — counting", () => {
  it("counts a clean push-up to below 90° with no faults", () => {
    const r = clip(reps(80));
    expect(r.reps).toBe(1);
    expect(r.partialReps).toBe(0);
    expect(r.context.view).toBe("side");
    const rep = r.history[0];
    expect(rep.faults).toEqual([]);
    for (const f of [F.shallow, F.noLockout, F.hipSag, F.hipPike, F.head, F.hipLag]) expect(status(rep, f.id)).toBe("pass");
    expect(status(rep, F.asymmetry.id)).toBe("not_applicable");
    expect(new Set(r.perFrame.map((x) => x.phase))).toEqual(new Set(["TOP", "DESCENT", "BOTTOM", "ASCENT"]));
    expect(rep.metrics.minElbow).toBeCloseTo(80, 0);
  });

  it("counts several reps", () => {
    const r = clip(reps(80, 4));
    expect(r.reps).toBe(4);
    expect(r.history.every((h) => h.faults.length === 0)).toBe(true);
  });

  it("counts frame by frame too (live, no prepare)", () => {
    const a = new PushupAnalyzer();
    let last: AnalysisResult | null = null;
    frames(reps(80, 2)).forEach((f) => (last = a.update(f)));
    expect(last!.reps).toBe(2);
    expect(last!.view).toBe("side");
  });

  it("a bob that barely bends the elbows is a partial rep", () => {
    const r = clip(reps(135));
    expect(r.reps).toBe(0);
    expect(r.partialReps).toBe(1);
  });

  it("elbows reading bent while the shoulders stay up is no rep (pose noise)", () => {
    // World says the elbows bend to 100°, but the picture shows the body not moving.
    const still = pushupFrame({ elbow: TOP }, 0);
    const r = clip(reps(100), {}, {}, undefined, (f) => ({ ...f, image: still.image }));
    expect(r.reps + r.partialReps).toBe(0);
  });

  it("a slightly shallow rep still counts, and is flagged", () => {
    const r = clip(reps(105));
    expect(r.reps).toBe(1);
    expect(status(r.history[0], F.shallow.id)).toBe("fail");
    expect(r.history[0].faults.map((f) => f.id)).toContain(F.shallow.id);
  });

  it("clip ends on the way up: the rep counts, lockout can't be judged", () => {
    const e = [...hold(10), ...path([TOP, 80, 125])];
    const r = clip(e);
    expect(r.reps).toBe(1);
    expect(status(r.history[0], F.noLockout.id)).toBe("uncertain");
  });
});

describe("PushupAnalyzer — depth", () => {
  it("elbow90 side-on: the upper arm vs the hand→toe line decides", () => {
    expect(status(clip(reps(80)).history[0], F.shallow.id)).toBe("pass"); // upper arm 10° below parallel
    expect(status(clip(reps(92)).history[0], F.shallow.id)).toBe("uncertain"); // 2° above
    expect(status(clip(reps(105)).history[0], F.shallow.id)).toBe("fail"); // 15° above
  });

  it("elbow90 from the front: elbow flexion is the fallback", () => {
    expect(status(clip(reps(70), { view: "front" }).history[0], F.shallow.id)).toBe("pass");
    expect(status(clip(reps(92), { view: "front" }).history[0], F.shallow.id)).toBe("uncertain");
    expect(status(clip(reps(110), { view: "front" }).history[0], F.shallow.id)).toBe("fail");
  });

  it("incline uses elbow flexion (the hand→toe line rises with the bench)", () => {
    const r = clip(reps(70), { variant: "incline" }, { variant: "incline" });
    expect(r.reps).toBe(1);
    expect(status(r.history[0], F.shallow.id)).toBe("pass");
    expect(verdict(r.history[0], F.shallow.id)!.threshold).toBe(90); // elbow flexion, not the upper-arm angle
    expect(status(clip(reps(110), { variant: "incline" }, { variant: "incline" }).history[0], F.shallow.id)).toBe("fail");
  });

  it("chest mode: the shoulders must come down near the hands", () => {
    const chest = { depth: "chest" as const };
    expect(status(clip(reps(80), {}, chest).history[0], F.shallow.id)).toBe("fail"); // 90° is not chest-deep
    expect(status(clip(reps(40), {}, chest).history[0], F.shallow.id)).toBe("pass");
    expect(status(clip(reps(80), { view: "front" }, chest).history[0], F.shallow.id)).toBe("not_applicable");
  });
});

describe("PushupAnalyzer — lockout", () => {
  const softTop = 152; // 28° short of straight
  const bentTopBetween = [...hold(10), ...path([TOP, 80, softTop]).slice(1), ...Array<number>(25).fill(softTop), ...path([softTop, 80, TOP]).slice(1), ...hold()];

  it("arms not straightened between reps: a fault on that rep only", () => {
    const r = clip(bentTopBetween); // history is newest first
    expect(r.reps).toBe(2);
    expect(status(r.history[1], F.noLockout.id)).toBe("fail");
    expect(status(r.history[0], F.noLockout.id)).toBe("pass");
  });

  it("MediaPipe never reading straight arms all set: not blamed (uncertain)", () => {
    const e = [...Array<number>(10).fill(softTop), ...path([softTop, 80, softTop]).slice(1), ...Array<number>(25).fill(softTop)];
    const r = clip(e);
    expect(r.reps).toBe(1);
    expect(status(r.history[0], F.noLockout.id)).toBe("uncertain");
    // A 3D body model does read straight arms: there it is the athlete.
    expect(status(clip(e, {}, {}, { bodyModel: true }).history[0], F.noLockout.id)).toBe("fail");
  });
});

describe("PushupAnalyzer — body line", () => {
  it("sagging hips fail, a straight body passes", () => {
    const sag = clip(reps(80), { hipBend: 20 }).history[0];
    expect(status(sag, F.hipSag.id)).toBe("fail");
    expect(status(sag, F.hipPike.id)).toBe("pass");
    expect(sag.metrics.maxHipSag).toBeGreaterThan(0.2);
    expect(status(clip(reps(80), { hipBend: 9 }).history[0], F.hipSag.id)).toBe("uncertain");
  });

  it("piked hips are a warning, not a sag", () => {
    const pike = clip(reps(80), { hipBend: -30 }).history[0];
    expect(status(pike, F.hipPike.id)).toBe("fail");
    expect(status(pike, F.hipSag.id)).toBe("pass");
  });

  it("on the knees the line runs shoulder→knee", () => {
    const knee = { variant: "knee" as const };
    const clean = clip(reps(80), knee, knee).history[0];
    expect(clean.faults).toEqual([]);
    expect(status(clip(reps(80), { ...knee, hipBend: 20 }, knee).history[0], F.hipSag.id)).toBe("fail");
  });

  it("not judged from the front (MediaPipe)", () => {
    const rep = clip(reps(80), { view: "front", hipBend: 20, head: 40 }).history[0];
    for (const f of [F.hipSag, F.hipPike, F.head, F.hipLag]) expect(status(rep, f.id)).toBe("not_applicable");
  });

  it("hips not seen: uncertain, not pass", () => {
    const hideHips = (f: PoseFrame) => ({ ...f, image: f.image.map((l, i) => (i === 23 || i === 24 ? { ...l, visibility: 0.1 } : l)) });
    const rep = clip(reps(80), { hipBend: 20 }, {}, undefined, hideHips).history[0];
    expect(status(rep, F.hipSag.id)).toBe("uncertain");
    expect(reason(rep, F.hipSag.id)).toBe("occluded");
  });

  it("hips left behind on the way up (worm) is hip lag; a steady sag is not", () => {
    const e = reps(80);
    const bottomAt = e.indexOf(80);
    const worm = clip(e, (elbow, i) => ({ hipBend: i > bottomAt && elbow < 120 ? 15 : 0 })).history[0];
    expect(status(worm, F.hipLag.id)).toBe("fail");
    const steady = clip(e, { hipBend: 15 }).history[0];
    expect(status(steady, F.hipLag.id)).toBe("pass");
    expect(status(steady, F.hipSag.id)).toBe("fail");
  });
});

describe("PushupAnalyzer — head", () => {
  it("dropped or craned head is flagged, neutral passes", () => {
    expect(status(clip(reps(80), { head: 0 }).history[0], F.head.id)).toBe("pass");
    expect(status(clip(reps(80), { head: 45 }).history[0], F.head.id)).toBe("fail");
    expect(status(clip(reps(80), { head: -45 }).history[0], F.head.id)).toBe("fail");
    expect(status(clip(reps(80), { head: 25 }).history[0], F.head.id)).toBe("uncertain");
  });

  it("ears not seen: uncertain", () => {
    const rep = clip(reps(80), { head: 45, earVis: 0.1 }).history[0];
    expect(status(rep, F.head.id)).toBe("uncertain");
    expect(reason(rep, F.head.id)).toBe("occluded");
  });
});

describe("PushupAnalyzer — left/right", () => {
  // The right arm lags: up to 40° straighter at the bottom, even at the top.
  const lagging = (elbow: number): Pose => ({ view: "front", elbowR: Math.min(180, elbow + (TOP - elbow) * 0.4) });

  it("front view: an arm lagging behind is flagged", () => {
    const rep = clip(reps(80), lagging).history[0];
    expect(status(rep, F.asymmetry.id)).toBe("fail");
    expect(status(clip(reps(80), { view: "front" }).history[0], F.asymmetry.id)).toBe("pass");
  });

  it("a steady difference the model reads at the top is not asymmetry", () => {
    const rep = clip(reps(80), (e) => ({ view: "front", elbowR: e - 12 })).history[0];
    expect(status(rep, F.asymmetry.id)).toBe("pass");
    // ...unless it is so big the arms can't be compared at all.
    const odd = clip(reps(80), (e) => ({ view: "front", elbowR: e - 35 })).history[0];
    expect(status(odd, F.asymmetry.id)).toBe("uncertain");
    expect(reason(odd, F.asymmetry.id)).toBe("low_quality");
  });

  it("one arm hidden through the rep: uncertain", () => {
    const e = reps(80);
    const rep = clip(e, (elbow) => ({ ...lagging(elbow), rightArmVis: elbow < 150 ? 0.1 : 0.99 })).history[0];
    expect(status(rep, F.asymmetry.id)).toBe("uncertain");
    expect(reason(rep, F.asymmetry.id)).toBe("occluded");
  });

  it("side-on with MediaPipe: not judged", () => {
    expect(status(clip(reps(80), (e) => ({ elbowR: Math.min(180, e + (TOP - e) * 0.4) })).history[0], F.asymmetry.id)).toBe("not_applicable");
  });
});

describe("PushupAnalyzer — 3D body model, any angle", () => {
  it("from a diagonal: body line and arms judged with the 3D model, not with MediaPipe", () => {
    const pose = (e: number): Pose => ({ yaw: 45, hipBend: 20, elbowR: Math.min(180, e + (TOP - e) * 0.5) });
    const mp = clip(reps(80), pose);
    expect(mp.context.view).toBe("oblique");
    expect(status(mp.history[0], F.hipSag.id)).toBe("not_applicable");
    expect(status(mp.history[0], F.asymmetry.id)).toBe("not_applicable");
    const model = clip(reps(80), pose, {}, { bodyModel: true });
    expect(status(model.history[0], F.hipSag.id)).toBe("fail");
    expect(status(model.history[0], F.asymmetry.id)).toBe("fail");
  });

  it("a clean push-up passes from every angle", () => {
    for (const yaw of [0, 30, 60, 90]) {
      const rep = clip(reps(80), { yaw }, {}, { bodyModel: true }).history[0];
      expect(rep.faults, `yaw ${yaw}`).toEqual([]);
      expect(status(rep, F.hipSag.id), `yaw ${yaw}`).toBe("pass");
      expect(status(rep, F.shallow.id), `yaw ${yaw}`).toBe("pass");
    }
  });

  it("side-on, the far arm is not compared", () => {
    expect(status(clip(reps(80), { yaw: 90 }, {}, { bodyModel: true }).history[0], F.asymmetry.id)).toBe("not_applicable");
  });
});

describe("PushupAnalyzer — variant check", () => {
  const warn = (pose: Pose, variant: PushupConfig["variant"]) => clip(reps(80), pose, { variant }).context.variantWarning;

  it("no warning when the pose matches the picked variant", () => {
    expect(warn({}, "standard")).toBeUndefined();
    expect(warn({ variant: "knee" }, "knee")).toBeUndefined();
    expect(warn({ variant: "incline" }, "incline")).toBeUndefined();
  });

  it("warns about knees down, toes, a bench, or no bench", () => {
    expect(warn({ variant: "knee" }, "standard")).toMatch(/chống gối/i);
    expect(warn({}, "knee")).toMatch(/Tiêu chuẩn/);
    expect(warn({ variant: "incline" }, "standard")).toMatch(/ghế/);
    expect(warn({}, "incline")).toMatch(/trên sàn/);
  });

  it("2D from the front: no guess", () => {
    expect(warn({ variant: "knee", view: "front" }, "standard")).toBeUndefined();
  });

  it("3D model from a diagonal still sees the knees down", () => {
    expect(clip(reps(80), { variant: "knee", yaw: 45 }, { variant: "standard" }, { bodyModel: true }).context.variantWarning).toMatch(/chống gối/i);
  });
});

describe("PushupAnalyzer — real-world disturbances", () => {
  it("a rolled camera is levelled from the floor line and changes no verdict", () => {
    for (const pose of [{}, { hipBend: 20 }, { head: 45 }] as Pose[]) {
      const straight = clip(reps(80, 2), pose);
      const rolled = clip(reps(80, 2), pose, {}, undefined, (f) => rollCamera(f, 8));
      // ~1° short: the wrist joint sits a little above the toes, so the floor line is not quite level.
      expect(Math.abs(rolled.context.rollDeg - 8)).toBeLessThan(1.5);
      expect(rolled.reps).toBe(straight.reps);
      expect(rolled.history.map((h) => h.verdicts.map((v) => v.status))).toEqual(straight.history.map((h) => h.verdicts.map((v) => v.status)));
    }
  });

  it("pose jitter: still counts every rep and does not invent body-line faults", () => {
    for (const seed of [1, 2, 3]) {
      const rnd = seededRandom(seed);
      const r = clip(reps(80, 5), {}, {}, undefined, (f) => withNoise(f, 0.008, rnd));
      expect(r.reps, `seed ${seed}`).toBe(5);
      for (const rep of r.history) {
        for (const f of [F.hipSag, F.hipPike, F.head, F.hipLag, F.shallow]) expect(status(rep, f.id), `seed ${seed} ${f.id}`).not.toBe("fail");
      }
    }
  });

  it("bottom hidden by someone passing: counted, depth uncertain", () => {
    const a = new PushupAnalyzer();
    let last: AnalysisResult | null = null;
    reps(80).forEach((e, i) => {
      last = e < 110 ? a.update(null, { hidden: true }) : a.update(pushupFrame({ elbow: e }, i * 33));
    });
    expect(last!.reps).toBe(1);
    expect(status(last!.history[0], F.shallow.id)).toBe("uncertain");
  });

  it("shows sagging hips live, during the rep", () => {
    const r = clip(reps(80), { hipBend: 25 });
    expect(r.perFrame.some((x) => x.liveFaults.some((f) => f.id === F.hipSag.id))).toBe(true);
  });
});
