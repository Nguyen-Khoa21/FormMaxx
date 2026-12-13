"""
Run NLF (Neural Localizer Fields, Sárándi & Pons-Moll, NeurIPS 2024) on a clip and
write the file the web app imports ("Nạp kết quả 3D"), like pose3d/export_app.py
does for SAM 3D Body.

    server/nlf/.venv/Scripts/python.exe server/nlf/run_nlf.py samples/pull3.mp4 [--out out.json] [--stride 1] [--max-frames N]

NLF detects people itself and fits an SMPL-X body to each one: real depth, like
SAM 3D Body, so the app judges it with the same 3D checks (kip, swing, squat depth
from any angle; see isBodyModel in src/pose/importClip.ts). The fit (pose, shape,
position) is turned back into the full 10,475-vertex mesh, so every point the
analyzers use is read off the body: joints from the SMPL-X skeleton, face and feet
from mesh vertices, and the chin from the chin vertex.

Points are written in MediaPipe's 33-landmark layout (src/pose/landmarks.ts):
- image: x, y normalized to 0..1 (y down), z = world z, visibility
- world: meters, origin between the hips, y down, z away from the camera
NLF's camera frame is OpenCV's (x right, y down, z forward), the same axes.

Visibility: NLF gives each joint an uncertainty (mm), not an occlusion flag. A hand
hidden in front of the body reads ~250 mm, joints in plain view ~60-110 mm, so
--vis-good / --vis-bad map uncertainty linearly onto visibility. Face points take
the head's, heel and toe the ankle's. Points outside the picture read 0.2, as in
the SAM export. This is a heuristic, not checked against labels yet.
"""

from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path

import cv2
import numpy as np
import torch
import torchvision  # noqa: F401  registers torchvision::nms, which the TorchScript detector calls

FORMAT = "formmaxx-pose-v1"
ENGINE = "NLF-L (SMPL-X)"
HERE = Path(__file__).resolve().parent
DEFAULT_MODEL = HERE.parent / "checkpoints" / "nlf" / "nlf_l_multi_0.3.2.torchscript"

# SMPL-X skeleton joints.
PELVIS, L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANKLE, R_ANKLE, HEAD = 0, 1, 2, 4, 5, 7, 8, 15
L_SHOULDER, R_SHOULDER, L_ELBOW, R_ELBOW, L_WRIST, R_WRIST = 16, 17, 18, 19, 20, 21
L_INDEX1, L_PINKY1, L_THUMB2, R_INDEX1, R_PINKY1, R_THUMB2 = 25, 31, 38, 40, 46, 53

# SMPL-X mesh vertices (checked on the template: nose in front, ears at the sides, heels behind the toes).
V_NOSE, V_LEYE, V_REYE, V_LEAR, V_REAR = 9120, 9448, 9929, 6, 616
V_LMOUTH, V_RMOUTH = 1697, 2864
# Lower front of the chin: 8.0 cm below and 10.5 cm ahead of the ears' midpoint on the template,
# the same place as SAM 3D Body's chin vertex (7.9 cm, 11.1 cm; export_app.CHIN_IN_HEAD).
V_CHIN = 8750
V_LHEEL, V_RHEEL, V_LTOE, V_RTOE = 8846, 8635, 5770, 8463

# MediaPipe landmark → ("j", joint) or ("v", vertex), and the joint whose uncertainty it takes.
MP33: list[tuple[str, int, int]] = [
    ("v", V_NOSE, HEAD),
    ("v", V_LEYE, HEAD), ("v", V_LEYE, HEAD), ("v", V_LEYE, HEAD),
    ("v", V_REYE, HEAD), ("v", V_REYE, HEAD), ("v", V_REYE, HEAD),
    ("v", V_LEAR, HEAD), ("v", V_REAR, HEAD),
    ("v", V_LMOUTH, HEAD), ("v", V_RMOUTH, HEAD),
    ("j", L_SHOULDER, L_SHOULDER), ("j", R_SHOULDER, R_SHOULDER),
    ("j", L_ELBOW, L_ELBOW), ("j", R_ELBOW, R_ELBOW),
    ("j", L_WRIST, L_WRIST), ("j", R_WRIST, R_WRIST),
    ("j", L_PINKY1, L_PINKY1), ("j", R_PINKY1, R_PINKY1),
    ("j", L_INDEX1, L_INDEX1), ("j", R_INDEX1, R_INDEX1),
    ("j", L_THUMB2, L_THUMB2), ("j", R_THUMB2, R_THUMB2),
    ("j", L_HIP, L_HIP), ("j", R_HIP, R_HIP),
    ("j", L_KNEE, L_KNEE), ("j", R_KNEE, R_KNEE),
    ("j", L_ANKLE, L_ANKLE), ("j", R_ANKLE, R_ANKLE),
    ("v", V_LHEEL, L_ANKLE), ("v", V_RHEEL, R_ANKLE),
    ("v", V_LTOE, L_ANKLE), ("v", V_RTOE, R_ANKLE),
]
assert len(MP33) == 33
MP_L_HIP, MP_R_HIP = 23, 24
OUT_OF_FRAME_VISIBILITY = 0.2
FRAME_MARGIN = 0.02
MAX_VISIBILITY = 0.99


def load_model(path: Path, device: str) -> torch.jit.ScriptModule:
    # TorchScript's default graph optimizer makes this model take ~20 s per frame on the first calls,
    # and its legacy fuser trips an internal assert on it; plain interpretation runs at ~0.12 s/frame.
    torch._C._jit_set_profiling_executor(False)
    torch._C._get_graph_executor_optimize(False)
    return torch.jit.load(str(path), map_location=device).eval()


def intrinsics(width: int, height: int, fov_deg: float) -> np.ndarray:
    """Pinhole camera with `fov_deg` across the longer side of the picture, centred."""
    f = max(width, height) / 2 / math.tan(math.radians(fov_deg) / 2)
    return np.array([[f, 0, width / 2], [0, f, height / 2], [0, 0, 1]], dtype=np.float32)


def iou(a: np.ndarray, b: np.ndarray) -> float:
    """Boxes as x, y, w, h."""
    x1, y1 = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[0] + a[2], b[0] + b[2]), min(a[1] + a[3], b[1] + b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    union = a[2] * a[3] + b[2] * b[3] - inter
    return inter / union if union > 0 else 0.0


def pick_person(boxes: np.ndarray, prev: np.ndarray | None) -> int:
    """The athlete: the box overlapping the last one most, else the biggest (the person nearest the camera)."""
    if prev is not None:
        overlaps = [iou(b, prev) for b in boxes]
        k = int(np.argmax(overlaps))
        if overlaps[k] > 0.3:
            return k
    return int(np.argmax(boxes[:, 2] * boxes[:, 3]))


def visibility_from_uncertainty(u: np.ndarray, good: float, bad: float) -> np.ndarray:
    return np.clip((bad - u) / (bad - good), 0.0, MAX_VISIBILITY)


def app_frame(verts: np.ndarray, joints: np.ndarray, unc: np.ndarray, K: np.ndarray, width: int, height: int, good: float, bad: float) -> dict:
    """One person's fitted SMPL-X body (meters, camera frame) → the app's frame record."""
    pts = np.stack([joints[i] if kind == "j" else verts[i] for kind, i, _ in MP33] + [verts[V_CHIN]])
    uv = pts[:, :2] / pts[:, 2:3] * K[0, 0] + K[:2, 2]
    img = uv / np.array([width, height])
    hips = (pts[MP_L_HIP] + pts[MP_R_HIP]) / 2
    world = pts - hips
    inside = np.all((img >= -FRAME_MARGIN) & (img <= 1 + FRAME_MARGIN), axis=1)
    seen = visibility_from_uncertainty(unc[[src for _, _, src in MP33] + [HEAD]], good, bad)
    vis = np.where(inside, seen, np.minimum(seen, OUT_OF_FRAME_VISIBILITY))
    rows = [[round(float(x), 5), round(float(y), 5), round(float(z), 4), round(float(v), 3)] for (x, y), z, v in zip(img, world[:, 2], vis)]
    return {
        "image": rows[:33],
        "world": [[round(float(x), 4), round(float(y), 4), round(float(z), 4)] for x, y, z in world[:33]],
        "chin": rows[33],
    }


def run(args: argparse.Namespace) -> None:
    device = "cuda" if torch.cuda.is_available() and not args.cpu else "cpu"
    t0 = time.time()
    model = load_model(Path(args.model), device)
    body = model.body_models.smplx
    print(f"model loaded on {device} in {time.time() - t0:.1f} s", flush=True)

    video = Path(args.video)
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise SystemExit(f"cannot open {video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    n_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    stride = max(1, args.stride)

    frames: list[dict] = []
    prev_box: np.ndarray | None = None
    K = None
    width = height = 0
    batch_imgs: list[np.ndarray] = []
    batch_idx: list[int] = []
    model_s = 0.0
    if device == "cuda":
        torch.cuda.reset_peak_memory_stats()

    def flush() -> None:
        nonlocal prev_box, model_s
        if not batch_imgs:
            return
        x = torch.from_numpy(np.stack(batch_imgs)).permute(0, 3, 1, 2).contiguous().to(device)
        Kt = torch.from_numpy(K).to(device)[None].expand(len(batch_imgs), 3, 3).contiguous()
        if device == "cuda":
            torch.cuda.synchronize()
        t = time.time()
        with torch.inference_mode():
            out = model.detect_smpl_batched(
                x, intrinsic_matrix=Kt, model_name="smplx", detector_threshold=args.detector_threshold,
                internal_batch_size=args.batch, num_aug=args.num_aug,
            )
            for b, i in enumerate(batch_idx):
                j2d = out["joints2d"][b].cpu().numpy()  # people x 55 x 2, pixels
                if len(j2d) == 0:
                    frames.append({"i": i, "missing": True})
                    continue
                lo, hi = j2d.min(1), j2d.max(1)
                boxes = np.concatenate([lo, hi - lo], axis=1)  # x, y, w, h around each person's joints
                k = pick_person(boxes, prev_box)
                prev_box = boxes[k]
                full = body(out["pose"][b][k : k + 1], out["betas"][b][k : k + 1], out["trans"][b][k : k + 1])
                verts = full["vertices"][0].cpu().numpy().astype(float)
                joints = full["joints"][0].cpu().numpy().astype(float)
                unc = out["joint_uncertainties"][b][k].cpu().numpy().astype(float)
                frames.append({"i": i, **app_frame(verts, joints, unc, K, width, height, args.vis_good, args.vis_bad)})
        if device == "cuda":
            torch.cuda.synchronize()
        model_s += time.time() - t
        batch_imgs.clear()
        batch_idx.clear()

    i = 0
    t_start = time.time()
    while True:
        ok, frame = cap.read()
        if not ok or (args.max_frames and i >= args.max_frames):
            break
        if i % stride == 0:
            if K is None:
                height, width = frame.shape[:2]
                K = intrinsics(width, height, args.fov)
                print(f"{video.name}: {width}x{height} @ {fps:.2f} fps, {n_total} frames, stride {stride}", flush=True)
            batch_imgs.append(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            batch_idx.append(i)
            if len(batch_imgs) == args.batch:
                flush()
                done = len(frames)
                print(f"  {done} frames modelled, {model_s / done:.3f} s/frame", flush=True)
        i += 1
    flush()
    cap.release()

    n_pose = sum(1 for f in frames if not f.get("missing"))
    if n_pose == 0:
        raise SystemExit("no person found in any frame")
    data = {
        "format": FORMAT,
        "engine": ENGINE,
        "video": video.name,
        "width": width,
        "height": height,
        "fps": fps,
        "frameCount": max(n_total, i),
        "frames": frames,
    }
    out_path = Path(args.out) if args.out else HERE.parent / "out" / f"{video.stem}.nlf.app.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(data))
    timing = {
        "frames_modelled": len(frames),
        "frames_with_pose": n_pose,
        "model_s_per_frame": round(model_s / len(frames), 3),
        "wall_s": round(time.time() - t_start, 1),
        "peak_vram_mb": torch.cuda.max_memory_allocated() // 2**20 if device == "cuda" else None,
        "device": torch.cuda.get_device_name(0) if device == "cuda" else "cpu",
    }
    print(f"wrote {out_path} ({n_pose}/{len(frames)} frames with a pose)")
    print(json.dumps(timing), flush=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video")
    ap.add_argument("--out", default="", help="default: server/out/NAME.nlf.app.json (git-ignored)")
    ap.add_argument("--model", default=str(DEFAULT_MODEL))
    ap.add_argument("--stride", type=int, default=1, help="model every K-th frame; the app interpolates the rest")
    ap.add_argument("--max-frames", type=int, default=0)
    ap.add_argument("--batch", type=int, default=8, help="frames per GPU call")
    ap.add_argument("--num-aug", type=int, default=1, help="test-time augmentations per person (slower, smoother)")
    ap.add_argument("--fov", type=float, default=55.0, help="camera field of view across the longer side, degrees")
    ap.add_argument("--detector-threshold", type=float, default=0.3)
    ap.add_argument("--vis-good", type=float, default=120.0, help="joint uncertainty (mm) at or below which a point reads visible")
    ap.add_argument("--vis-bad", type=float, default=240.0, help="joint uncertainty (mm) at or above which a point reads hidden")
    ap.add_argument("--cpu", action="store_true")
    run(ap.parse_args())


if __name__ == "__main__":
    main()
