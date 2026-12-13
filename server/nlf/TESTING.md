# Testing NLF-L — commands

PowerShell, from the repo root (`C:\Users\Admin\FormMaxx`), on branch `nlf-3d`.
Setup and how it works: [README.md](README.md).

## 0. One-time setup (skip if `server\nlf\.venv` and the model file exist)

```powershell
uv venv server\nlf\.venv --python 3.12
```
```powershell
uv pip install --python server\nlf\.venv\Scripts\python.exe -r server\nlf\requirements.txt --index-url https://download.pytorch.org/whl/cu128 --extra-index-url https://pypi.org/simple
```
```powershell
mkdir -Force server\checkpoints\nlf
```
```powershell
curl.exe -L -o server\checkpoints\nlf\nlf_l_multi_0.3.2.torchscript https://github.com/isarandi/nlf/releases/download/v0.3.2/nlf_l_multi_0.3.2.torchscript
```

Check that PyTorch sees the GPU (should print `True NVIDIA GeForce ...`):
```powershell
server\nlf\.venv\Scripts\python.exe -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

## 1. Run NLF on a video

```powershell
server\nlf\.venv\Scripts\python.exe server\nlf\run_nlf.py samples\pull3.mp4
```

Writes `server\out\pull3.nlf.app.json` (the name follows the video). On the RTX 2050:
~0.19 s per frame, ~90 s for `pull3.mp4`; the last line prints the timing as JSON.

Your own video:
```powershell
server\nlf\.venv\Scripts\python.exe server\nlf\run_nlf.py C:\path\to\myset.mp4
```

Useful variants:

| Command | What it does |
|---|---|
| `... run_nlf.py samples\pull3.mp4 --stride 2` | Model every 2nd frame, ~2× faster; the app interpolates the rest |
| `... run_nlf.py samples\pull3.mp4 --max-frames 100` | Only the first 100 frames — a quick smoke test |
| `... run_nlf.py samples\pull3.mp4 --num-aug 5` | Test-time augmentation: smoother poses, ~5× slower |
| `... run_nlf.py samples\pull3.mp4 --fov 70` | Wider camera lens (phone wide-angle); default 55° |
| `... run_nlf.py samples\pull3.mp4 --vis-good 150 --vis-bad 300` | Count more joints as visible (default 120 / 240 mm) |
| `... run_nlf.py samples\pull3.mp4 --out server\out\test.json` | Write somewhere else |
| `... run_nlf.py samples\pull3.mp4 --cpu` | No GPU (very slow) |
| `... run_nlf.py samples\pull3.mp4 --batch 4` | Fewer frames per GPU call, if it runs out of GPU memory |

## 2. Start the web app

```powershell
npm run dev
```

Open http://localhost:5173. If it says *"Found another Vite dev process … (PID N)"*,
a server is already running — just open the URL, or stop it first:
```powershell
Stop-Process -Id N
```

## 3. Load the NLF poses

1. **⇪ Upload video** → the same video (e.g. `samples\pull3.mp4`); wait for MediaPipe.
2. Pick the exercise (pull-up).
3. **⇪ Nạp kết quả 3D** → `server\out\pull3.nlf.app.json`.

The engine reads **NLF-L (SMPL-X)**. A message that the 3D upgrade (port 8780)
is unavailable is expected — that is SAM 3D Body's service, not needed here.

## 4. What to check

- [ ] Skeleton stays on the body — hands on the bar, head at the top of each rep
- [ ] Rep count matches yours (`pull3.mp4`: 7)
- [ ] Chin over bar: pause at the top of each rep — agree with the verdict?
- [ ] Asymmetry: failed 6/7 reps on `pull3.mp4` — do the arms really look uneven?
- [ ] Lockout, kip, swing verdicts
- [ ] Debug panel: camera view and the bar found in the picture
- [ ] Same video without the 3D file (MediaPipe only): note where verdicts differ

## 5. Run the app's tests

```powershell
npx vitest run
```
```powershell
npx tsc --noEmit
```

## Troubleshooting

| Problem | Fix |
|---|---|
| `Unknown builtin op: torchvision::nms` | Use `run_nlf.py` (it imports torchvision before loading); reinstall torchvision from the cu128 index |
| `model loaded on cpu` | CUDA build of PyTorch missing — rerun the `uv pip install` above with `--index-url .../cu128` |
| `CUDA out of memory` | `--batch 4` (or `2`); close other GPU apps |
| Few frames with a pose | Person small or partly out of frame; try `--detector-threshold 0.2` |
| Skeleton offset from the body | Try `--fov 45` or `--fov 70` to match the camera lens |
| App warns the file was made from a different video | Load the JSON made from the same video you uploaded |
