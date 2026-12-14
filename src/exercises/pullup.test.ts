import { describe, expect, it } from "vitest";
import { barBackground, path, pullupFrame, type PullupPose } from "../test/synth";
import type { PullupConfig } from "./config";
import { analyzeClip } from "./analyzeClip";
import { PULLUP_FAULTS, PullupAnalyzer } from "./pullup";
import type { AnalysisResult, VerdictStatus } from "./types";
import type { PoseFrame } from "../pose/types";
import { LM } from "../pose/landmarks";

const LM_LEFT = { shoulder: LM.LEFT_SHOULDER, elbow: LM.LEFT_ELBOW, wrist: LM.LEFT_WRIST };

function run(elbows: number[], extra: (elbow: number, i: number) => Omit<PullupPose, "elbow"> = () => ({}), cfg: Partial<PullupConfig> = {}) {
  const a = new PullupAnalyzer(cfg);
  let last: AnalysisResult | null = null;
  const phases = new Set<string>();
  elbows.forEach((elbow, i) => {
    last = a.update(pullupFrame({ elbow, ...extra(elbow, i) }, i * 33));
    phases.add(last.phase);
  });
  return { result: last! as AnalysisResult, phases };
}

const faultsOf = (r: AnalysisResult, repFromEnd = 0) => r.history[repFromEnd]?.faults.map((f) => f.id) ?? [];
const status = (r: AnalysisResult, id: string, rep = 0): VerdictStatus | undefined =>
  r.history[rep]?.verdicts.find((v) => v.fault.id === id)?.status;
const side = () => ({ view: "side" as const });
/** Standing under the bar, hands down by the sides, elbows bent to `elbow`. */
function standing(elbow: number, t: number) {
  const f = pullupFrame({ elbow: 175 }, t);
  const { world: w, image: im } = f;
  // Image = world · scale + offset (synth's orthographic projection).
  const scale = (im[11].x - im[12].x) / (w[11].x - w[12].x);
  const ox = im[11].x - w[11].x * scale;
  const oy = im[11].y - w[11].y * scale;
  const bend = ((180 - elbow) * Math.PI) / 180;
  for (const [s, e, wr, dir] of [
    [11, 13, 15, 1],
    [12, 14, 16, -1],
  ] as const) {
    const el = { x: w[s].x, y: w[s].y + 0.28, z: 0 };
    const wrist = { x: el.x + dir * 0.25 * Math.sin(bend), y: el.y + 0.25 * Math.cos(bend), z: 0 };
    for (const [i, p] of [
      [e, el],
      [wr, wrist],
    ] as const) {
      w[i] = { ...w[i], ...p };
      im[i] = { ...im[i], x: ox + p.x * scale, y: oy + p.y * scale };
    }
  }
  return f;
}

/** Dead hang long enough to judge lockout. */
const hang = (n = 30) => Array<number>(n).fill(175);

/** Elbow angles where `null` = the athlete is hidden by someone passing in front (`hidden: false` = just not detected). */
function runHidden(elbows: (number | null)[], hidden = true) {
  const a = new PullupAnalyzer();
  let last: AnalysisResult | null = null;
  elbows.forEach((elbow, i) => {
    last = a.update(elbow === null ? null : pullupFrame({ elbow }, i * 33), { hidden });
  });
  return last! as AnalysisResult;
}
/** One rep with the frames where the elbow is below `below` hidden. */
const hideBelow = (keys: number[], below: number) => [...hang(10), ...path(keys)].map((e) => (e < below ? null : e));

describe("PullupAnalyzer", () => {
  it("counts a strict rep from dead hang to chin over bar", () => {
    const { result, phases } = run(path([175, 45, 175]));
    expect(result.reps).toBe(1);
    expect(result.partialReps).toBe(0);
    expect(faultsOf(result)).toEqual([]);
    expect(status(result, PULLUP_FAULTS.chinNotOver.id)).toBe("pass");
    expect([...phases]).toEqual(expect.arrayContaining(["HANG", "PULL", "TOP", "LOWER"]));
  });

  it("counts several reps", () => {
    const { result } = run(path([175, 45, 175, 40, 175, 50, 175]));
    expect(result.reps).toBe(3);
  });

  it("counts reps filmed from the side", () => {
    const { result } = run(path([175, 45, 175, 40, 175]), side);
    expect(result.view).toBe("side");
    expect(result.reps).toBe(2);
    expect(faultsOf(result)).toEqual([]);
  });

  it("a half rep (chin never over bar) is partial and flagged", () => {
    const { result } = run(path([175, 90, 175]));
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(1);
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.chinNotOver.id);
  });

  it("a chin level with the bar (within the measurement error) counts the rep, chin uncertain", () => {
    // Elbow 60° puts the chin 0.002 below the knuckle line in this synthetic pose.
    const { result } = run([...hang(), ...path([175, 60, 175]), ...hang()]);
    expect(result.reps).toBe(1);
    expect(result.partialReps).toBe(0);
    expect(status(result, PULLUP_FAULTS.chinNotOver.id)).toBe("uncertain");
  });

  it("a chin clearly below the bar is a partial rep with the chin fault", () => {
    // Elbow 72° leaves the chin ~0.025 below the bar: beyond the 0.015 band.
    const { result } = run([...hang(), ...path([175, 72, 175]), ...hang()]);
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(1);
    expect(status(result, PULLUP_FAULTS.chinNotOver.id)).toBe("fail");
  });

  describe("bar found in the picture", () => {
    // Elbow 60° puts the chin at image y ≈ 0.182, level with the knuckles (0.180) the bar is guessed from.
    const rep = () => [...hang(), ...path([175, 60, 175]), ...hang()].map((elbow, i) => pullupFrame({ elbow }, i * 33));

    it("judges the chin against the bar seen, not the hands", () => {
      const res = analyzeClip(new PullupAnalyzer(), rep(), undefined, { background: barBackground(0.21) });
      expect(res.context.bar).not.toBeNull();
      expect(res.context.bar!.a.y).toBeCloseTo(0.21, 2);
      expect(res.perFrame[0].debug.barSource).toBe("image");
      expect(res.reps).toBe(1);
      const v = res.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.chinNotOver.id)!;
      expect(v.status).toBe("pass"); // clearly above the bar seen, where the hands alone said "level"
      expect(v.measured).toBeGreaterThan(0.015);
    });

    it("a bar seen higher than the hands suggest makes the same pull a partial rep", () => {
      const res = analyzeClip(new PullupAnalyzer(), rep(), undefined, { background: barBackground(0.16) });
      expect(res.reps).toBe(0);
      expect(res.partialReps).toBe(1);
      expect(res.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.chinNotOver.id)?.status).toBe("fail");
    });

    it("no bar in the picture: falls back to the hands", () => {
      const blank = barBackground(0.2);
      blank.data.fill(170);
      const res = analyzeClip(new PullupAnalyzer(), rep(), undefined, { background: blank });
      expect(res.context.bar).toBeNull();
      expect(res.perFrame[0].debug.barSource).not.toBe("image");
      expect(res.reps).toBe(1);
    });
  });

  it("chin judged against a bar guessed from the wrists has softened confidence", () => {
    const { result } = run(path([175, 90, 175]));
    const v = result.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.chinNotOver.id)!;
    expect(v.status).toBe("fail");
    expect(v.confidence).toBeLessThan(0.95);
    expect(v.confidence).toBeGreaterThan(0.5);
  });

  it("flags not locking out between reps", () => {
    const { result } = run(path([175, 45, 125, 45, 175]));
    expect(result.reps).toBe(2);
    // history[0] = latest rep, history[1] = first rep (the one without lockout)
    expect(faultsOf(result, 1)).toContain(PULLUP_FAULTS.noLockout.id);
    expect(faultsOf(result, 0)).not.toContain(PULLUP_FAULTS.noLockout.id);
  });

  it("judges lockout from the dead hang after the last rep", () => {
    const { result } = run([...path([175, 45, 175]), ...hang()]);
    expect(status(result, PULLUP_FAULTS.noLockout.id)).toBe("pass");
  });

  it("lockout is uncertain when the bar hides the wrists", () => {
    const { result } = run([...path([175, 45, 175]), ...hang()], (e) => ({ wristVis: e > 150 ? 0.6 : 0.99 }));
    const v = result.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.noLockout.id);
    expect(v?.status).toBe("uncertain");
    expect(v?.reason).toBe("occluded");
  });

  it("strict mode, side view: flags kipping (knees driven up)", () => {
    const { result } = run(path([175, 45, 175]), (e) => ({ view: "side", kneeRaise: e < 120 ? 60 : 0 }));
    expect(result.reps).toBe(1);
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.kip.id);
  });

  it("strict mode, side view: flags swinging", () => {
    const { result } = run(path([175, 45, 175]), (_e, i) => ({ view: "side", hipZ: Math.sin(i / 2) * 0.25 }));
    expect(faultsOf(result)).toContain(PULLUP_FAULTS.swing.id);
  });

  it("kipping mode does not judge kip or swing", () => {
    const { result } = run(
      path([175, 45, 175]),
      (e, i) => ({ view: "side", kneeRaise: e < 120 ? 60 : 0, hipZ: Math.sin(i / 2) * 0.25 }),
      { mode: "kipping" },
    );
    expect(faultsOf(result)).toEqual([]);
    expect(status(result, PULLUP_FAULTS.kip.id)).toBe("not_applicable");
    expect(status(result, PULLUP_FAULTS.swing.id)).toBe("not_applicable");
  });

  describe("3D body model: kip and swing judged from any camera angle", () => {
    // SAM 3D Body has real depth: knees driven up or hips swinging fore-aft show from the front or behind too.
    const clip = (pose: (elbow: number, i: number) => Omit<PullupPose, "elbow">, bodyModel = true) =>
      analyzeClip(
        new PullupAnalyzer(),
        [...hang(), ...path([175, 45, 175]), ...hang()].map((elbow, i) => pullupFrame({ elbow, ...pose(elbow, i) }, i * 33)),
        undefined,
        { bodyModel },
      );
    const verdict = (r: { history: AnalysisResult["history"] }, id: string) => r.history[0]?.verdicts.find((v) => v.fault.id === id);

    it("front view: knees driven up fail kip", () => {
      const res = clip((e) => ({ kneeRaise: e < 120 ? 60 : 0 }));
      expect(res.context.view).toBe("front");
      expect(verdict(res, PULLUP_FAULTS.kip.id)?.status).toBe("fail");
    });

    it("front view: hips swinging fore and aft fail swing; a still body passes both", () => {
      const swung = clip((_e, i) => ({ hipZ: Math.sin(i / 2) * 0.25 }));
      expect(verdict(swung, PULLUP_FAULTS.swing.id)?.status).toBe("fail");
      const still = clip(() => ({}));
      expect(verdict(still, PULLUP_FAULTS.swing.id)?.status).toBe("pass");
      expect(verdict(still, PULLUP_FAULTS.kip.id)?.status).toBe("pass");
    });

    it("seen from behind too", () => {
      const res = clip((e) => ({ yaw: 180, kneeRaise: e < 120 ? 60 : 0 }));
      expect(verdict(res, PULLUP_FAULTS.kip.id)?.status).toBe("fail");
    });

    it("swing is uncertain, not a pass, when the arms were hardly seen during the rep", () => {
      // From behind the arms are hidden for most of the pull: no hands to measure the hips against.
      const frames = [...hang(), ...path([175, 45, 175]), ...hang()].map((elbow, i) => {
        const f = pullupFrame({ elbow }, i * 33);
        if (elbow < 170) for (const k of [13, 14, 15, 16]) f.image[k] = { ...f.image[k], visibility: 0.02 };
        return f;
      });
      const res = analyzeClip(new PullupAnalyzer(), frames, undefined, { bodyModel: true });
      expect(res.reps).toBe(1);
      expect(verdict(res, PULLUP_FAULTS.swing.id)?.status).toBe("uncertain");
    });

    it("without a body model (MediaPipe) the front view still leaves them unjudged", () => {
      const res = clip((e) => ({ kneeRaise: e < 120 ? 60 : 0 }), false);
      expect(verdict(res, PULLUP_FAULTS.kip.id)?.reason).toBe("wrong_view");
      expect(verdict(res, PULLUP_FAULTS.swing.id)?.reason).toBe("wrong_view");
    });
  });

  it("front view does not judge kip or swing (wrong camera angle)", () => {
    const { result } = run(path([175, 45, 175]), (e) => ({ kneeRaise: e < 120 ? 60 : 0 }));
    expect(result.view).toBe("front");
    const v = result.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.kip.id);
    expect(v?.status).toBe("not_applicable");
    expect(v?.reason).toBe("wrong_view");
  });

  it("front view: flags uneven arms; side view does not judge it", () => {
    const uneven = (e: number) => ({ elbowR: Math.min(180, e + 30) });
    const front = run(path([175, 45, 175]), uneven).result;
    expect(faultsOf(front)).toContain(PULLUP_FAULTS.asymmetry.id);
    const fromSide = run(path([175, 45, 175]), (e) => ({ ...uneven(e), view: "side" })).result;
    expect(status(fromSide, PULLUP_FAULTS.asymmetry.id)).toBe("not_applicable");
  });

  it("live (frame by frame, bar direction unknown): an oblique view does not judge uneven arms", () => {
    const uneven = (e: number) => ({ elbowR: Math.min(180, e + 30) });
    const slightTurn = run(path([175, 45, 175]), (e) => ({ ...uneven(e), yaw: 15 })).result;
    expect(slightTurn.view).toBe("front");
    expect(faultsOf(slightTurn)).toContain(PULLUP_FAULTS.asymmetry.id);

    const diagonal = run(path([175, 45, 175]), (e) => ({ ...uneven(e), yaw: 45 })).result;
    expect(diagonal.view).toBe("oblique");
    expect(diagonal.history).toHaveLength(1); // a partial rep: the uneven pull never gets the chin over
    expect(faultsOf(diagonal)).not.toContain(PULLUP_FAULTS.asymmetry.id);
    const v = diagonal.history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.asymmetry.id);
    expect(v?.status).toBe("not_applicable");
    expect(v?.reason).toBe("wrong_view");
  });

  describe("uneven arms from any camera angle (whole clip: bar direction known)", () => {
    const hold = (n = 20) => Array<number>(n).fill(175);
    const clipAt = (pose: (e: number) => Partial<PullupPose>, bodyModel = true, keys = [175, 45, 175]) => {
      const elbows = [...hold(), ...path(keys), ...hold()];
      const frames = elbows.map((e, i) => pullupFrame({ elbow: e, ...pose(e) }, i * 33));
      return analyzeClip(new PullupAnalyzer(), frames, undefined, { bodyModel });
    };
    const asym = (res: { history: AnalysisResult["history"] }) =>
      res.history.map((rep) => rep.verdicts.find((v) => v.fault.id === PULLUP_FAULTS.asymmetry.id)!);
    // One arm lags more the higher the pull goes; both straight at the dead hang.
    const lagging = (e: number) => e + 0.45 * (175 - e);

    it("finds the bar turned 45° and the right arm nearer the camera", () => {
      const res = clipAt(() => ({ yaw: 45 }));
      expect(res.context.barView?.yawDeg).toBeCloseTo(45, 0);
      expect(res.context.barView?.nearSide).toBe("right");
    });

    for (const yaw of [0, 45, 60]) {
      it(`yaw ${yaw}°: an even pull passes, an uneven one fails`, () => {
        const even = asym(clipAt(() => ({ yaw })));
        expect(even.length).toBeGreaterThan(0);
        for (const v of even) expect(v.status).toBe("pass");
        const uneven = asym(clipAt((e) => ({ yaw, elbowR: lagging(e) })));
        expect(uneven.some((v) => v.status === "fail")).toBe(true);
      });
    }

    it("the far arm reading 15° more bent all set long (the model's, not the athlete's) is not uneven pulling", () => {
      // Left arm is the far one at +45°: it reads bent by 15° even at the dead hang.
      const res = clipAt((e) => ({ yaw: 45, elbow: e - 15, elbowR: e }));
      for (const v of asym(res)) expect(v.status).not.toBe("fail");
    });

    it("MediaPipe from an angle: judged, with a wider margin for the far arm", () => {
      const even = asym(clipAt(() => ({ yaw: 45 }), false));
      for (const v of even) expect(v.status).toBe("pass");
      const uneven = asym(clipAt((e) => ({ yaw: 45, elbowR: lagging(e) }), false));
      expect(uneven.some((v) => v.status === "fail")).toBe(true);
      // A mild lag that a 3D body model calls out stays within MediaPipe's wider margin.
      const mild = (e: number) => e + 0.3 * (175 - e);
      expect(asym(clipAt((e) => ({ yaw: 45, elbowR: mild(e) }), true)).some((v) => v.status === "fail")).toBe(true);
      expect(asym(clipAt((e) => ({ yaw: 45, elbowR: mild(e) }), false)).some((v) => v.status === "fail")).toBe(false);
    });

    it("nearly end-on to the bar: not judged", () => {
      for (const v of asym(clipAt((e) => ({ yaw: 80, elbowR: lagging(e) })))) {
        expect(v.status).toBe("not_applicable");
        expect(v.reason).toBe("wrong_view");
      }
    });

    it("the far arm hidden behind the body for most of the pull: uncertain", () => {
      const elbows = [...hold(), ...path([175, 45, 175]), ...hold()];
      const frames = elbows.map((e, i) => {
        const f = pullupFrame({ elbow: e, yaw: 45, elbowR: lagging(e) }, i * 33);
        // The left (far) arm is lost once the pull starts.
        if (e < 165) for (const k of [LM_LEFT.shoulder, LM_LEFT.elbow, LM_LEFT.wrist]) f.image[k] = { ...f.image[k], visibility: 0.05 };
        return f;
      });
      const res = analyzeClip(new PullupAnalyzer(), frames, undefined, { bodyModel: true });
      const vs = asym(res);
      expect(vs.length).toBeGreaterThan(0);
      for (const v of vs) {
        expect(v.status).toBe("uncertain");
        expect(v.reason).toBe("occluded");
      }
    });
  });

  it("counts reps even when the straightest hang reads below the dead-hang angle", () => {
    // Filmed from mid-hang / a pose model that under-reads extension: bottoms only reach ~148°.
    const a = new PullupAnalyzer();
    const { reps, history } = analyzeClip(a, path([148, 45, 146, 45, 148]).map((elbow, i) => pullupFrame({ elbow }, i * 33)));
    expect(reps).toBe(2); // the second one is still coming down when the clip ends
    // No hang in the whole set reads straight: the camera/model can't show a lockout, so missing it is not a fault.
    for (const rep of history) {
      const v = rep.verdicts.find((x) => x.fault.id === PULLUP_FAULTS.noLockout.id);
      expect(v?.status).toBe("uncertain");
      expect(v?.reason).toBe("low_quality");
    }
  });

  it("a 3D body model that reads straight arms: a set that never straightens fails lockout", () => {
    // SAM 3D Body reads real dead hangs at 167–171°: arms never past ~130° are the athlete's, not the model's.
    const frames = path([130, 45, 128, 45, 130, 45, 130]).map((elbow, i) => pullupFrame({ elbow }, i * 33));
    const lockouts = (bodyModel: boolean) =>
      analyzeClip(new PullupAnalyzer(), frames, undefined, { bodyModel }).history.map(
        (rep) => rep.verdicts.find((x) => x.fault.id === PULLUP_FAULTS.noLockout.id)?.status,
      );
    expect(lockouts(true).filter((s) => s === "fail").length).toBeGreaterThanOrEqual(2);
    expect(lockouts(false)).not.toContain("fail"); // MediaPipe-like: excused as "can't tell"
  });

  it("still fails lockout when the set started from a straight hang but reps turn around bent", () => {
    // Untitled.mp4 per SAM 3D Body: dead hang at the start, ~140° between reps and at the end.
    const elbows = [...hang(10), ...path([175, 45, 140, 45, 140]), ...Array<number>(30).fill(140)]; // then holds the bent hang
    const { history } = analyzeClip(new PullupAnalyzer(), elbows.map((elbow, i) => pullupFrame({ elbow }, i * 33)));
    expect(history).toHaveLength(2);
    for (const rep of history) expect(rep.verdicts.find((v) => v.fault.id === PULLUP_FAULTS.noLockout.id)?.status).toBe("fail");
  });

  it("a clip that ends while the arms are still straightening does not fail lockout", () => {
    const elbows = [...hang(10), ...path([175, 45, 130])]; // cut on the way down
    const { history, reps } = analyzeClip(new PullupAnalyzer(), elbows.map((elbow, i) => pullupFrame({ elbow }, i * 33)));
    expect(reps).toBe(1);
    const v = history[0].verdicts.find((x) => x.fault.id === PULLUP_FAULTS.noLockout.id);
    expect(v?.status).toBe("uncertain");
  });

  it("letting go of the bar and moving the arms while standing adds no reps", () => {
    const frames = [
      ...[...hang(10), ...path([175, 45, 175]), ...hang(10)].map((elbow, i) => pullupFrame({ elbow }, i * 33)),
      // dropped off; arms down by the sides, bending and straightening (chalking hands, shaking out)
      ...[...path([175, 60, 175, 70, 175])].map((elbow, i) => standing(elbow, (100 + i) * 33)),
    ];
    const res = analyzeClip(new PullupAnalyzer(), frames);
    expect(res.reps).toBe(1);
    expect(res.partialReps).toBe(0);
  });

  it("a pull cut off by the end of the clip is not counted, not even as partial", () => {
    const elbows = [...hang(10), ...path([175, 45, 175]), ...hang(30), ...path([175, 120])];
    const res = analyzeClip(new PullupAnalyzer(), elbows.map((elbow, i) => pullupFrame({ elbow }, i * 33)));
    expect(res.reps).toBe(1);
    expect(res.partialReps).toBe(0);
    expect(res.history).toHaveLength(1);
  });

  it("letting go mid-rep closes that rep, and a new set after it is counted", () => {
    const set1 = [...hang(10), ...path([175, 45, 150])].map((elbow, i) => pullupFrame({ elbow }, i * 33));
    const down = Array.from({ length: 10 }, (_, i) => standing(175, (200 + i) * 33));
    const set2 = [...hang(10), ...path([175, 45, 175]), ...hang(30)].map((elbow, i) => pullupFrame({ elbow }, (300 + i) * 33));
    const res = analyzeClip(new PullupAnalyzer(), [...set1, ...down, ...set2]);
    expect(res.reps).toBe(2);
    expect(res.partialReps).toBe(0);
    const [second, first] = res.history;
    expect(first.verdicts.find((v) => v.fault.id === PULLUP_FAULTS.noLockout.id)?.status).not.toBe("pass");
    expect(second.verdicts.find((v) => v.fault.id === PULLUP_FAULTS.noLockout.id)?.status).toBe("pass");
  });

  it("letting go before the arms straighten does not count a rep as the hands drop past the chin", () => {
    // Seen on a real clip: a 0.3 s phantom rep at the dismount, because the wrists (the bar
    // estimate) passed below the chin while the arms bent coming down.
    const onBar = [...hang(10), ...path([175, 45, 140])].map((elbow, i) => pullupFrame({ elbow }, i * 33));
    const letGo = path([120, 60], 15).map((elbow, i) => standing(elbow, (onBar.length + i) * 33));
    const res = analyzeClip(new PullupAnalyzer(), [...onBar, ...letGo]);
    expect(res.reps).toBe(1);
    expect(res.partialReps).toBe(0);
  });

  it("elbow angles jumping while the head stays put start no rep (pose-model jitter)", () => {
    // SAM 3D Body seen from behind: the elbows read 30–40° bent and back while the body hangs still.
    const jitter = (elbow: number, t: number) => {
      const f = pullupFrame({ elbow: 175 }, t);
      const d = 0.28 * Math.tan(((180 - elbow) * Math.PI) / 360); // elbow pushed out sideways by d
      const scale = (f.image[11].x - f.image[12].x) / (f.world[11].x - f.world[12].x);
      for (const [e, dir] of [[13, 1], [14, -1]] as const) {
        f.world[e] = { ...f.world[e], x: f.world[e].x + dir * d };
        f.image[e] = { ...f.image[e], x: f.image[e].x + dir * d * scale };
      }
      return f;
    };
    const elbows = [...hang(15), ...path([175, 135, 175, 130, 172, 138, 175]), ...hang(30)];
    const res = analyzeClip(new PullupAnalyzer(), elbows.map((e, i) => jitter(e, i * 33)));
    expect(res.reps).toBe(0);
    expect(res.partialReps).toBe(0);
    expect(res.history).toHaveLength(0);
  });

  it("a little wobble in a straight-arm hang does not start a rep", () => {
    const wobble = [175, 168, 175, 166, 174, 175, 168, 175];
    const { result, phases } = run(wobble);
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(0);
    expect(phases.has("PULL")).toBe(false);
  });

  it("does not treat arms held out sideways as hanging", () => {
    const a = new PullupAnalyzer();
    const f = pullupFrame({ elbow: 175 }, 0);
    // Move wrists + elbows down to shoulder height, arms straight out to the sides.
    for (const [w, e, s] of [
      [15, 13, 11],
      [16, 14, 12],
    ] as const) {
      for (const set of [f.image, f.world]) {
        const sh = set[s];
        const dir = Math.sign(sh.x - set[0].x) || 1;
        set[e] = { ...set[e], x: sh.x + dir * 0.1, y: sh.y - 0.01 };
        set[w] = { ...set[w], x: sh.x + dir * 0.2, y: sh.y - 0.02 };
      }
    }
    expect(a.update(f).phase).toBe("SETUP");
  });

  it("a bent-arm hang alone counts nothing", () => {
    const { result } = run([90, 90, 90, 90]);
    expect(result.phase).toBe("HANG");
    expect(result.reps).toBe(0);
    expect(result.partialReps).toBe(0);
  });

  describe("filmed from behind: the arms hidden near the top", () => {
    // From behind, the head and back hide both arms near the top; the pose model calls them hidden.
    const armsHidden = (f: PoseFrame) => {
      for (const i of [13, 14, 15, 16]) f.image[i] = { ...f.image[i], visibility: 0.02 };
      return f;
    };
    const hideTop = (elbows: number[], below = 110) =>
      elbows.map((elbow, i) => {
        const f = pullupFrame({ elbow }, i * 33);
        return elbow < below ? armsHidden(f) : f;
      });
    const chinOf = (r: { history: AnalysisResult["history"] }, rep = 0) => r.history[rep]?.verdicts.find((v) => v.fault.id === PULLUP_FAULTS.chinNotOver.id);

    it("the chin over the bar still counts the rep and is judged", () => {
      const res = analyzeClip(new PullupAnalyzer(), hideTop([...hang(), ...path([175, 30, 175]), ...hang()]));
      expect(res.reps).toBe(1);
      expect(res.partialReps).toBe(0);
      expect(chinOf(res)?.status).toBe("pass");
      expect(res.perFrame.some((r) => r.debug.armsHidden)).toBe(true);
    });

    it("a chin that stays below the bar is still a partial rep", () => {
      const res = analyzeClip(new PullupAnalyzer(), hideTop([...hang(), ...path([175, 85, 175]), ...hang()], 120));
      expect(res.reps).toBe(0);
      expect(res.partialReps).toBe(1);
      expect(chinOf(res)?.status).toBe("fail");
    });

    it("reps that turn around before the arms straighten are each counted", () => {
      // Never back to a dead hang: the arms show only around 130°, the head starts each new pull.
      const res = analyzeClip(new PullupAnalyzer(), hideTop([...hang(), ...path([175, 30, 130, 30, 130, 30, 175]), ...hang()]));
      expect(res.reps).toBe(3);
      expect(res.partialReps).toBe(0);
    });

    it("letting go with the hands out of view adds no rep", () => {
      const frames = [...hang(), ...path([175, 30, 175]), ...hang()].map((elbow, i) => pullupFrame({ elbow }, i * 33));
      const t0 = frames.length;
      // Dropped to the floor (whole body 0.3 lower in the picture, arms not seen), then the head comes back up to hang height...
      for (let k = 0; k < 40; k++) {
        const f = armsHidden(pullupFrame({ elbow: 175 }, (t0 + k) * 33));
        const drop = k < 20 ? 0.3 : 0;
        f.image = f.image.map((l) => ({ ...l, y: l.y + drop }));
        frames.push(f);
      }
      // ...and hangs again, the arms wobbling a little: no pull.
      const t1 = frames.length;
      [...path([175, 160, 175]), ...hang()].forEach((elbow, k) => frames.push(pullupFrame({ elbow }, (t1 + k) * 33)));
      const res = analyzeClip(new PullupAnalyzer(), frames);
      expect(res.reps).toBe(1);
      expect(res.partialReps).toBe(0);
    });
  });

  describe("someone passes in front during a rep", () => {
    it("top hidden: the rep still counts, chin over bar is uncertain (not a fault)", () => {
      const result = runHidden(hideBelow([175, 45, 175], 95));
      expect(result.reps).toBe(1);
      expect(result.partialReps).toBe(0);
      const chin = result.history[0].verdicts.find((v) => v.fault.id === PULLUP_FAULTS.chinNotOver.id)!;
      expect(chin.status).toBe("uncertain");
      expect(chin.reason).toBe("occluded");
      expect(result.history[0].faults.map((f) => f.id)).not.toContain(PULLUP_FAULTS.chinNotOver.id);
      expect(result.history[0].metrics.topHidden).toBe(1);
    });

    it("pull started while hidden, seen only while lowering: still counts", () => {
      const frames = [...hang(10), ...path([175, 45, 175])];
      const firstSeen = frames.findIndex((e, i) => i > 10 && e >= 100 && frames[i + 1] > e);
      const result = runHidden(frames.map((e, i) => (i >= 10 && i < firstSeen ? null : e)));
      expect(result.reps).toBe(1);
      expect(result.history[0].startMs).toBeLessThan(firstSeen * 33);
    });

    it("hidden while the arms were barely bent: stays a partial rep", () => {
      const result = runHidden(hideBelow([175, 90, 175], 125));
      expect(result.reps).toBe(0);
      expect(result.partialReps).toBe(1);
    });

    it("top missing for another reason (not someone in front): stays a partial rep", () => {
      const result = runHidden(hideBelow([175, 45, 175], 95), false);
      expect(result.reps).toBe(0);
      expect(result.partialReps).toBe(1);
    });

    it("hidden during the dead hang: no rep", () => {
      const result = runHidden([...hang(10), null, null, null, null, ...hang(10)]);
      expect(result.reps + result.partialReps).toBe(0);
    });

    it("hidden only on the way up, top seen: judged normally", () => {
      const result = runHidden([...hang(10), ...path([175, 45, 175])].map((e, i) => (i >= 14 && i < 18 ? null : e)));
      expect(result.reps).toBe(1);
      expect(status(result, PULLUP_FAULTS.chinNotOver.id)).toBe("pass");
    });
  });
});
