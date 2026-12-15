# FormMaxx · Form Tracking Lab

A web test environment for **gym exercise form tracking** based on body joints (pose estimation).
v1 supports **Squat**, **Pull-up** and **Push-up** (standard, on the knees, or hands on a bench) from an **uploaded video**. There is no live webcam mode: accuracy comes first.

Features:

- Every frame of the video is analyzed (the app seeks frame by frame, so nothing is skipped on a slow machine), then the clip can be reviewed
- Skeleton + joint angles (3D, computed from world landmarks) synced to the playhead
- Rep counting + movement phases (state machine with hysteresis)
- Per-rep verdicts for every fault: pass / fail / uncertain (near threshold, joints hidden) / not applicable (wrong camera view or mode)
- Review controls: play/pause, step one real frame, 0.25×/0.5×/1× speed, loop; click a rep in the history to jump to it
- Other people in the frame (someone walking past, a spotter) are ignored: the app follows the athlete over the whole clip, draws everyone else in grey, and frames where the athlete is hidden are skipped. A rep that was largely hidden gets "uncertain" instead of "fail". If it picks the wrong person, click on the athlete in the video
- Each clip is judged from one calibration made over all of its frames: one camera view for the whole set (median body yaw), the side facing the camera, the camera roll (a phone standing a few degrees crooked is levelled before measuring) and the real frame rate
- Debug panel with raw values for threshold tuning (and the clip's view / camera roll)
- Evaluation on labeled videos: export a clip from the app, label each rep, and `npm run eval` reports rep-count errors and per-fault precision / recall / coverage for every pose engine (see [`eval/README.md`](eval/README.md))

## Running it

Requires Node 20+.

```bash
npm install
npm run dev        # http://localhost:5173
npm run test       # unit tests for geometry + analyzers
npm run eval       # score the labeled clips in eval/fixtures (eval/README.md)
npm run build      # typecheck + production build
```

Analysis is slower than real time (every frame is decoded and run through the model). The model (BlazePose Heavy, ~30 MB) is downloaded from Google Storage on first run.

## Technology

| Layer | Choice |
| --- | --- |
| Pose engine | **MediaPipe Pose Landmarker (BlazePose)** via `@mediapipe/tasks-vision`: 33 landmarks + 3D world coordinates (meters), runs in the browser on WebGL/GPU. Only the Heavy (most accurate) variant is used, detecting up to 3 people per frame |
| UI | React 19 + TypeScript + Vite + Tailwind CSS v4 |
| Test | Vitest + synthetic landmark sequences |

### Alternatives considered

| Technology | Strengths | Weaknesses for this project |
| --- | --- | --- |
| **MediaPipe BlazePose** ✅ | 33 points (heels and toes included), has 3D world landmarks, free, runs on web/Android/iOS | No identity across frames when several people are seen (FormMaxx tracks them itself); accuracy drops when the body faces the camera fully side-on |
| TensorFlow.js MoveNet (Thunder/Lightning) | Very fast, stable for fast movement | Only 17 points (no heels/toes), no 3D |
| RTMPose / RTMW (MMPose) via ONNX Runtime Web | High accuracy on COCO benchmarks, has a whole-body variant | Heavier, complex to set up on the web, no ready-made 3D |
| YOLO11-pose (Ultralytics) | Multi-person, good server-side | 17 points, AGPL license, needs a server/GPU |
| Apple Vision 3D body pose / ML Kit Pose | Native on mobile, well optimized | Platform-locked, can't be used on the web |
| Commercial SDKs (QuickPose, Kemtai, Sency…) | Exercise logic built in | Paid, can't customize the logic |

The pose engine sits behind the `PoseEngine` interface (`src/pose/PoseEngine.ts`), so you can swap in another engine without touching the exercise logic.

## Code structure

```
src/
  pose/        PoseEngine interface, MediaPipe implementation, landmark indices
  geometry/    joint angles
  exercises/   pure-TS analyzers (squat, pullup, pushup), config.ts = all thresholds, calibrate.ts = per-clip view/roll/frame rate
  analysis/    poses -> athlete -> verdicts, shared by the app and the evaluation
  eval/        labeled-clip format, scoring and report (runner and fixtures in /eval)
  hooks/       video file source, whole-clip analysis (seek every frame -> detect), playhead sync
  components/  VideoStage, panels, skeleton drawing
  test/        synthetic landmark generator for tests
```

`src/exercises` does not import React or MediaPipe, so it can be reused as-is in a later mobile app or backend.

## Tuning thresholds

All thresholds live in [`src/exercises/config.ts`](src/exercises/config.ts) (depth, torso vs shin, knee-caving FPPA, lockout, swing/kip, push-up body line, … each with an uncertainty band).
Open the **Debug** panel in the app to see the raw values while tuning, then run `npm run test` to make sure the logic is still correct.
The uncertainty bands are still guesses, smaller than the measurement error reported for single-camera pose models. Change thresholds against labeled clips (`npm run eval` suggests a data-driven threshold per fault next to the current one), not against a single video.

## Camera tips

- **Squat:** camera at hip height, **side-on 45–90°**, to measure depth and torso lean. Film **head-on** to check knee valgus.
- **Pull-up:** **head-on or from behind**, with the bar, both arms and the hips in frame. Film from the side to check swing/kip.
- **Push-up:** **side-on with the camera on the floor**, hands to feet in frame, to measure depth, lockout, hip sag/pike, head position and hips lagging on the way up. Film **head-first** (head toward the camera) to check left/right arm asymmetry. With a 3D model (SAM 3D Body / NLF) any angle works. Pick the variant (standard / knees / bench) and the depth rule (elbows to 90° or chest to the floor) above the video; the app warns if the clip looks like a different variant.
- Fit the whole body in frame, use enough light, and avoid loose clothing that hides the joints.
