"""
Run SAM 3D Body on every frame of a clip, with MediaPipe Pose Heavy (the model
the web app uses) on the same frames for comparison.

    .venv/bin/python pose3d/run_clip.py VIDEO [--out out/NAME.json] [--max-frames N] [--stride K]

Output JSON: clip info, timings, and per frame both models' 3D keypoints and the
joint angles derived from them. Joint angles are view-independent, so the same
rep filmed from several phones at once should give the same angles if the 3D
is right (see compare_views.py).
"""

from __future__ import annotations

import argparse
import json
import os
import resource
import sys
import time
from pathlib import Path

# Ops MPS does not implement fall back to the CPU instead of failing. Must be set before torch loads.
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402

SERVER = Path(__file__).resolve().parents[1]
SAM_DIR = SERVER / "third_party" / "sam-3d-body"
sys.path.insert(0, str(SAM_DIR))

from sam_3d_body import SAM3DBodyEstimator, load_sam_3d_body  # noqa: E402
from sam_3d_body.metadata.mhr70 import mhr_names  # noqa: E402

DEFAULT_CKPT = SERVER / "checkpoints" / "sam-3d-body-vith"
DEFAULT_MP_MODEL = SERVER / "checkpoints" / "mediapipe" / "pose_landmarker_heavy.task"

MHR = {name: i for i, name in enumerate(mhr_names)}
# MediaPipe Pose landmark indices (src/pose/landmarks.ts).
MP = dict(
    left_shoulder=11, right_shoulder=12, left_elbow=13, right_elbow=14, left_wrist=15, right_wrist=16,
    left_hip=23, right_hip=24, left_knee=25, right_knee=26, left_ankle=27, right_ankle=28,
)

# name: (a, b, c) — the angle at b, 180° = straight.
ANGLES = {
    f"{s}_{joint}": tuple(f"{s}_{p}" for p in pts)
    for s in ("left", "right")
    for joint, pts in (
        ("knee", ("hip", "knee", "ankle")),
        ("hip", ("shoulder", "hip", "knee")),
        ("elbow", ("shoulder", "elbow", "wrist")),
        ("shoulder", ("elbow", "shoulder", "hip")),
    )
}


def joint_angle(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> float:
    u, v = a - b, c - b
    nu, nv = np.linalg.norm(u), np.linalg.norm(v)
    if nu < 1e-9 or nv < 1e-9:
        return float("nan")
    return float(np.degrees(np.arccos(np.clip(np.dot(u, v) / (nu * nv), -1.0, 1.0))))


def angles_from(points: dict[str, np.ndarray]) -> dict[str, float]:
    return {name: round(joint_angle(*(points[p] for p in pts)), 2) for name, pts in ANGLES.items()}


def sam_points(kp3d: np.ndarray) -> dict[str, np.ndarray]:
    names = {p for pts in ANGLES.values() for p in pts}
    return {n: kp3d[MHR[n.replace("_", "-")]] for n in names}


def mp_points(world) -> dict[str, np.ndarray]:
    return {n: np.array([world[i].x, world[i].y, world[i].z]) for n, i in MP.items()}


def bbox_from_points(xy: np.ndarray, w: int, h: int, scale: float = 1.2) -> np.ndarray:
    (x1, y1), (x2, y2) = xy.min(0), xy.max(0)
    cx, cy, bw, bh = (x1 + x2) / 2, (y1 + y2) / 2, (x2 - x1) * scale, (y2 - y1) * scale
    return np.array([max(cx - bw / 2, 0), max(cy - bh / 2, 0), min(cx + bw / 2, w), min(cy + bh / 2, h)])


MAX_JUMP = 0.25  # how far (fraction of the picture) the athlete's box centre may move between frames
MAX_MISSES = 30  # frames without the athlete before picking anew


def make_mediapipe(model_path: Path, num_poses: int = 3):
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision

    opts = vision.PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(model_path)),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=num_poses,
    )
    landmarker = vision.PoseLandmarker.create_from_options(opts)

    prev: list[np.ndarray] = []  # centre of the last frame's pick (normalized image coords)
    misses = [0]

    def detect(rgb: np.ndarray, ts_ms: int):
        """
        The athlete among the people found: the one near last frame's pick, else
        (at the start, or after losing them for a second) the biggest. Someone far
        from the last pick is a passer-by: no pose this frame rather than theirs.
        """
        res = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), ts_ms)
        if prev and misses[0] > MAX_MISSES:
            prev.clear()
        if not res.pose_landmarks:
            misses[0] += 1
            return None, None
        boxes = []
        for lms in res.pose_landmarks:
            xy = np.array([[p.x, p.y] for p in lms])
            lo, hi = xy.min(0), xy.max(0)
            boxes.append(((lo + hi) / 2, float(np.prod(hi - lo))))
        if prev:
            k = min(range(len(boxes)), key=lambda j: float(np.linalg.norm(boxes[j][0] - prev[0])))
            if np.linalg.norm(boxes[k][0] - prev[0]) > MAX_JUMP:
                misses[0] += 1
                return None, None
        else:
            k = max(range(len(boxes)), key=lambda j: boxes[j][1])
        prev[:] = [boxes[k][0]]
        misses[0] = 0
        return res.pose_landmarks[k], res.pose_world_landmarks[k]

    return detect


def r(x, nd=4):
    return np.round(np.asarray(x, dtype=float), nd).tolist()


# Model the person at about this rate (auto stride); the app interpolates the frames in between.
# On real pull-up clips, every 2nd frame of 30 fps gave the same per-rep verdicts as every frame.
TARGET_FPS = 15.0


def auto_stride(fps: float, target: float = TARGET_FPS) -> int:
    return max(1, round(fps / target)) if fps > 0 else 1


class Cancelled(Exception):
    pass


class Runner:
    """Models loaded once; analyze() runs them on every frame of a video."""

    def __init__(
        self,
        checkpoint_dir: Path = DEFAULT_CKPT,
        mediapipe_model: Path = DEFAULT_MP_MODEL,
        device: str | None = None,
        load_sam: bool = True,
        fp16: bool = True,
    ):
        self.device = torch.device(device or ("mps" if torch.backends.mps.is_available() else "cpu"))
        self.mediapipe_model = Path(mediapipe_model)
        t0 = time.perf_counter()
        self.estimator = None
        if load_sam:
            ckpt = Path(checkpoint_dir)
            model, cfg = load_sam_3d_body(str(ckpt / "model.ckpt"), device=self.device, mhr_path=str(ckpt / "assets" / "mhr_model.pt"))
            if fp16 and self.device.type == "mps" and getattr(model, "backbone_dtype", None) == torch.bfloat16:
                # The checkpoint runs its ViT backbone in bfloat16, which Apple GPUs run ~30% slower than
                # float16 (0.61 vs 0.42 s/frame on an M1 Pro). Same weights, the model's own fp16 path;
                # joint angles moved by ~0.1° on average.
                model.cfg.defrost()
                model.cfg.TRAIN.FP16_TYPE = "float16"
                model.cfg.freeze()
                model.convert_to_fp16()
                model.backbone_dtype = torch.float16
            self.estimator = SAM3DBodyEstimator(sam_3d_body_model=model, model_cfg=cfg)
        self.load_s = time.perf_counter() - t0

    def analyze(self, video: Path, mode: str = "full", stride: int = 1, max_frames: int = 0, on_progress=None, should_stop=None, log=None) -> dict:
        """stride: model every K-th frame; 0 = auto (about TARGET_FPS frames per second)."""
        video = Path(video)
        # VIDEO-mode MediaPipe needs increasing timestamps: a fresh landmarker per clip.
        mp_detect = make_mediapipe(self.mediapipe_model)
        cap = cv2.VideoCapture(str(video))
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        n_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not cap.isOpened():
            raise ValueError(f"Không mở được video {video.name} (định dạng / codec không hỗ trợ?)")
        # Size of the decoded (rotation-corrected) frames: the container's width/height can be pre-rotation.
        W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        if stride <= 0:
            stride = auto_stride(fps)
        todo = -(-n_total // stride)
        if max_frames:
            todo = min(todo, max_frames)
        if log:
            log(f"{video.name}: {W}x{H} @ {fps:.2f} fps, {n_total} frames, device={self.device}")

        frames = []
        sam_times: list[float] = []
        prev_bbox: np.ndarray | None = None
        idx = -1
        try:
            while True:
                if should_stop and should_stop():
                    raise Cancelled()
                ok, bgr = cap.read()
                if not ok:
                    break
                idx += 1
                if idx % stride:
                    continue
                if max_frames and len(frames) >= max_frames:
                    break
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                if not frames:
                    H, W = rgb.shape[:2]
                ts_ms = int(round(idx * 1000 / fps))
                rec: dict = {"i": idx, "t_ms": ts_ms}

                lm2d, lm3d = mp_detect(rgb, ts_ms)
                if lm3d is not None:
                    rec["mediapipe"] = {
                        "angles": angles_from(mp_points(lm3d)),
                        "world": [[round(p.x, 4), round(p.y, 4), round(p.z, 4)] for p in lm3d],
                        "image": [[round(p.x, 5), round(p.y, 5), round(p.z, 4)] for p in lm2d],
                        "visibility": [round(p.visibility, 3) for p in lm3d],
                    }

                # Person box: MediaPipe this frame, else last frame's SAM 3D Body keypoints, else the whole image.
                if lm2d is not None:
                    bbox = bbox_from_points(np.array([[p.x * W, p.y * H] for p in lm2d]), W, H)
                    rec["bbox_source"] = "mediapipe"
                elif prev_bbox is not None:
                    bbox = prev_bbox
                    rec["bbox_source"] = "previous"
                else:
                    bbox = np.array([0, 0, W, H], dtype=float)
                    rec["bbox_source"] = "full_image"

                if self.estimator is not None:
                    t1 = time.perf_counter()
                    outs = self.estimator.process_one_image(rgb, bboxes=bbox[None], inference_type=mode)
                    if self.device.type == "mps":
                        torch.mps.synchronize()
                    sam_times.append(time.perf_counter() - t1)
                    if outs:
                        o = outs[0]
                        kp3d = np.asarray(o["pred_keypoints_3d"])
                        kp2d = np.asarray(o["pred_keypoints_2d"])
                        rec["sam3d"] = {
                            "angles": angles_from(sam_points(kp3d)),
                            "kp3d": r(kp3d),
                            "kp2d": r(kp2d[:, :2], 1),
                            "cam_t": r(o["pred_cam_t"]),
                            "focal": float(np.asarray(o["focal_length"]).ravel()[0]),
                        }
                        prev_bbox = bbox_from_points(kp2d[:, :2], W, H)
                frames.append(rec)
                done = len(frames)
                if on_progress:
                    on_progress(done, max(todo, done))  # the container's frame count is an estimate
                if log and sam_times and (done == 1 or done % 10 == 0):
                    log(f"  frame {idx} ({done}/{todo}) — SAM 3D Body {np.mean(sam_times[1:] or sam_times):.2f}s/frame")
        finally:
            cap.release()

        if not frames:
            raise ValueError(f"Không đọc được khung hình nào từ {video.name}")
        steady = sam_times[1:] or sam_times
        timing = {
            "model_load_s": round(self.load_s, 1),
            "first_frame_s": round(sam_times[0], 2) if sam_times else None,
            "sam3d_s_per_frame": round(float(np.mean(steady)), 3) if steady else None,
            "peak_rss_gb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024**3, 2),  # bytes on macOS
            "mps_driver_gb": round(torch.mps.driver_allocated_memory() / 1024**3, 2) if self.device.type == "mps" else None,
        }
        return {
            "video": video.name,
            "width": W,
            "height": H,
            "fps": fps,
            "frames_total": n_total,
            "stride": stride,
            "device": str(self.device),
            "mode": mode,
            "keypoint_names": mhr_names,
            "timing": timing,
            "frames": frames,
        }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video")
    ap.add_argument("--out", default="")
    ap.add_argument("--checkpoint-dir", default=str(DEFAULT_CKPT))
    ap.add_argument("--mediapipe-model", default=str(DEFAULT_MP_MODEL))
    ap.add_argument("--device", default=None)
    ap.add_argument("--mode", default="full", choices=["body", "full"], help="full (default): + hand/wrist refinement, ~3.8 s/frame on an M1 Pro; body: body decoder only, ~1 s/frame")
    ap.add_argument("--max-frames", type=int, default=0)
    ap.add_argument("--stride", type=int, default=1, help="process every K-th frame (0 = auto, ~15 per second)")
    ap.add_argument("--bf16", action="store_true", help="keep the checkpoint's bfloat16 backbone (slower on Apple GPUs)")
    ap.add_argument("--mediapipe-only", action="store_true", help="skip SAM 3D Body (baseline while its weights are unavailable)")
    args = ap.parse_args()

    video = Path(args.video)
    out = Path(args.out) if args.out else SERVER / "out" / f"{video.stem}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    runner = Runner(Path(args.checkpoint_dir), Path(args.mediapipe_model), args.device, load_sam=not args.mediapipe_only, fp16=not args.bf16)
    result = runner.analyze(video, mode=args.mode, stride=args.stride, max_frames=args.max_frames, log=lambda m: print(m, flush=True))
    out.write_text(json.dumps(result))
    print(json.dumps(result["timing"]), flush=True)
    print(f"wrote {out}", flush=True)


if __name__ == "__main__":
    main()
