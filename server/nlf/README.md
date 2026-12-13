# server/nlf/ — NLF, a second 3D body model next to SAM 3D Body

[NLF (Neural Localizer Fields)](https://istvansarandi.com/nlf), Sárándi & Pons-Moll,
NeurIPS 2024. Like SAM 3D Body it fits a whole body with real depth (here SMPL-X),
so the app judges its poses with the same 3D checks. Unlike it, NLF brings its own
person detector, is a single TorchScript file and runs on a small NVIDIA laptop GPU.

Code MIT; **the model weights are for noncommercial research use only.**

## Setup (Windows / Linux, NVIDIA GPU)

```bash
uv venv server/nlf/.venv --python 3.12
uv pip install --python server/nlf/.venv/Scripts/python.exe -r server/nlf/requirements.txt \
  --index-url https://download.pytorch.org/whl/cu128 --extra-index-url https://pypi.org/simple

# NLF-L, 493 MB (git-ignored: server/checkpoints)
mkdir -p server/checkpoints/nlf
curl -L -o server/checkpoints/nlf/nlf_l_multi_0.3.2.torchscript \
  https://github.com/isarandi/nlf/releases/download/v0.3.2/nlf_l_multi_0.3.2.torchscript
```

On Linux/macOS the venv's Python is `server/nlf/.venv/bin/python`.

## Use

Step-by-step PowerShell commands for a test run: [TESTING.md](TESTING.md).

```bash
# → server/out/<name>.nlf.app.json, the file the web app loads with "⇪ Nạp kết quả 3D"
server/nlf/.venv/Scripts/python.exe server/nlf/run_nlf.py samples/pull3.mp4 [--stride 2] [--max-frames N]
```

The file's engine is `NLF-L (SMPL-X)`; `isBodyModel` (src/pose/importClip.ts)
treats it as a 3D body model, like SAM 3D Body. To score it on labelled clips, add
it to the eval like the SAM files (src/eval/).

## How the points are made

- NLF's SMPL-X fit (pose, shape, position) is turned back into the full mesh by the
  body model bundled in the TorchScript file.
- Joints (shoulders … ankles, index / pinky knuckles, thumb) come from the SMPL-X
  skeleton; nose, eyes, ears, mouth corners, heels and big toes from mesh vertices;
  the **chin** from vertex 8750, which sits where SAM 3D Body's chin vertex does
  (8 cm below and 10.5 cm ahead of the ears).
- Visibility comes from NLF's per-joint uncertainty: ≤ 120 mm reads visible,
  ≥ 240 mm hidden (`--vis-good`, `--vis-bad`); face points take the head's.
  A heuristic, not yet checked against labels. Points outside the picture read 0.2.
- The camera is a pinhole with a 55° field of view across the longer side (`--fov`).
- The athlete is the person overlapping the last frame's box most, else the biggest.

## Measured (RTX 2050 laptop, 4 GB, 40 W)

`samples/pull3.mp4` (720×960, 462 frames): 0.156 s/frame, 74 s in all, peak 948 MB
of GPU memory; a pose on 434/462 frames (the clip opens on a selfie close-up).

## Gotchas

- `import torchvision` before loading: the detector calls `torchvision::nms`.
- TorchScript's graph optimizer must be off (`load_model` does it): with it on, the
  first calls take ~20 s per frame and the legacy fuser hits an internal assert.
- NLF's own canonical space is not the SMPL-X template (different rest pose), so
  points passed to `get_weights_for_canonical_points` must be in NLF's space; that is
  why this runner uses the SMPL-X fit and reads the mesh instead.
