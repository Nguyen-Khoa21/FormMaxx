import { describe, expect, it } from "vitest";
import { path, shinLeanFor, squatFrame, type SquatPose } from "../test/synth";
import type { SquatConfig } from "./config";
import { analyzeClip } from "./analyzeClip";
import { SQUAT_FAULTS, SquatAnalyzer } from "./squat";
import type { AnalysisResult, VerdictStatus } from "./types";

type Extra = Omit<SquatPose, "knee"> | ((knee: number) => Omit<SquatPose, "knee">);

function run(knees: number[], extra: Extra = {}, cfg: Partial<SquatConfig> = {}) {
  const a = new SquatAnalyzer(cfg);
  let last: AnalysisResult | null = null;
  const phases = new Set<string>();
  knees.forEach((knee, i) => {
    const opts = typeof extra === "function" ? extra(knee) : extra;
    last = a.update(squatFrame({ knee, ...opts }, i * 33));
    phases.add(last.phase);
  });
  return { result: last! as AnalysisResult, phases };
}

const faultIds = (r: AnalysisResult, rep = 0) => r.history[rep]?.faults.map((f) => f.id) ?? [];
const status = (r: AnalysisResult, id: string, rep = 0): VerdictStatus | undefined =>
  r.history[rep]?.verdicts.find((v) => v.fault.id === id)?.status;
/** Stand still at the top for a while (long enough to judge lockout). */
const hold = (n = 30) => Array<number>(n).fill(175);

/** Knee angles where `null` = the athlete is hidden by someone passing in front. */
function runHidden(knees: (number | null)[], hidden = true) {
  const a = new SquatAnalyzer();
  let last: AnalysisResult | null = null;
  knees.forEach((knee, i) => {
    last = a.update(knee === null ? null : squatFrame({ knee }, i * 33), { hidden });
  });
  return last! as AnalysisResult;
}
const hideBelow = (keys: number[], below: number) => [...hold(10), ...path(keys)].map((k) => (k < below ? null : k));

describe("SquatAnalyzer", () => {
  it("counts a clean deep squat (hip below knee) with no faults", () => {
    const { result, phases } = run(path([175, 40, 175]));
    expect(result.reps).toBe(1);
    expect(result.partialReps).toBe(0);
    expect(result.view).toBe("side");
    expect(faultIds(result)).toEqual([]);
    expect(status(result, SQUAT_FAULTS.shallow.id)).toBe("pass");
    expect(status(result, SQUAT_FAULTS.torsoLean.id)).toBe("pass");
    expect(status(result, SQUAT_FAULTS.heelLift.id)).toBe("pass");
    expect([...phases]).toEqual(expect.arrayContaining(["TOP", "DESCENT", "BOTTOM", "ASCENT"]));
    expect(result.history[0].metrics.minKnee).toBeCloseTo(40, 0);
  });

  it("counts multiple reps", () => {
    const { result } = run(path([175, 40, 175, 45, 175, 35, 175]));
    expect(result.reps).toBe(3);
    expect(result.history).toHaveLength(3);
  });

  it("side view: hip above knee is shallow even at ~100° knee flexion", () => {
    // Old rule (knee ≤ 100° inner angle) would have passed this rep.
    const { result } = run(path([175, 80, 175]));
    expect(result.reps).toBe(1);
    expect(faultIds(result)).toContain(SQUAT_FAULTS.shallow.id);
  });

  it("flags a clearly shallow rep but still counts it", () => {
    const { result } = run(path([175, 115, 175]));
    expect(result.reps).toBe(1);
    expect(faultIds(result)).toContain(SQUAT_FAULTS.shallow.id);
  });

  it("hip right at knee height is uncertain, not a fault", () => {
    const { result } = run(path([175, 50, 175], 2));
    expect(status(result, SQUAT_FAULTS.shallow.id)).toBe("uncertain");
    expect(faultIds(result)).not.toContain(SQUAT_FAULTS.shallow.id);
  });

  it("front view falls back to knee flexion with a wide uncertainty band", () => {
    const deep = run(path([175, 40, 175]), { view: "front" }).result;
    expect(deep.view).toBe("front");
    expect(status(deep, SQUAT_FAULTS.shallow.id)).toBe("pass");
    const parallelish = run(path([175, 80, 175]), { view: "front" }).result; // 100° flexion
    expect(status(parallelish, SQUAT_FAULTS.shallow.id)).toBe("uncertain");
    const shallow = run(path([175, 115, 175]), { view: "front" }).result; // 65° flexion
    expect(status(shallow, SQUAT_FAULTS.shallow.id)).toBe("fail");
  });

  it("does not count a quarter squat (partial rep)", () => {
    const { result } = run(path([175, 140, 175]));
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(1);
    expect(result.history[0].counted).toBe(false);
  });

  it("ignores movement until the user first stands up", () => {
    const { result } = run(path([90, 175]));
    expect(result.reps).toBe(0);
    expect(result.phase).toBe("TOP");
  });

  it("a bounce at the bottom stays one rep", () => {
    const { result } = run(path([175, 40, 70, 40, 175]));
    expect(result.reps).toBe(1);
  });

  it("flags the torso leaning further forward than the shin", () => {
    const { result } = run(path([175, 40, 175]), (knee) => ({ lean: shinLeanFor(knee) + (knee < 140 ? 25 : 0) }));
    expect(faultIds(result)).toContain(SQUAT_FAULTS.torsoLean.id);
  });

  it("a forward torso that stays parallel to the shin is fine", () => {
    // ~40° of absolute lean at the bottom — the old 45° absolute rule was close to firing.
    const { result } = run(path([175, 40, 175]), (knee) => ({ lean: shinLeanFor(knee) + 3 }));
    expect(status(result, SQUAT_FAULTS.torsoLean.id)).toBe("pass");
  });

  it("low-bar allows more forward lean than high-bar", () => {
    const lean = (knee: number) => ({ lean: shinLeanFor(knee) + (knee < 140 ? 22 : 0) });
    const high = run(path([175, 40, 175]), lean, { barPosition: "high" }).result;
    const low = run(path([175, 40, 175]), lean, { barPosition: "low" }).result;
    expect(status(high, SQUAT_FAULTS.torsoLean.id)).toBe("fail");
    expect(status(low, SQUAT_FAULTS.torsoLean.id)).not.toBe("fail");
  });

  it("front view: flags a knee-caving screening sign (FPPA), never in side view", () => {
    const caving = (knee: number) => ({ view: "front" as const, valgus: knee < 130 ? 0.1 : 0 });
    const { result } = run(path([175, 40, 175]), caving);
    expect(result.view).toBe("front");
    expect(faultIds(result)).toContain(SQUAT_FAULTS.valgus.id);
    expect(result.history[0].faults.find((f) => f.id === SQUAT_FAULTS.valgus.id)?.severity).toBe("warn");

    const side = run(path([175, 40, 175])).result;
    expect(status(side, SQUAT_FAULTS.valgus.id)).toBe("not_applicable");
  });

  it("classifies the camera view from body yaw, unchanged by leaning into a deep squat", () => {
    const viewsAt = (yaw: number) => {
      const a = new SquatAnalyzer();
      return new Set(path([175, 40, 175]).map((knee, i) => a.update(squatFrame({ knee, yaw }, i * 33)).view));
    };
    expect([...viewsAt(15)]).toEqual(["front"]);
    expect([...viewsAt(45)]).toEqual(["oblique"]);
    expect([...viewsAt(75)]).toEqual(["side"]);
  });

  it("exactly side-on stays side even when shoulders and hips tilt to opposite sides of 90°", () => {
    // Found on EC3D: half the side-on squats were read as front — a shoulder
    // line at 89° and a hip line at 91° cancelled out.
    const frame = squatFrame({ knee: 175, yaw: 90 }, 0);
    const tilt = (l: number, r: number, dx: number) => {
      frame.world[l] = { ...frame.world[l], x: frame.world[l].x + dx };
      frame.world[r] = { ...frame.world[r], x: frame.world[r].x - dx };
    };
    tilt(11, 12, 0.01); // shoulders
    tilt(23, 24, -0.01); // hips
    const a = new SquatAnalyzer();
    expect(a.update(frame).view).toBe("side");
  });

  it("oblique (diagonal) view: left/right and knee-caving checks are not judged, depth still is", () => {
    const { result } = run(path([175, 40, 175]), (knee) => ({ yaw: 45, valgus: knee < 130 ? 0.1 : 0 }));
    expect(result.view).toBe("oblique");
    for (const f of [SQUAT_FAULTS.valgus, SQUAT_FAULTS.asymmetry]) {
      const v = result.history[0].verdicts.find((x) => x.fault.id === f.id);
      expect(v?.status).toBe("not_applicable");
      expect(v?.reason).toBe("wrong_view");
    }
    expect(result.liveFaults.map((f) => f.id)).not.toContain(SQUAT_FAULTS.valgus.id);
    expect(status(result, SQUAT_FAULTS.shallow.id)).toBe("pass");
  });

  it("does not flag valgus when knees track over the feet", () => {
    const { result } = run(path([175, 40, 175]), { view: "front" });
    expect(status(result, SQUAT_FAULTS.valgus.id)).toBe("pass");
  });

  it("front view: torso lean and heel lift are not judged", () => {
    const { result } = run(path([175, 40, 175]), { view: "front" });
    expect(status(result, SQUAT_FAULTS.torsoLean.id)).toBe("not_applicable");
    expect(status(result, SQUAT_FAULTS.heelLift.id)).toBe("not_applicable");
  });

  it("flags heels lifting", () => {
    const knees = [...hold(4), ...path([175, 40, 175])];
    const { result } = run(knees, (knee) => ({ heelLift: knee < 120 ? 0.06 : 0 }));
    expect(faultIds(result)).toContain(SQUAT_FAULTS.heelLift.id);
  });

  it("flags not standing up fully between reps (lockout)", () => {
    const { result } = run(path([175, 40, 157, 40, 175]));
    expect(result.reps).toBe(2);
    // history[1] = first rep: it only came back up to 157°.
    expect(faultIds(result, 1)).toContain(SQUAT_FAULTS.noLockout.id);
  });

  it("judges lockout after holding the top position", () => {
    const { result } = run([...path([175, 40, 175]), ...hold()]);
    expect(status(result, SQUAT_FAULTS.noLockout.id)).toBe("pass");
  });

  it("lockout is not judged until the user stays at the top", () => {
    const { result } = run(path([175, 40, 175]));
    expect(status(result, SQUAT_FAULTS.noLockout.id)).toBeUndefined();
  });

  it("every verdict carries a confidence between 0 and 1", () => {
    const { result } = run([...path([175, 40, 175]), ...hold()]);
    for (const v of result.history[0].verdicts) {
      expect(v.confidence).toBeGreaterThanOrEqual(0);
      expect(v.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("reports lost tracking when legs are not visible", () => {
    const a = new SquatAnalyzer();
    const r = a.update(null);
    expect(r.tracking).toBe(false);
    expect(r.trackingMessage).toBeTruthy();
  });

  it("reset() clears counts", () => {
    const a = new SquatAnalyzer();
    path([175, 40, 175]).forEach((k, i) => a.update(squatFrame({ knee: k }, i * 33)));
    a.reset();
    const r = a.update(squatFrame({ knee: 175 }, 9999));
    expect(r.reps).toBe(0);
    expect(r.history).toEqual([]);
  });

  describe("someone passes in front during a rep", () => {
    it("bottom hidden: the rep still counts, depth is uncertain (not a fault)", () => {
      const result = runHidden(hideBelow([175, 40, 175], 135));
      expect(result.reps).toBe(1);
      const depth = result.history[0].verdicts.find((v) => v.fault.id === SQUAT_FAULTS.shallow.id)!;
      expect(depth.status).toBe("uncertain");
      expect(depth.reason).toBe("occluded");
      expect(result.history[0].metrics.bottomHidden).toBe(1);
    });

    it("bottom hidden after a seen deep-ish descent: counted, shallow not blamed", () => {
      const result = runHidden(hideBelow([175, 40, 175], 105));
      expect(result.reps).toBe(1);
      expect(faultIds(result)).not.toContain(SQUAT_FAULTS.shallow.id);
    });

    it("hidden while barely bent: stays a partial rep", () => {
      const result = runHidden([...hold(10), 170, 160, 150, 143, null, null, null, 143, 150, 160, 170, 175]);
      expect(result.reps).toBe(0);
      expect(result.partialReps).toBe(1);
    });

    it("the whole rep hidden (from standing to standing): nothing to count", () => {
      const result = runHidden(hideBelow([175, 40, 175], 150));
      expect(result.reps + result.partialReps).toBe(0);
    });

    it("bottom missing for another reason: stays a partial rep", () => {
      const result = runHidden(hideBelow([175, 40, 175], 135), false);
      expect(result.reps).toBe(0);
    });

    it("hidden while standing: no rep", () => {
      const result = runHidden([...hold(10), null, null, null, ...hold(10)]);
      expect(result.reps + result.partialReps).toBe(0);
    });
  });

  it("a clip that ends while standing up still counts the rep; one that ends going down does not", () => {
    const frames = (knees: number[]) => knees.map((knee, i) => squatFrame({ knee }, i * 33));
    const up = analyzeClip(new SquatAnalyzer(), frames([...path([175, 40, 175]), ...path([175, 40, 130])]));
    expect(up.reps).toBe(2);
    expect(up.history[0].verdicts.find((v) => v.fault.id === SQUAT_FAULTS.noLockout.id)?.status).not.toBe("fail");
    const down = analyzeClip(new SquatAnalyzer(), frames([...path([175, 40, 175]), ...path([175, 60])]));
    expect(down.reps).toBe(1);
    expect(down.partialReps).toBe(0);
  });

  describe("poses from a 3D body model (SAM 3D Body): side-on checks from any angle", () => {
    const clip = (knees: number[], extra: Extra, bodyModel: boolean) =>
      analyzeClip(
        new SquatAnalyzer(),
        knees.map((knee, i) => squatFrame({ knee, ...(typeof extra === "function" ? extra(knee) : extra) }, i * 33)),
        undefined,
        { bodyModel },
      );
    const verdictOf = (r: { history: AnalysisResult["history"] }, id: string) =>
      r.history.flatMap((h) => h.verdicts).filter((v) => v.fault.id === id);

    it("front and diagonal views: depth is hip vs knee on the 3D joints", () => {
      for (const extra of [{ view: "front" as const }, { yaw: 45 }]) {
        // ~100° flexion with the hip still above the knee: shallow by the hip-vs-knee rule.
        const shallow = clip(path([175, 80, 175]), extra, true);
        expect(shallow.reps).toBe(1);
        expect(verdictOf(shallow, SQUAT_FAULTS.shallow.id)[0].status).toBe("fail");
        // MediaPipe's guessed depth: knee flexion fallback, too close to call.
        expect(verdictOf(clip(path([175, 80, 175]), extra, false), SQUAT_FAULTS.shallow.id)[0].status).toBe("uncertain");
        expect(verdictOf(clip(path([175, 40, 175]), extra, true), SQUAT_FAULTS.shallow.id)[0].status).toBe("pass");
      }
    });

    it("front and diagonal views: torso lean is judged", () => {
      const lean = (extra: Extra) => (knee: number) => ({ ...(extra as object), lean: shinLeanFor(knee) + (knee < 140 ? 25 : 0) });
      for (const extra of [{ view: "front" as const }, { yaw: 45 }]) {
        expect(verdictOf(clip(path([175, 40, 175]), lean(extra), true), SQUAT_FAULTS.torsoLean.id)[0].status).toBe("fail");
        expect(verdictOf(clip(path([175, 40, 175]), extra, true), SQUAT_FAULTS.torsoLean.id)[0].status).toBe("pass");
        expect(verdictOf(clip(path([175, 40, 175]), lean(extra), false), SQUAT_FAULTS.torsoLean.id)[0].status).toBe("not_applicable");
      }
    });

    it("front view: lockout is judged", () => {
      const knees = [...path([175, 40, 157, 40, 175]), ...hold()];
      const statuses = (bodyModel: boolean) => verdictOf(clip(knees, { view: "front" }, bodyModel), SQUAT_FAULTS.noLockout.id).map((v) => v.status);
      expect(statuses(true)).toContain("fail");
      expect(statuses(true)).toContain("pass");
      expect(new Set(statuses(false))).toEqual(new Set(["not_applicable"]));
    });

    it("heel lift and knee caving keep their own views", () => {
      const r = clip(path([175, 40, 175]), { yaw: 45 }, true);
      expect(verdictOf(r, SQUAT_FAULTS.heelLift.id)[0].status).toBe("not_applicable");
      expect(verdictOf(r, SQUAT_FAULTS.valgus.id)[0].status).toBe("not_applicable");
    });
  });
});
