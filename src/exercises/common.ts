import type { Landmark } from "../pose/types";
import type { ActiveFault, FaultDef, RepRecord } from "./types";

export const isVisible = (lm: Landmark | undefined, min: number) => !!lm && lm.visibility >= min;

export const allVisible = (lms: Landmark[], idx: number[], min: number) => idx.every((i) => isVisible(lms[i], min));

export const meanVisibility = (lms: Landmark[], idx: number[]) =>
  idx.reduce((s, i) => s + (lms[i]?.visibility ?? 0), 0) / idx.length;

/**
 * Debounces per-frame fault signals: a fault only becomes "active" after it
 * has been seen N frames in a row. Also collects every fault that became
 * active during the current rep.
 */
export class FaultTracker {
  private streak = new Map<string, number>();
  private repFaults = new Map<string, FaultDef>();
  private live: ActiveFault[] = [];

  constructor(private minFrames: number) {}

  /** Call once per frame with the faults detected in that frame. */
  frame(detected: ActiveFault[]): ActiveFault[] {
    const seen = new Set(detected.map((f) => f.id));
    for (const id of [...this.streak.keys()]) if (!seen.has(id)) this.streak.delete(id);
    this.live = [];
    for (const f of detected) {
      const n = (this.streak.get(f.id) ?? 0) + 1;
      this.streak.set(f.id, n);
      if (n >= this.minFrames) {
        this.live.push(f);
        this.repFaults.set(f.id, { id: f.id, label: f.label, cue: f.cue, severity: f.severity });
      }
    }
    return this.live;
  }

  /** Record a fault for the current rep directly (e.g. evaluated at rep end). */
  addRepFault(f: FaultDef) {
    this.repFaults.set(f.id, { id: f.id, label: f.label, cue: f.cue, severity: f.severity });
  }

  takeRepFaults(): FaultDef[] {
    const out = [...this.repFaults.values()];
    this.repFaults.clear();
    return out;
  }

  clearLive() {
    this.streak.clear();
    this.live = [];
  }

  reset() {
    this.clearLive();
    this.repFaults.clear();
  }
}

export const fault = (def: FaultDef, joints: number[]): ActiveFault => ({ ...def, joints });

export function pushHistory(history: RepRecord[], rec: RepRecord, limit: number): RepRecord[] {
  const next = [rec, ...history];
  return next.length > limit ? next.slice(0, limit) : next;
}

export const round = (v: number, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : NaN);
