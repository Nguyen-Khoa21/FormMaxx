"""
Turn the EC3D squats (Zhao et al., ACCV 2022) into pose files the app's
analyzers read, filmed by a virtual camera from the front, at 45° and from the
side, plus a manifest with each squat's label.

EC3D: 4 people, each squat performed correctly and with mistakes on purpose
(1 correct, 2 feet too wide, 3 knees inward, 4 not low enough, 5 front bent),
3D skeletons triangulated from several cameras (OpenPose BODY_25 order, hips at
the origin, each frame rotated so the torso is upright — see body_frames).
The data is a pickle: it is read with a numpy-only loader.

Measured on the data (gravity rebuilt from the floor), "front bent" squats
have a MORE upright torso than correct ones (13° vs 29° at the bottom) and
shins 10° further forward: it is knees travelling forward, which coaching
standards do not count as a fault — not a torso lean.

    .venv/bin/python eval/ec3d_to_app.py jobs/eval/ec3d/data_3D.pickle --out jobs/eval/ec3d/app
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path

import numpy as np

from safe_pickle import load

FPS = 25.0  # not stated by the dataset; a squat then lasts ~3 s, as in the clips
HOLD_S = 0.6  # standing still before and after, like a real clip
VIEWS = {"front": 0.0, "oblique": 45.0, "side": 90.0}
LABELS = {"1": "correct", "2": "feet_wide", "3": "knees_inward", "4": "shallow", "5": "front_bent"}
SHIN_M = 0.42  # scale skeletons to a typical adult shin

# BODY_25 index for each of MediaPipe's 33 landmarks (src/pose/landmarks.ts).
B = dict(nose=0, neck=1, rsho=2, relb=3, rwri=4, lsho=5, lelb=6, lwri=7, mhip=8, rhip=9, rkne=10, rank=11, lhip=12, lkne=13, lank=14,
         reye=15, leye=16, rear=17, lear=18, lbig=19, lsmall=20, lheel=21, rbig=22, rsmall=23, rheel=24)
MP33 = ["nose", "leye", "leye", "leye", "reye", "reye", "reye", "lear", "rear", "nose", "nose",
        "lsho", "rsho", "lelb", "relb", "lwri", "rwri", "lwri", "rwri", "lwri", "rwri", "lwri", "rwri",
        "lhip", "rhip", "lkne", "rkne", "lank", "rank", "lheel", "rheel", "lbig", "rbig"]


def unit(v: np.ndarray) -> np.ndarray:
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def body_frames(seq: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Per frame: right, up and forward unit vectors of the person in world terms.

    EC3D's skeletons are rotated so that hips→neck is always +z: gravity is
    lost (a forward lean looks like an upright torso). Feet stay flat on the
    floor in these squats, so "up" is rebuilt as the normal of the plane
    through both heels and toes, smoothed over a few frames.
    """
    feet = np.stack([seq[:, :, B[n]] for n in ("lbig", "lsmall", "lheel", "rbig", "rsmall", "rheel")], axis=1)
    centred = feet - feet.mean(1, keepdims=True)
    up = np.linalg.svd(centred)[2][:, 2, :]
    up *= np.sign(((seq[:, :, B["mhip"]] - feet.mean(1)) * up).sum(1))[:, None]
    k = 5
    padded = np.pad(up, ((k // 2, k // 2), (0, 0)), mode="edge")
    up = unit(np.stack([padded[i : i + len(up)] for i in range(k)]).mean(0))
    right = seq[:, :, B["rhip"]] - seq[:, :, B["lhip"]]
    right = unit(right - (right * up).sum(1, keepdims=True) * up)
    fwd = np.cross(up, right)
    toes = (seq[:, :, B["lbig"]] + seq[:, :, B["rbig"]]) / 2 - (seq[:, :, B["lank"]] + seq[:, :, B["rank"]]) / 2
    if (toes * fwd).sum(1).mean() < 0:  # the dataset's axes are mirrored: trust where the toes point
        fwd = -fwd
    return right, up, fwd


def project(seq: np.ndarray, yaw_deg: float, scale: float) -> tuple[np.ndarray, np.ndarray]:
    """World (MediaPipe axes: x right in the image, y down, z away; metres, hips at 0) and normalized image points."""
    right, up, fwd = body_frames(seq)
    pts = np.stack([seq[:, :, B[n]] for n in MP33], axis=1) * scale  # frames × 33 × 3
    r, u, f = (np.einsum("fjc,fc->fj", pts, v) for v in (right, up, fwd))
    # Facing the camera: their right is on the image's left, forward is toward the camera (−z).
    x, y, z = -r, -u, -f
    a = np.deg2rad(yaw_deg)  # turn about the vertical axis (90°: forward → +x), as in src/test/synth.ts
    x, z = x * np.cos(a) - z * np.sin(a), x * np.sin(a) + z * np.cos(a)
    world = np.stack([x, y, z], axis=-1)
    hips = (world[:, 23] + world[:, 24]) / 2
    world = world - hips[:, None]
    # Pinhole camera 3.5 m away at hip height, ~70% of a square frame for a 1.75 m person.
    depth = 3.5 + world[..., 2]
    ix = 0.5 + 1.4 * world[..., 0] / depth
    iy = 0.5 + 1.4 * world[..., 1] / depth
    image = np.stack([ix, iy, world[..., 2]], axis=-1)
    return world, image


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pickle")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    data = load(args.pickle)
    labels, poses = data["labels"], data["poses"]
    seqs: dict[tuple, list[int]] = defaultdict(list)
    for k, (act, sub, lab, rep, frame) in enumerate(labels):
        if act == "SQUAT" and lab in LABELS:
            seqs[(sub, lab, rep)].append(k)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    shin = {}
    for sub in {s for s, _, _ in seqs}:
        idx = [k for (s, _, _), ks in seqs.items() if s == sub for k in ks]
        p = poses[idx]
        shin[sub] = float(np.mean(np.linalg.norm(p[:, :, B["lkne"]] - p[:, :, B["lank"]], axis=1)))

    manifest = []
    hold = int(round(HOLD_S * FPS))
    for (sub, lab, rep), ks in sorted(seqs.items()):
        ks = sorted(ks, key=lambda k: int(labels[k][4]))
        seq = poses[ks]
        seq = np.concatenate([np.repeat(seq[:1], hold, 0), seq, np.repeat(seq[-1:], hold, 0)])
        for view, yaw in VIEWS.items():
            world, image = project(seq, yaw, SHIN_M / shin[sub])
            frames = [
                {"i": i, "image": [[round(float(v), 5) for v in p] + [0.99] for p in image[i]], "world": [[round(float(v), 4) for v in p] for p in world[i]]}
                for i in range(len(seq))
            ]
            name = f"{sub}_{LABELS[lab]}_{rep}_{view}.app.json"
            doc = {"format": "formmaxx-pose-v1", "engine": "EC3D (3D, multi-camera)", "video": name, "width": 1000, "height": 1000, "fps": FPS, "frameCount": len(seq), "frames": frames}
            (out / name).write_text(json.dumps(doc))
            manifest.append({"file": name, "exercise": "squat", "subject": sub, "label": LABELS[lab], "view": view, "reps": 1})
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"{len(manifest)} files ({len(seqs)} squats × {len(VIEWS)} views) → {out}")


if __name__ == "__main__":
    main()
