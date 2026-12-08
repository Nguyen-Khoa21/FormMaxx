"""
Convert a run_clip.py result into the file the web app imports ("Nạp kết quả 3D").

    .venv/bin/python pose3d/export_app.py out/clip.json [--model sam3d|mediapipe] [--out out/clip.sam3d.app.json]

Both models are written in MediaPipe's 33-landmark layout (src/pose/landmarks.ts)
so the existing analyzers run on them unchanged:
- image: x, y normalized to 0..1 (y down), z = world z, visibility
- world: meters, origin between the hips, y down, z away from the camera
SAM 3D Body's camera frame (OpenCV: x right, y down, z forward) matches
MediaPipe's world axes, so its points are only re-centred on the hips.

SAM 3D Body has no per-point confidence: it always returns a whole body, hidden
parts included. Visibility therefore comes from MediaPipe on the same frame
(run_clip.py runs both, on the same person), so a wrist hidden by the bar or a
leg hidden behind the body still reads as hidden and the analyzers answer
"uncertain" instead of judging a guessed joint.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

FORMAT = "formmaxx-pose-v1"
# Bump when the same run_clip result would convert differently (api.py keys its cache on it).
EXPORT_REVISION = 2

# MediaPipe landmark index → MHR70 keypoint name. None = SAM 3D Body has no such point.
# Hand points are approximate (MediaPipe's are on the knuckles); no analyzer uses them.
MP33_FROM_MHR70: list[str | None] = [
    "nose",
    "left-eye", "left-eye", "left-eye",
    "right-eye", "right-eye", "right-eye",
    "left-ear", "right-ear",
    None, None,  # mouth corners: not among the 70 body keypoints (chin falls back to the ears)
    "left-shoulder", "right-shoulder",
    "left-elbow", "right-elbow",
    "left-wrist", "right-wrist",
    "left-pinky-third-joint", "right-pinky-third-joint",
    "left-index-third-joint", "right-index-third-joint",
    "left-thumb-third-joint", "right-thumb-third-joint",
    "left-hip", "right-hip",
    "left-knee", "right-knee",
    "left-ankle", "right-ankle",
    "left-heel", "right-heel",
    "left-big-toe-tip", "right-big-toe-tip",
]
assert len(MP33_FROM_MHR70) == 33

LEFT_HIP, RIGHT_HIP = 23, 24
LEFT_SHOULDER, RIGHT_SHOULDER = 11, 12
SAM_VISIBILITY = 0.99  # the model always returns a full body; it has no per-point confidence
# …including parts outside the picture (legs below the frame, head above it), which are guesses.
OUT_OF_FRAME_VISIBILITY = 0.2
FRAME_MARGIN = 0.02
# MediaPipe's pose is the same person as SAM's if their hip centres are this close (torso lengths).
SAME_PERSON_TORSOS = 0.6


def mediapipe_visibility(rec: dict, sam_img: np.ndarray, aspect: float) -> list[float] | None:
    """MediaPipe's per-landmark visibility on this frame, if its pose is the same person as SAM's."""
    m = rec.get("mediapipe")
    if not m or "visibility" not in m or "image" not in m:
        return None
    scale = np.array([aspect, 1.0])
    mp_img = np.asarray(m["image"], dtype=float)[:, :2] * scale
    sam = sam_img * scale
    hips_sam = sam[[LEFT_HIP, RIGHT_HIP]].mean(0)
    torso = float(np.linalg.norm(sam[[LEFT_SHOULDER, RIGHT_SHOULDER]].mean(0) - hips_sam))
    if torso <= 0 or np.linalg.norm(mp_img[[LEFT_HIP, RIGHT_HIP]].mean(0) - hips_sam) > SAME_PERSON_TORSOS * torso:
        return None
    return [float(v) for v in m["visibility"]]


def sam_frame(rec: dict, names: list[str], width: int, height: int) -> dict | None:
    s = rec.get("sam3d")
    if not s:
        return None
    idx = {n: i for i, n in enumerate(names)}
    kp3d = np.asarray(s["kp3d"], dtype=float)
    kp2d = np.asarray(s["kp2d"], dtype=float)
    pick = [idx[n] if n else idx["nose"] for n in MP33_FROM_MHR70]
    world = kp3d[pick]
    world = world - (world[LEFT_HIP] + world[RIGHT_HIP]) / 2
    img = kp2d[pick] / np.array([width, height])
    inside = np.all((img >= -FRAME_MARGIN) & (img <= 1 + FRAME_MARGIN), axis=1)
    seen = mediapipe_visibility(rec, img, width / height)
    vis = [
        0.0 if n is None else OUT_OF_FRAME_VISIBILITY if not ok else min(SAM_VISIBILITY, seen[k]) if seen else SAM_VISIBILITY
        for k, (n, ok) in enumerate(zip(MP33_FROM_MHR70, inside))
    ]
    return {
        "image": [[round(x, 5), round(y, 5), round(z, 4), v] for (x, y), z, v in zip(img, world[:, 2], vis)],
        "world": [[round(x, 4), round(y, 4), round(z, 4)] for x, y, z in world],
    }


def mediapipe_frame(rec: dict) -> dict | None:
    m = rec.get("mediapipe")
    if not m or "image" not in m:
        return None
    return {
        "image": [[x, y, z, v] for (x, y, z), v in zip(m["image"], m["visibility"])],
        "world": m["world"],
    }


def convert(result: dict, model: str) -> dict:
    frames = []
    for rec in result["frames"]:
        f = sam_frame(rec, result["keypoint_names"], result["width"], result["height"]) if model == "sam3d" else mediapipe_frame(rec)
        frames.append({"i": rec["i"], **f} if f else {"i": rec["i"], "missing": True})
    engine = "SAM 3D Body" if model == "sam3d" else "MediaPipe Heavy (Python)"
    return {
        "format": FORMAT,
        "engine": engine,
        "video": result["video"],
        "width": result["width"],
        "height": result["height"],
        "fps": result["fps"],
        # The container's frame count is an estimate: never shorter than what was decoded.
        "frameCount": max(result["frames_total"], max((r["i"] + 1 for r in result["frames"]), default=0)),
        "frames": frames,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("result")
    ap.add_argument("--model", default="sam3d", choices=["sam3d", "mediapipe"])
    ap.add_argument("--out", default="")
    args = ap.parse_args()
    src = Path(args.result)
    result = json.loads(src.read_text())
    out = Path(args.out) if args.out else src.with_name(f"{src.stem}.{args.model}.app.json")
    data = convert(result, args.model)
    n = sum(1 for f in data["frames"] if not f.get("missing"))
    if n == 0:
        raise SystemExit(f"no {args.model} poses in {src} (was it run with --mediapipe-only?)")
    out.write_text(json.dumps(data))
    print(f"wrote {out} ({n}/{len(data['frames'])} frames with a pose)")


if __name__ == "__main__":
    main()
