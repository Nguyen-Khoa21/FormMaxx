"""
Cross-view consistency: the same set filmed by several phones at once.

    .venv/bin/python pose3d/compare_views.py out/front.json out/diagonal.json [out/low.json ...] [--sync knee|elbow]

Joint angles do not depend on where the camera is, so for the same rep every
view should give the same angle. For each model (SAM 3D Body, MediaPipe) this
prints, per joint angle, the mean absolute disagreement between every pair of
views after aligning the clips in time. Lower = more view-independent 3D.
It is a lower bound on the error (two views can agree and both be wrong),
not a replacement for a mocap reference.
"""

from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import numpy as np

MODELS = ("sam3d", "mediapipe")
RATE_HZ = 30.0


def series(clip: dict, model: str, name: str) -> tuple[np.ndarray, np.ndarray]:
    t, v = [], []
    for f in clip["frames"]:
        a = f.get(model, {}).get("angles", {}).get(name)
        if a is not None and np.isfinite(a):
            t.append(f["t_ms"] / 1000.0)
            v.append(a)
    return np.array(t), np.array(v)


def resample(t: np.ndarray, v: np.ndarray, grid: np.ndarray) -> np.ndarray:
    if len(t) < 2:
        return np.full(grid.shape, np.nan)
    out = np.interp(grid, t, v)
    out[(grid < t.min()) | (grid > t.max())] = np.nan
    return out


def sync_signal(clip: dict, kind: str) -> tuple[np.ndarray, np.ndarray]:
    """Mean of left/right (SAM 3D Body) angle used to find the time offset between clips."""
    tl, vl = series(clip, "sam3d", f"left_{kind}")
    tr, vr = series(clip, "sam3d", f"right_{kind}")
    if len(tl) < 2 or len(tr) < 2:
        return (tl, vl) if len(tl) >= len(tr) else (tr, vr)
    grid = np.arange(min(tl.min(), tr.min()), max(tl.max(), tr.max()), 1 / RATE_HZ)
    return grid, np.nanmean([resample(tl, vl, grid), resample(tr, vr, grid)], axis=0)


def best_offset(ref: tuple[np.ndarray, np.ndarray], other: tuple[np.ndarray, np.ndarray], max_shift_s: float) -> float:
    """Seconds to ADD to `other`'s timestamps so it lines up with `ref`."""
    lo = min(ref[0].min(), other[0].min()) - max_shift_s
    hi = max(ref[0].max(), other[0].max()) + max_shift_s
    grid = np.arange(lo, hi, 1 / RATE_HZ)
    a = resample(*ref, grid)
    best, best_err = 0.0, np.inf
    for shift in np.arange(-max_shift_s, max_shift_s + 1e-9, 1 / RATE_HZ):
        b = resample(other[0] + shift, other[1], grid)
        m = np.isfinite(a) & np.isfinite(b)
        if m.sum() < RATE_HZ:  # need ≥ 1 s of overlap
            continue
        err = np.mean(np.abs((a[m] - a[m].mean()) - (b[m] - b[m].mean())))
        if err < best_err:
            best, best_err = shift, err
    return best


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("clips", nargs="+")
    ap.add_argument("--sync", default="knee", choices=["knee", "elbow"], help="angle used to line the clips up in time")
    ap.add_argument("--max-shift", type=float, default=5.0, help="max start-time difference between phones (s)")
    args = ap.parse_args()
    if len(args.clips) < 2:
        ap.error("need at least two clips of the same set")

    clips = [json.loads(Path(p).read_text()) for p in args.clips]
    names = [Path(p).stem for p in args.clips]
    ref = sync_signal(clips[0], args.sync)
    offsets = [0.0] + [best_offset(ref, sync_signal(c, args.sync), args.max_shift) for c in clips[1:]]
    for n, o in zip(names, offsets):
        print(f"{n}: time offset {o:+.3f}s")

    angle_names = list(clips[0]["frames"][0].get("sam3d", clips[0]["frames"][0].get("mediapipe", {})).get("angles", {}))
    print(f"\nMean |angle difference| between views, degrees (pairs: {len(names) * (len(names) - 1) // 2})")
    print(f"{'angle':<16}" + "".join(f"{m:>14}" for m in MODELS))
    totals = {m: [] for m in MODELS}
    for name in angle_names:
        row = f"{name:<16}"
        for m in MODELS:
            diffs = []
            for (i, ci), (j, cj) in itertools.combinations(enumerate(clips), 2):
                ti, vi = series(ci, m, name)
                tj, vj = series(cj, m, name)
                if len(ti) < 2 or len(tj) < 2:
                    continue
                ti, tj = ti + offsets[i], tj + offsets[j]
                grid = np.arange(max(ti.min(), tj.min()), min(ti.max(), tj.max()), 1 / RATE_HZ)
                if len(grid) < 2:
                    continue
                d = np.abs(resample(ti, vi, grid) - resample(tj, vj, grid))
                diffs.append(np.nanmean(d))
            val = float(np.mean(diffs)) if diffs else float("nan")
            totals[m].append(val)
            row += f"{val:>14.1f}"
        print(row)
    print(f"{'MEAN':<16}" + "".join(f"{np.nanmean(totals[m]):>14.1f}" for m in MODELS))


if __name__ == "__main__":
    main()
