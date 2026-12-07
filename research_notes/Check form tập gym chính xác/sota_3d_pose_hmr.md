# SOTA Monocular 3D Human Pose Estimation & Human Mesh Recovery (HMR) from Video — Accuracy-First Fact Sheet for Gym Exercise Analysis (squat, pull-up), as of Dec 2026

Research date: 2026-12-07. Scope: offline, server-GPU, accuracy-only pipelines for single-camera webcam / phone video.

**How to read the numbers**
- Unit is mm unless noted. Lower is better for MPJPE, PA-MPJPE, PVE, WA-MPJPE, W-MPJPE, RTE (%), jitter/jerk, and foot sliding (FS).
- "Cam-frame" metrics (3DPW, EMDB-1, RICH): PA-MPJPE / MPJPE / PVE.
- "World" metrics (EMDB-2, RICH world): WA-MPJPE_100 / W-MPJPE_100 / RTE.
- Protocols differ between papers: focal length (GT or estimated), training on the 3DPW or RICH train split, joint set (14 H36M joints for 3DPW, 24 SMPL joints for EMDB), and camera source (SLAM, masked DROID-SLAM or GT). Numbers taken from different tables are not always directly comparable.
- **[re-run]** marks a number from a third-party re-evaluation. **[orig]** marks a number from the method's own paper. **[recalled]** marks a number taken from the original paper but not re-fetched this session; verify it before relying on it.

---

## Q1. Leaderboard: which models are top on 3DPW, EMDB, RICH, Human3.6M (camera-frame and world-frame)?

### Takeaway
As of late 2026, the most accurate per-frame body estimators are the large "foundation-scale" image models: Meta's **SAM 3D Body (3DB, Nov 2025)**, **NLF-L (NeurIPS 2024)**, and newer derivatives such as **FAB (Nov 2026)**. On 3DPW they reach about 32–34 mm PA-MPJPE and about 53–55 mm MPJPE, and on EMDB-1 about 38 mm PA-MPJPE and about 62 mm MPJPE. They beat the 2024 video methods (WHAM, TRAM, GVHMR) in camera-frame accuracy.

For world-grounded trajectories, two 2026 approaches lead:
- Diffusion and SLAM-coupled methods: **DuoMo (Meta, CVPR 2026)** and **GravHMR (Nov 2026)**.
- Per-frame SOTA lifted to world space with a camera estimate: SAM 3D Body or FAB plus a world pipeline, which gets about 56 mm WA-MPJPE and about 141 mm W-MPJPE on EMDB-2.

These beat GVHMR (109/273) and TRAM (76–93/222–328) by a wide margin.

### Cited Findings

**Camera-frame: SAM 3D Body paper, Table 2 (official, Meta, arXiv 2602.15989). PA-MPJPE / MPJPE / PVE.**

| Model | 3DPW | EMDB | RICH |
|---|---|---|---|
| HMR2.0b | 54.3/81.3/93.1 | 79.2/118.5/140.6 | 48.1/96.0/110.9 |
| CameraHMR | 35.1/56.0/65.9 | 43.3/70.3/81.7 | 34.0/55.7/64.4 |
| PromptHMR | 36.1/58.7/69.4 | 41.0/71.7/84.5 | 37.3/56.6/65.5 |
| SMPLer-X-H | 46.6/76.7/91.8 | 64.5/92.7/112.0 | 37.4/62.5/69.5 |
| NLF-L+fit | 33.6/54.9/63.7 | 40.9/68.4/80.6 | 28.7/51.0/58.2 (trained on RICH) |
| WHAM (video) | 35.9/57.8/68.7 | 50.4/79.7/94.4 | – |
| TRAM (video) | 35.6/59.3/69.6 | 45.7/74.4/86.6 | – |
| GENMO (video) | 34.6/53.9/65.8 | 42.5/73.0/84.8 | 39.1/66.8/75.4 |
| **3DB-H** | 33.2/54.8/64.1 | 38.5/62.9/74.3 | 31.9/55.0/61.7 |
| **3DB-DINOv3** | 33.8/54.8/63.6 | 38.2/61.7/72.5 | 30.9/53.7/60.3 |

Source: [SAM 3D Body paper](https://arxiv.org/html/2602.15989.pdf)

**SAM 3D Body: other results from the same paper** — [SAM 3D Body paper](https://arxiv.org/html/2602.15989.pdf)
- 2D keypoint PCK@0.05: COCO 86.8 (3DB-H) vs 74.9 for NLF and 80.5 for CameraHMR. LSPET 68.9 vs 53–56 for the others.
- Harmony4D PVE/MPJPE: 41.0/33.9 when Harmony4D is in training. With leave-one-out training it is 63.5/54.0, vs CameraHMR 84.6/70.8, PromptHMR 91.9/78.0 and NLF 97.3/84.9.
- SA1B-Hard Avg-PCK: 3DB 76.6 (73.1 leave-one-out) vs NLF 66.5, CameraHMR 63.0 and PromptHMR 59.0.
- Human-preference study (about 7,800 raters): 3DB won 83.8% of comparisons against NLF, 95.0% against CameraHMR, 97.5% against PromptHMR and 96.2% against HMR2.0b.

**Camera-frame: independent re-run in FAB (arXiv 2611.25801, 19 Nov 2026), same frames and protocol.** PA-MPJPE / MPJPE; fps measured on an RTX 4070 Ti SUPER. Source: [FAB paper](https://arxiv.org/html/2611.25801)

| Method | 3DPW | RICH | fps |
|---|---|---|---|
| TRAM | 36.4/58.8 | 40.0/68.7 | 1.0 |
| GVHMR | 38.4/58.2 | 38.0/66.6 | 9.2 |
| GEM-X (GENMO) | 37.6/59.8 | 35.3/56.4 | 2.0 |
| WHAM | 38.3/63.8 | 42.2/77.9 | 2.8 |
| DuoMo | 36.7/59.4 | 35.0/49.5 | 1.1 |
| PromptHMR | 37.1/59.1 | 37.1/54.5 | 7.9 |
| NLF-L | 35.7/57.7 | 28.1/45.3 | 10.8 |
| SAM 3D Body | 33.7/55.1 | 31.3/50.0 | 8.5 |
| Fast SAM 3D Body | 34.1/55.5 | 31.4/49.8 | 6.7 |
| **FAB-L** | **32.7/53.1** | **27.8/45.5** | 39.2 (TensorRT) |
| FAB-H (SAM 3D Body fine-tune, official MHR→SMPL converter) | 32.4/52.7 | 27.9/46.0 | 0.12 |

**World-frame: same FAB re-run.** EMDB-2 columns are WA-MPJPE / W-MPJPE / RTE% / jerk (10 m/s³) / FS (mm). RICH-191 columns are WA / W / RTE. Source: [FAB paper](https://arxiv.org/html/2611.25801)

| Method | EMDB-2 | RICH-191 |
|---|---|---|
| TRAM | 93.3 / 328.3 / 3.20 / 18.6 / 13.9 | 95.9 / 154.5 / 2.24 |
| GVHMR | 109.1 / 272.8 / 1.90 / 16.1 / 3.4 | 77.1 / 125.1 / 2.34 |
| GEM-X | 114.2 / 270.9 / 2.54 / 35.3 / 4.3 | 79.3 / 128.5 / 2.58 |
| WHAM | 148.8 / 384.5 / 4.63 / 22.0 / 5.9 | 117.5 / 201.9 / 5.06 |
| DuoMo | 67.5 / 167.9 / 1.19 / 9.5 / 3.9 | 55.6 / 83.4 / 1.70 |
| SAM 3D Body | 56.0 / 141.0 / 1.06 / 5.2 / 6.3 | 73.9 / 144.0 / 5.67 |
| NLF-L | 60.4 / 151.8 / 1.14 / 5.7 / 6.9 | 69.7 / 137.2 / 5.72 |
| FAB-L | 57.1 / 147.2 / 1.06 / 5.3 / 6.8 | 65.9 / 132.2 / 5.73 (trained on RICH) |

- FAB also reports SSP-3D body shape (PVE-T-SC): NLF-L 10.9, SAM 3D Body 15.8, FAB-H 10.0. SAM 3D Body's shape estimate is weaker than its pose estimate. — [FAB paper](https://arxiv.org/html/2611.25801)
- FAB reports Harmony4D PA-MPJPE/MPJPE: FAB-L 33.2/42.1, SAM 3D Body 35.3/49.2, NLF-L 48.1/70.0. — [FAB paper](https://arxiv.org/html/2611.25801)
- FAB is an independent personal project by Jinkun Cao. It predicts dense 2D/3D points plus heel, toe, hand and knee contact, then fits SMPL. The page gives no code, license or weights information. — [FAB paper](https://arxiv.org/html/2611.25801)

**GravHMR (arXiv 2611.29614, Nov 2026)**
- A training-free method that couples SLAM and HMR in a shared gravity frame. — [GravHMR](https://arxiv.org/abs/2611.29614)
- EMDB-2: WA-MPJPE_100 57.4, W-MPJPE_100 154.0. RICH: 65.5 and 109.1.
- With masked DROID-SLAM cameras on EMDB-2, W-MPJPE_100 is 189.8 vs TRAM's 222.4.
- Claims a 44.3% W-MPJPE reduction vs GVHMR.

**DuoMo (Meta, CVPR 2026, arXiv 2603.03265)** — [DuoMo GitHub](https://github.com/facebookresearch/DuoMo); [paper](https://arxiv.org/pdf/2603.03265)
- Two-stage diffusion: a camera-space motion diffusion model, then a world-space diffusion model.
- Generates mesh vertices directly rather than SMPL parameters.
- Claims 16% lower world-space error on EMDB and 30% lower on RICH, with EMDB foot skating of 3.7 (GVHMR: 3.5).
- The "w/ height" variant reaches W-MPJPE 167.1 and MPJPE 59.5 on EMDB.
- The demo uses TRAM camera poses.

**Other late-2026 entries (numbers not extracted this session)**
- HiC "Recovering Humans in Context" (arXiv 2612.02040, 1 Dec 2026): an online joint 4D scene + human method. Claims SOTA on EMDB-2 WA/W-MPJPE and on RICH. — [HiC](https://arxiv.org/html/2612.02040)
- Human3R (ICLR 2026): a unified 4D human + scene model. The ViT-S variant gets about 100 mm WA-MPJPE and RTE about 2 at 15 fps. — [Human3R](https://arxiv.org/pdf/2510.06219)
- DanceHMR (May 2026): a hand-aware whole-body video method. Claims 4.2% lower EMDB MPJPE than DuoMo. — [DanceHMR](https://arxiv.org/html/2605.18102v1)
- ExMR (arXiv 2610.26213): extremity motion refinement. Reports the best PA-MPJPE among temporal methods on EMDB-1, though SAM 3D Body's published MPJPE and PVE are lower. — [ExMR](https://arxiv.org/pdf/2610.26213)
- CADENCE (arXiv 2611.26783): temporally coherent whole-body video HMR. Reports SAM 3D Body body PA-MPJPE of 38.06 on EHF, 59.94 on AGORA and 53.77 on UBody. — [CADENCE](https://arxiv.org/pdf/2611.26783)
- OnlineHMR (Mar 2026) is a streaming method. — [OnlineHMR](https://arxiv.org/html/2603.17355v1)

**NLF (Sárándi & Pons-Moll, NeurIPS 2024)** — [NLF search summary / paper](https://arxiv.org/pdf/2407.07532)
- EMDB MPJPE 68.4, vs WHAM 79.7, even though NLF runs frame by frame.
- 3DPW MPJPE 54.1, or 53.2 with temporal smoothing.
- AGORA SMPL-X NMVE 99.2.

**PromptHMR (CVPR 2025)** — [PromptHMR CVPR'25](https://openaccess.thecvf.com/content/CVPR2025/papers/Wang_PromptHMR_Promptable_Human_Mesh_Recovery_CVPR_2025_paper.pdf)
- Single image: 3DPW PA-MPJPE 36.6, PVE 69.4.
- PromptHMR-Vid: 3DPW PA-MPJPE 35.5, PVE 67.3.
- Uses a DINOv2 backbone with GT focal length.

**TokenHMR vs CameraHMR (from the PromptHMR table)** — [PromptHMR CVPR'25](https://openaccess.thecvf.com/content/CVPR2025/papers/Wang_PromptHMR_Promptable_Human_Mesh_Recovery_CVPR_2025_paper.pdf)
- TokenHMR, 3DPW 44.3/71.0/84.6; EMDB 55.6/91.7/109.4. It is clearly behind CameraHMR.
- Another (ICLR 2026 submission) table gives CameraHMR 3DPW 38.5/62.1/72.9, which conflicts with 35.1/56.0/65.9 elsewhere. It may be a different checkpoint. — [OpenReview](https://openreview.net/pdf/2336655afc04b67a8db531dc59276af0e20d7338.pdf)

**[recalled] 2024 world-frame numbers from the original papers**
- TRAM: EMDB-2 WA-MPJPE 76.4, W-MPJPE 222.4, RTE 1.4%. — [TRAM arXiv 2403.17346](https://arxiv.org/abs/2403.17346)
- GVHMR (SIGGRAPH Asia 2024): EMDB-2 WA 109.1, W 274.9, RTE 1.9, jitter 16.5, FS 3.5; RICH WA 78.8, W 126.3. — [GVHMR arXiv 2409.06662](https://arxiv.org/abs/2409.06662)
- The FAB re-run of GVHMR (109.1/272.8) agrees closely.
- The FAB re-run of TRAM (93.3/328.3) is notably worse than TRAM's own 76.4/222.4. That is a protocol discrepancy: camera source and masking differ.

**[recalled] Human3.6M (MotionBERT, ICCV 2023)** — [MotionBERT arXiv 2210.06551](https://arxiv.org/abs/2210.06551)
- MPJPE 39.2 with detected 2D inputs (243 frames), 16.9 with GT 2D.
- 3DPW mesh variant: PA-MPJPE about 40.

### Inferences
- For squat and pull-up analysis, the best accuracy available today is likely SAM 3D Body (or its successors FAB-H / FAB-L) run per frame, followed by temporal smoothing or a world-space refiner. NLF-L is a close second and is better on body shape.
- For world-grounded trajectory, which is less critical for a static-camera gym video, the leaders are DuoMo, GravHMR, and SAM 3D Body + world lifting.
- The 2024 video models (WHAM, TRAM, GVHMR) are no longer SOTA on per-frame pose. GVHMR is still among the best for low foot-skating (FS 3.4).
- Since gym videos are usually shot from a static camera, world-frame accuracy reduces mostly to camera-frame accuracy plus gravity and ground estimation. Camera-frame per-joint accuracy and temporal smoothness matter most.

### Gaps
- No official Papers-with-Code-style leaderboard exists in late 2026: PwC was sunset in 2025. Rankings come from cross-paper tables with protocol differences.
- HiC exact numbers were not retrieved, nor were DanceHMR and ExMR exact numbers.
- GravHMR camera-frame metrics were not retrieved.
- No exercise-specific 3D benchmark result (for example on Fit3D, a gym-exercise mocap dataset) was found for SAM 3D Body or NLF this session. Fit3D should be checked.
- H36M results for the newest image HMR models were not extracted.

---

## Q2. How does MediaPipe BlazePose compare quantitatively?

### Takeaway
BlazePose (lite/full/heavy, 33 landmarks + GHUM-based "world landmarks") is a mobile real-time model. It is not evaluated on 3DPW, EMDB or H36M SOTA tables, so no direct MPJPE comparison exists. Applied studies show:
- It is less accurate than OpenPose on clinical keypoints.
- Its joint-angle errors range from about 2–4° (2D, sagittal, vs manual annotation) to SEM about 11.7° vs marker mocap.
- It breaks down with barbell occlusion and non-sagittal views.

SOTA 3D HMR pipelines refined into a biomechanical skeleton reach about 4.5–4.8° MAE vs mocap on squats and similar activities from one phone.

### Cited Findings
**Against OpenPose**
- Mroz et al. (IEEE BioSMART 2021): BlazePose keypoints deviated from anatomical joint centres more often than OpenPose. The authors judged it not yet viable for clinical assessment. Its keypoints correlated with OpenPose at r = 0.88 ± 0.20. — [Mroz et al.](https://ieeexplore.ieee.org/document/9677850/)
- Frontal-plane knee valgus (BMC Musculoskelet Disord, 2026): OpenPose showed excellent agreement with manual measurement, and BlazePose good agreement with greater variability. — [Springer](https://link.springer.com/article/10.1186/s12891-026-09958-9)

**Joint-angle error**
- Range of motion vs marker mocap (25 participants): BlazePose SEM 11.69°, minimal detectable change 32.40°. — [PMC narrative review](https://pmc.ncbi.nlm.nih.gov/articles/PMC11566680/)
- Push-ups: 70.9% of trials had keypoint MAE under 30 mm, but only 43% of joint angles (elbow, hip, knee) were under 5° error. — [PMC narrative review](https://pmc.ncbi.nlm.nih.gov/articles/PMC11566680/)
- Outdoor running vs manual Kinovea (2D): r = 0.70–0.97, overall MAE about 2.11°, hip MAE 1.81°. — [ResearchGate](https://www.researchgate.net/publication/387482650_Can_BlazePose_Accurately_Assess_Joint_Angles_in_Outdoor_Running_Environments)
- MediaPipe squat thigh-to-vertical angle: MAE 4.3° over 30 samples. — [Springer ICISN 2025](https://link.springer.com/chapter/10.1007/978-981-95-1746-6_10)

**Resistance training** (Turner et al., arXiv 2608.24384, 2026) — [arXiv 2608.24384](https://arxiv.org/html/2608.24384v1)
- Usable frames: squat 99.7%, deadlift 99.0%, bench press only 73.6%.
- The bench-press drop is attributed to barbell occlusion and supine orientation.
- Non-sagittal views distort 2D joint angles.

**[recalled] BlazePose's own paper**
- PCK@0.2: BlazePose Full about 84.1 (AR dataset) and 84.5 (Yoga), vs OpenPose about 87.8 and 83.4. — [BlazePose arXiv 2006.10204](https://arxiv.org/abs/2006.10204)

**Reference points**
- OpenCap Monocular (WHAM + optimization + OpenSim skeleton) reaches 4.8° MAE over 18 joint angles vs marker mocap on squats, sit-to-stand and walking. — [OpenCap Monocular](https://arxiv.org/html/2603.24733v1)
- A GEM-X body-model pipeline reaches 4.50° MAE on the same cohort. — [arXiv 2607.17639](https://arxiv.org/html/2607.17639)

### Inferences
- BlazePose is fine for 2D sagittal-plane rep counting and coarse angles on squats. It is a weak baseline for 3D, for pull-ups (arms overhead, hands occluded by the bar), and for non-sagittal views.
- Its "world landmarks" are a hip-centred, metric-ish 3D regression without a kinematic body model, so bone lengths are not constant.
- The expected gain from moving to SAM 3D Body / NLF plus a biomechanical fit is large in 3D. It is likely smaller for 2D sagittal knee angles.

### Gaps
- No peer-reviewed study was found that evaluates BlazePose GHUM world landmarks on 3DPW, EMDB, H36M or Fit3D with MPJPE alongside HMR SOTA.
- The Scientific Reports 2025 comparison of 11 monocular estimators on exercise was paywalled/redirected, so its per-model numbers were not retrieved. It notes depth errors from self-occlusion. — [Sci Rep 2025](https://www.nature.com/articles/s41598-025-22626-7)
- No BlazePose lite vs full vs heavy 3D error numbers were verified.

---

## Q3. Which methods output body models with anatomically valid joint angles (SMPL, SMPL-X, SKEL, MHR, OpenSim) vs raw keypoints?

### Takeaway
- **Raw keypoints:** ViTPose, RTMPose/RTMW/RTMO, DWPose, Sapiens-pose, MotionBERT, and BlazePose output keypoints only, with no joint-limit model.
- **SMPL / SMPL-X:** most HMR methods (HMR2.0, TokenHMR, CameraHMR, PromptHMR, WHAM, TRAM, GVHMR, NLF, GENMO). SMPL joints are ball joints with no anatomical limits, so knee "abduction" etc. can be non-physiological.
- **MHR (Momentum Human Rig):** SAM 3D Body and FAB-H. MHR has a skeleton decoupled from the surface and was trained with joint-limit penalties.
- **SKEL / OpenSim-compatible:** HSMR (CVPR 2025), SKEL-CF (2025), and OpenCap Monocular (OpenSim) give biomechanically constrained DoFs (e.g., 1-DoF knee) suitable for clinical joint angles.

### Cited Findings
**HSMR (CVPR 2025)** — [HSMR arXiv 2503.21751](https://arxiv.org/pdf/2503.21751); [project](https://isshikihugh.github.io/HSMR/)
- First end-to-end regression of SKEL parameters.
- 3DPW MPJPE/PA-MPJPE 81.5/54.8, about equal to HMR2.0.
- On MOYO extreme yoga poses, MPJPE 104.5 vs about 130 for HMR2.0 + SKEL fit; more than 18 mm better than HMR2.0.
- Avoids joint-limit violations.
- The two-stage HMR2.0→SKEL fitting takes about 3 min per frame.

**SKEL-CF (arXiv 2511.20157)** — [SKEL-CF](https://arxiv.org/html/2511.20157)
- MOYO 85.0 MPJPE / 51.4 PA-MPJPE vs HSMR's 104.5/79.6.
- Includes camera-intrinsic estimation.
- Retraining the HSMR architecture on SKEL-CF's better pseudo-labels alone improves MOYO PA-MPJPE from 79.6 to 53.7.

**SAM 3D Body / MHR** — [SAM 3D Body paper](https://arxiv.org/html/2602.15989.pdf)
- Predicts MHR pose, shape, skeleton and camera parameters.
- Training uses joint-limit penalties; output includes 595 dense keypoints and hands.
- No explicit joint-limit values are given.
- SMPL comparison requires a barycentric MHR→SMPL transfer (FAB uses an official converter, at 0.12 fps). — [FAB](https://arxiv.org/html/2611.25801)

**OpenCap Monocular (arXiv 2603.24733, 2026)** — [OpenCap Monocular](https://arxiv.org/html/2603.24733v1); [project](https://utahmobl.github.io/OpenCap-monocular-project-page/)
- Pipeline: WHAM → optimization refinement → biomechanically constrained OpenSim skeleton → physics simulation and ML for kinetics.
- On 10 adults (walking, squats, sit-to-stand), against marker mocap and force plates: 4.8° MAE rotational DoF, 3.4 cm pelvis translation.
- 48% better rotational accuracy than regression-only WHAM, and within 1° of two-camera OpenCap.

**Direct clinical joint-angle extraction (arXiv 2607.17639)** — [arXiv 2607.17639](https://arxiv.org/html/2607.17639)
- GEM-X (GENMO-family) body-model rotations reach 4.50° pooled MAE over 15 angles on the OpenCap LabValidation set, which includes squats.

**Two-camera OpenCap (PLOS CB 2023), for reference** — [OpenCap PLOS CB](https://journals.plos.org/ploscompbiol/article?id=10.1371%2Fjournal.pcbi.1011462)
- 4.5° MAE, with RMSE 2.0–10.2° across lower-limb DoFs.

**NLF** — [NLF GitHub summary](https://github.com/isarandi/nlf)
- Can query arbitrary points: SMPL/SMPL-X/SMPL+H joints and vertices, COCO and H36M joints.
- Ships the `smplfitter` package for fast SMPL fitting.

**Older baseline: Theia3D (commercial markerless, multi-cam) vs Vicon on 29 powerlifters' back squats** — [J Sports Sci 2026](https://www.tandfonline.com/doi/pdf/10.1080/02640414.2026.2760586)
- Agreement was poor; the authors say the systems are "not interchangeable".
- Vicon itself suffered pelvis and ankle marker occlusion in deep squats.

### Inferences
- For gym form checking, the most defensible joint angles come from fitting the best per-frame HMR output (SAM 3D Body or NLF dense points) into SKEL or an OpenSim model with joint limits. This is the OpenCap Monocular recipe with WHAM swapped for a stronger front-end.
- HSMR and SKEL-CF are attractive for deep squat (extreme flexion), where SMPL regressors produce implausible rotations.

### Gaps
- No SKEL- or OpenSim-based method was found to report results specifically on pull-ups or hanging poses.
- No validation of SAM 3D Body / MHR joint angles against marker mocap was found.
- MHR's joint-limit specification was not retrieved.

---

## Q4. Temporal methods: jitter, occlusion, world trajectories, camera motion

### Takeaway
- **Video methods** use temporal context, which mainly improves smoothness and world trajectory: WHAM (RNN + foot contact), TRAM (SLAM + VIMO), GVHMR (gravity-view coordinates), GENMO/GEM-X (generalist diffusion), DuoMo (dual diffusion), MotionBERT (2D→3D lifting), PromptHMR-Vid, and the 2026 SLAM-coupled methods (GravHMR, HiC, Human3R).
- In 2026 re-runs, per-frame foundation models plus simple smoothing get lower jerk (about 5.2–5.7) than WHAM, TRAM or GVHMR (16–22). GVHMR and DuoMo keep the lowest foot sliding (3.4–3.9 mm).

### Cited Findings
- Jerk on EMDB-2 (10 m/s³): SAM 3D Body 5.2, NLF-L 5.7, FAB-L 5.3, DuoMo 9.5, GVHMR 16.1, TRAM 18.6, WHAM 22.0, GEM-X 35.3. — [FAB](https://arxiv.org/html/2611.25801)
- Foot sliding on EMDB-2 (mm): GVHMR 3.4, DuoMo 3.9, GEM-X 4.3, WHAM 5.9, SAM 3D Body 6.3, NLF 6.9, TRAM 13.9. — [FAB](https://arxiv.org/html/2611.25801)
- DuoMo's world-space diffusion refines globally consistent motion. Its world frame is the first camera pose, which avoids ground-plane alignment errors. — [DuoMo](https://yufu-wang.github.io/duomo/)
- GravHMR couples SLAM and HMR in a shared gravity frame, training-free and plug-and-play. — [GravHMR](https://arxiv.org/abs/2611.29614)
- A 2026 diagnostic study argues that 3DPW, RICH and EMDB contain mostly moderate camera motion. It proposes a K-Pop stress test with high camera dynamics. — [arXiv 2610.19729](https://arxiv.org/pdf/2610.19729)
- SAM 3D Body has no temporal or video mode; it is per image. — [SAM 3D Body GitHub](https://github.com/facebookresearch/sam-3d-body)
- NLF with temporal smoothing improves 3DPW MPJPE from 54.1 to 53.2. — [NLF](https://arxiv.org/pdf/2407.07532)

### Inferences
For a static gym camera, a strong pipeline is likely:
1. Per-frame SAM 3D Body (or NLF-L / FAB).
2. A temporal smoother or motion-prior refiner (DuoMo-style diffusion, or optimization with a SKEL/OpenSim model plus foot-contact constraints).

Camera-motion recovery (SLAM) only matters for handheld phone video.

### Gaps
- Most temporal methods have not been evaluated on fast, explosive motion. Exercise-specific jitter numbers were not found.

---

## Q5. Practical: license, code, GPU, speed

### Takeaway
Nearly every top 3D HMR model is blocked for commercial use by its SMPL/SMPL-X dependency (MPI non-commercial) and/or non-commercial weights:
- NLF: code MIT, weights non-commercial.
- Sapiens: CC BY-NC [recalled].
- SAM 3D Body uses Meta's custom "SAM License" with MHR (not SMPL), which is potentially the most commercially usable SOTA option. Its exact terms must be checked.

The 2D keypoint models (ViTPose, MMPose RTMPose/RTMW/DWPose, MediaPipe) are Apache-2.0 [recalled].

### Cited Findings
**SAM 3D Body** — [GitHub](https://github.com/facebookresearch/sam-3d-body)
- Released 19 Nov 2025 under the "SAM License"; the README does not say whether commercial use is allowed.
- Backbones: DINOv3-H+ (840M) and ViT-H (631M).
- Hugging Face checkpoints require an access request.
- Python API (`setup_sam_3d_body`, `process_one_image`) and `demo.py`. Default detector ViTDet + MoGe2 FOV estimator; SAM3 detector optional.
- Accepts 2D keypoint and mask prompts.
- README numbers: 3DPW MPJPE 54.8, EMDB MPJPE 61.7, RICH PVE 60.3.

**SAM 3D Body speed** — [FAB](https://arxiv.org/html/2611.25801); [Fast SAM 3D Body](https://arxiv.org/pdf/2603.15603)
- About 8.5 fps body-only (eager PyTorch, RTX 4070 Ti SUPER).
- Fast SAM 3D Body (arXiv 2603.15603) runs at 6.7 fps in the same table, with near-identical accuracy.

**NLF** — [isarandi/nlf](https://github.com/isarandi/nlf)
- Code is MIT; PyTorch/TF weights are "noncommercial research use only".
- 10.8 fps (RTX 4070 Ti SUPER) per FAB. — [FAB](https://arxiv.org/html/2611.25801)

**DuoMo** — [DuoMo GitHub](https://github.com/facebookresearch/DuoMo)
- Code at facebookresearch/DuoMo (CVPR 2026); 1.1 fps per FAB.
- Needs external camera poses (TRAM/SLAM) and boxes. License not retrieved.

**Other speeds (RTX 4070 Ti SUPER)** — [FAB](https://arxiv.org/html/2611.25801)
- TRAM 1.0, GVHMR 9.2, GEM-X 2.0, WHAM 2.8, PromptHMR 7.9, FAB-L 39.2 (TensorRT).
- All are usable offline.

**[recalled — verify] Licenses**
- SMPL/SMPL-X/SKEL model files are free for non-commercial research only; commercial licensing is via Meshcapade. — [SMPL-X](https://smpl-x.is.tue.mpg.de/)
- CameraHMR, TokenHMR and PromptHMR are MPI/Meshcapade research releases under non-commercial licenses.
- ViTPose, MMPose and MediaPipe are Apache-2.0.
- Sapiens (Meta, ECCV 2024) uses a CC-BY-NC-style Sapiens license.

**[recalled] 2D keypoint accuracy, for front-end choice**
- ViTPose-G: about 80.9 AP on COCO test-dev. — [ViTPose arXiv 2204.12484](https://arxiv.org/abs/2204.12484)
- RTMW-x: about 70.2 AP on COCO-WholeBody. — [RTMW arXiv 2407.08634](https://arxiv.org/abs/2407.08634)
- DWPose-l: about 66.5 AP on COCO-WholeBody. — [DWPose arXiv 2307.15880](https://arxiv.org/abs/2307.15880)
- Sapiens-2B: 308-keypoint whole-body model, reported above DWPose and RTMW on its Humans-5K benchmark. — [Sapiens arXiv 2408.12569](https://arxiv.org/abs/2408.12569)

### Inferences
- If commercial deployment matters, SAM 3D Body (MHR, not SMPL) plus Apache-licensed 2D models is the only top-accuracy path that might avoid the SMPL non-commercial licence. The SAM License text must be read to confirm.
- All SMPL-based pipelines, including WHAM, GVHMR, TRAM, CameraHMR, PromptHMR, NLF and HSMR/SKEL, need a commercial SMPL/SKEL licence.
- Recommended GPU: SAM 3D Body (DINOv3-H+, 840M params) fits comfortably on a 24 GB RTX 4090 or an A100. At about 8 fps per person, a 60 s 30 fps video (1,800 frames) takes about 4 minutes.

### Gaps
- Exact text of the SAM License was not retrieved, so commercial status is unconfirmed.
- Code licences for GVHMR, WHAM, TRAM and DuoMo were not verified this session.
- Sapiens licence and its 3D capability were not verified. Sapiens does 2D pose, depth, normals and segmentation; it is not an HMR.
- VRAM figures were not found for any model.
- No A100 or 4090 timings were found; only RTX 4070 Ti SUPER timings from FAB.

---

## Q6. Known failure modes relevant to gym exercises

### Takeaway
Documented failure sources are:
- barbell or equipment occlusion (worst for bench press; less so for squat and deadlift);
- non-sagittal camera views for 2D methods;
- monocular depth ambiguity and self-occlusion;
- extreme poses outside the training distribution (where SMPL regressors give implausible joint rotations);
- hand estimates from body models;
- children / atypical body shapes (SAM 3D Body).

SAM 3D Body was explicitly trained with mined hard cases (occlusion, unusual poses), which makes it the most robust candidate. No study specifically tested pull-ups (hanging, arms overhead) with SOTA HMR.

### Cited Findings
- Bench press: only 73.6% usable frames with BlazePose because of barbell occlusion and supine orientation; upper limbs are hardest to track. Squat and deadlift stay above 99% usable. — [arXiv 2608.24384](https://arxiv.org/html/2608.24384v1)
- Monocular estimators on exercise: depth errors come from self-occlusion and the physical limits of monocular depth. — [Sci Rep 2025](https://www.nature.com/articles/s41598-025-22626-7)
- Extreme poses (MOYO yoga): HMR2.0-type SMPL regressors produce unnatural joint rotations and break joint limits. HSMR (SKEL) improves MPJPE by more than 18 mm, and SKEL-CF reaches 85.0 mm. — [HSMR](https://arxiv.org/pdf/2503.21751); [SKEL-CF](https://arxiv.org/html/2511.20157)

**SAM 3D Body**
- Its data engine uses a VLM to mine hard cases (occlusion, unusual poses, extreme scale). Training data is about 7M images, including multi-view Ego-Exo4D, Harmony4D and Goliath, plus synthetic data. — [SAM 3D Body paper](https://arxiv.org/html/2602.15989.pdf)
- Stated limitations: each person is processed independently with no human–object interaction modelling, so the barbell or bar is not modelled. Hands lag hand-only methods. Accuracy is lower across age groups, children included. Keypoint prompts with noise above 0.05 × box size degrade results. — [SAM 3D Body paper](https://arxiv.org/html/2602.15989.pdf)
- Its body shape (SSP-3D PVE-T-SC 15.8) is worse than NLF's (10.9). Loose clothing or extreme body shapes may hurt shape-dependent measures. — [FAB](https://arxiv.org/html/2611.25801)

**Other**
- Marker-based reference systems also fail in deep squat: Vicon pelvis and ankle marker occlusion. Theia3D markerless had poor agreement with Vicon on barbell squats. — [J Sports Sci 2026](https://www.tandfonline.com/doi/pdf/10.1080/02640414.2026.2760586)
- MediaPipe in a strength app (covering squat, bench, deadlift, row, press, pull-up, dips): squat pose accuracy 97.8%, with a 2.1% drop under arm-crossed occlusion. — [MDPI Healthcare](https://www.mdpi.com/2227-9032/14/4/482)
- Current world-frame benchmarks underrepresent fast camera motion, per the 2026 diagnostic study. — [arXiv 2610.19729](https://arxiv.org/pdf/2610.19729)

### Inferences
**Pull-up risks**
- Wrists and hands are occluded by or merged with the bar.
- Arms-overhead poses are rarer in training data.
- Hanging without ground contact breaks foot-contact and gravity priors in WHAM, GVHMR and DuoMo (their foot-skating constraints assume ground contact).
- Per-frame models such as SAM 3D Body and NLF do not rely on contact priors and so may be safer there.
- Feeding 2D keypoint prompts (e.g., wrist positions from a strong 2D model) to SAM 3D Body may help.

**Deep squat risks**
- Thigh–torso self-occlusion and knee hyper-flexion, especially side-on.
- A SKEL/OpenSim fit with joint limits should reduce implausible knee and hip rotations.

**Mirrors**
- Detectors may pick up reflections as extra people. Expect to need person selection or tracking (e.g., the SAM3 detector option or a mask prompt).

### Gaps
- No published evaluation of any SOTA HMR on pull-ups, hanging, or overhead-arm exercise videos was found.
- No mirror-specific failure analysis was found.
- No study of loose gym clothing effects on HMR accuracy was found. ClothHMR (arXiv 2512.17545) addresses clothing but its numbers were not retrieved.
- Fit3D (an exercise mocap dataset) results for modern models were not retrieved. It is the most directly relevant benchmark and should be checked next.
