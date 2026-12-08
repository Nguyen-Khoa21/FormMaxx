# server/ — accurate 3D pose experiments (P1 spike)

Offline, slow, accuracy first. Runs SAM 3D Body (Meta, SAM License) on every
frame of a clip, next to MediaPipe Pose Heavy (what the web app uses), so the
two can be compared. See `docs/technical-plan.md` §5.

## Setup (macOS Apple Silicon or Linux)

```bash
cd server
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python torch torchvision numpy opencv-python roma pytorch-lightning \
  omegaconf yacs timm einops huggingface_hub braceexpand pillow mediapipe fastapi uvicorn python-multipart

# SAM 3D Body source + the patch that lets it run off CUDA (MPS / CPU)
git clone --depth 1 https://github.com/facebookresearch/sam-3d-body third_party/sam-3d-body
git -C third_party/sam-3d-body apply ../../patches/sam-3d-body-device.patch

# MediaPipe Pose Heavy (same file the web app loads)
mkdir -p checkpoints/mediapipe
curl -L -o checkpoints/mediapipe/pose_landmarker_heavy.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task

# SAM 3D Body weights are gated: request access on
# https://huggingface.co/facebook/sam-3d-body-vith, wait for approval, then
.venv/bin/hf auth login
.venv/bin/hf download facebook/sam-3d-body-vith --local-dir checkpoints/sam-3d-body-vith
```

The patch also makes it run on Apple GPUs (MPS has no float64: inputs are cast
to float32 and the MHR skeleton model, which computes in float64, runs on the
CPU). Checked against a CPU-only run: keypoints within 1.5 mm, angles within 0.2°.
M1 Pro (32 GB): ~1 s/frame `--mode body`, ~3.8 s/frame `--mode full`, ~6 GB RAM;
CPU only is ~21 s/frame.

SAM 3D Body has no per-point confidence, so the export takes each point's
visibility from MediaPipe on the same frame (same person): a wrist hidden by
the bar still reads as hidden and the app says "uncertain" instead of judging a
guessed joint. Test the exporter (no model needed):

```bash
python3 -m unittest discover -s server/pose3d -p "test_*.py"
```

No person detector is installed (detectron2 is hard to build off CUDA): the
person box comes from MediaPipe, else from the previous frame.

## Use

```bash
# one clip → out/<name>.json (3D keypoints + joint angles from both models, timing)
.venv/bin/python pose3d/run_clip.py path/to/clip.mp4 [--max-frames 30] [--stride 2] [--mode body|full]

# → file the web app loads with "⇪ Nạp kết quả 3D" (MediaPipe's 33-landmark layout, so the analyzers run unchanged)
.venv/bin/python pose3d/export_app.py out/clip.json --model sam3d       # or --model mediapipe

# the same set filmed by several phones at once → how much each model's angles disagree between views
.venv/bin/python pose3d/compare_views.py out/front.json out/diagonal.json out/low.json --sync knee   # elbow for pull-ups
```

## Live upgrade in the web app

```bash
# from the repo root; the web app (localhost) finds it on :8780
server/.venv/bin/python server/pose3d/api.py [--mode body|full] [--stride K]
```

Uploading a clip in the app shows MediaPipe's result at once and sends the clip
here in the background; when SAM 3D Body is done the app switches to it and
lists what changed (e.g. "Rep 1 · Kéo lệch tay: lỗi → đạt"). One clip at a time,
results cached in `jobs/cache/` by the clip's hash. Default `--mode body`
(~1 s/frame on an M1 Pro); `full` adds hand refinement (~4 s/frame).

Speed: by default the service models ~15 frames per second of video
(`--stride 0`; every 2nd frame of a 30 fps clip) and the app interpolates the
frames in between, and on Apple GPUs the ViT backbone runs in float16 instead
of the checkpoint's bfloat16 (~30% faster backbone). Where the time goes per
modelled frame (body mode, M1 Pro): backbone ~0.4–0.6 s, MHR skeleton on the
CPU ~0.3 s (float64, not supported by MPS), the rest ~0.2 s. An NVIDIA GPU is
the next big step. A deployed
page only uses it when built with `VITE_POSE3D_URL`.
