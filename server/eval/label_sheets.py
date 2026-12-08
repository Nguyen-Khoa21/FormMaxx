"""
Pictures for labelling pull-up reps by eye, from a clip and its poses:

- <clip>_strip_NN.jpg: the video cropped around the athlete, a few frames per
  second, each stamped with its time — to count reps and see kipping/swinging.
- <clip>_tops.jpg / _bottoms.jpg: for each rep, the frames around its highest
  and lowest point (head height above the hands), larger — to judge chin over
  the bar and straight arms. The poses only pick which frames to show; the
  label comes from looking at them.

    .venv/bin/python eval/label_sheets.py jobs/eval/pexels/clip.mp4 jobs/eval/runs/clip.sam3d.app.json --out jobs/eval/label_sheets
"""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np

BODY = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
NOSE, LW, RW, LS, RS = 0, 15, 16, 11, 12


def crop_box(frames: list[dict], width: int, height: int, pad: float = 0.25) -> tuple[int, int, int, int]:
    pts = np.array([[p[0], p[1]] for f in frames if f.get("image") for k, p in enumerate(f["image"]) if k in BODY])
    lo, hi = np.percentile(pts, 1, axis=0), np.percentile(pts, 99, axis=0)
    span = hi - lo
    x0, y0 = np.clip(lo - span * pad, 0, 1)
    x1, y1 = np.clip(hi + span * pad, 0, 1)
    x, y, w, h = int(x0 * width), int(y0 * height), int((x1 - x0) * width), int((y1 - y0) * height)
    return x, y, w - w % 2, h - h % 2


def head_height(frames: list[dict], n: int) -> np.ndarray:
    """Per video frame: how far the nose is above the hands, in shoulder widths (NaN without a pose)."""
    h = np.full(n, np.nan)
    for f in frames:
        im = f.get("image")
        if not im:
            continue
        sw = abs(im[LS][0] - im[RS][0]) + 1e-3
        h[f["i"]] = ((im[LW][1] + im[RW][1]) / 2 - im[NOSE][1]) / sw
    ok = ~np.isnan(h)
    if ok.sum() > 2:
        h = np.interp(np.arange(n), np.flatnonzero(ok), h[ok])
    return h


def extrema(h: np.ndarray, fps: float) -> tuple[list[int], list[int]]:
    """Tops and bottoms: alternating peaks/troughs of the smoothed head height, at least ~0.6 s apart and a real swing apart."""
    k = max(1, int(fps * 0.2))
    s = np.convolve(h, np.ones(2 * k + 1) / (2 * k + 1), mode="same")
    swing = np.nanpercentile(s, 95) - np.nanpercentile(s, 5)
    tops, bottoms = [], []
    want_top = True
    last = 0
    # Walk the signal: a turning point counts once it has moved 40% of the full swing back.
    i_ext = 0
    for i in range(1, len(s)):
        if want_top:
            if s[i] > s[i_ext]:
                i_ext = i
            elif s[i_ext] - s[i] > 0.4 * swing:
                tops.append(i_ext)
                want_top, i_ext, last = False, i, i
        else:
            if s[i] < s[i_ext]:
                i_ext = i
            elif s[i] - s[i_ext] > 0.4 * swing:
                bottoms.append(i_ext)
                want_top, i_ext, last = True, i, i
    del last
    return tops, bottoms


def grid(video: Path, idx: list[list[int]], box: tuple[int, int, int, int], path: Path, fps: float, height: int = 260) -> None:
    """One row per rep: the given frames, cropped, stamped with rep number and time."""
    cap = cv2.VideoCapture(str(video))
    x, y, w, h = box
    rows = []
    for r, frames in enumerate(idx):
        tiles = []
        for i in frames:
            cap.set(cv2.CAP_PROP_POS_FRAMES, i)
            ok, img = cap.read()
            if not ok:
                img = np.zeros((h, w, 3), np.uint8)
            else:
                img = img[y : y + h, x : x + w]
            tile = cv2.resize(img, (int(w * height / h), height))
            cv2.putText(tile, f"#{r + 1} {i / fps:.2f}s", (4, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3)
            cv2.putText(tile, f"#{r + 1} {i / fps:.2f}s", (4, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 255), 1)
            tiles.append(tile)
        rows.append(np.hstack(tiles))
    if rows:
        wmax = max(r.shape[1] for r in rows)
        rows = [np.pad(r, ((0, 0), (0, wmax - r.shape[1]), (0, 0))) for r in rows]
        cv2.imwrite(str(path), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 85])


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video")
    ap.add_argument("poses")
    ap.add_argument("--out", required=True)
    ap.add_argument("--fps", type=float, default=4, help="filmstrip frames per second")
    args = ap.parse_args()

    doc = json.loads(Path(args.poses).read_text())
    fps, n = doc["fps"], doc["frameCount"]
    box = crop_box(doc["frames"], doc["width"], doc["height"])
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    stem = Path(args.video).stem
    x, y, w, h = box
    stamp = "drawtext=text='%{pts\\:flt}':x=2:y=2:fontsize=13:fontcolor=yellow:box=1:boxcolor=black@0.7"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-i", args.video, "-vf", f"crop={w}:{h}:{x}:{y},fps={args.fps},scale=-2:240,{stamp},tile=12x2", "-start_number", "1", str(out / f"{stem}_strip_%02d.jpg")],
        check=True,
    )
    tops, bottoms = extrema(head_height(doc["frames"], n), fps)
    step = max(1, round(fps / 10))  # ~0.1 s apart
    around = lambda i: [min(n - 1, max(0, i + d * step)) for d in (-2, -1, 0, 1, 2)]
    # Tops: a tighter crop around the bar and head.
    top_box = (x, y, w, max(2, h // 2 - (h // 2) % 2))
    grid(Path(args.video), [around(i) for i in tops], top_box, out / f"{stem}_tops.jpg", fps)
    grid(Path(args.video), [around(i) for i in bottoms], box, out / f"{stem}_bottoms.jpg", fps, height=220)
    print(json.dumps({"clip": stem, "fps": fps, "crop": box, "tops_s": [round(i / fps, 2) for i in tops], "bottoms_s": [round(i / fps, 2) for i in bottoms]}))


if __name__ == "__main__":
    main()
