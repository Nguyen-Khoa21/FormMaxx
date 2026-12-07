# Markerless (video-based) motion capture vs marker-based mocap: joint-angle validity for strength exercises, monocular vs multi-view (as of Dec 2026)

Scope note: results were gathered from web search snippets and full-text fetches in Dec 2026. Several PMC/PubMed pages were behind bot checks and the 2026 PRISMA scoping review PDF (arXiv 2609.18667) could not be text-extracted, so some per-joint tables come from search summaries of the papers, not from reading the full tables. Items marked "(older)" are from before 2024.

Rule of thumb used in the literature: a joint-angle error of 5° or less is widely treated as the clinically acceptable threshold — [Frontiers in Digital Health 2026 OpenCap scoping review](https://www.frontiersin.org/journals/digital-health/articles/10.3389/fdgth.2026.1882536/full)

---

## 1. OpenCap (2 smartphones + OpenSim) and OpenCap Monocular: accuracy vs mocap, squat validation

### Takeaway
Two-phone OpenCap gets about 4.5° MAE on average for lower-limb joint angles. Squat-specific RMSE is about 4.5–7° for the lower limbs. Sagittal hip and knee angles are good, while the ankle, transverse-plane rotations and the upper body or trunk are poor. OpenCap Monocular (arXiv March 2026) reports 4.8° MAE from one phone at a 45° anterolateral view, within about 1° of two-camera OpenCap, but it has only been validated on walking, squat and sit-to-stand in 10 young healthy adults.

### Cited Findings
**Original OpenCap (Uhlrich et al., PLOS Comput Biol 2023; older but foundational)**
- 2 iPhones vs marker-based mocap and force plates. n = 10 healthy adults doing walking, squatting, sit-to-stand and drop jumps. Joint-angle MAE was 4.5°, GRF error 6.2% bodyweight, joint moments 1.2% BW·ht. Per-DOF lower-limb RMSE ranged from 2.0° to 10.2° — [OpenCap manuscript (Stanford NMBL)](https://nmbl.stanford.edu/wp-content/uploads/OpenCapManuscript_higherRes.pdf) (figures via search summary; direct PDF fetch failed)

**Independent squat validations**
- J Sports Sci 2024 (squat, hop, jump, side-step): the squat had the lowest error of the tasks, with mean RMSE 7.0° (range 2.9–13.6° across joints). Mean RMSE across all tasks and angles was 6.3° ± 3.5°. Ankle flexion was the worst, at 11.9° mean RMSE. The authors conclude validity "varies widely across joints and tasks" — [J Sports Sci 2024, doi 10.1080/02640414.2024.2415233](https://www.tandfonline.com/doi/full/10.1080/02640414.2024.2415233)
- Same paper/related summary: knee flexion-extension RMSE was 1.4–10.5° (Pearson r 0.94–0.999). A consistent 7.0–10.6° RMSE was reported for sagittal hip and knee flexion across movements — [ResearchGate entry for the same study](https://www.researchgate.net/publication/385217596_Validity_and_reliability_of_trunk_and_lower-limb_kinematics_during_squatting_hopping_jumping_and_side-stepping_using_OpenCap_markerless_motion_capture_application)
- Overhead squat (Meas Phys Educ Exerc Sci 2025, Vol 30 No 1), n = 22 men doing normal squats and simulated faulty squats. Lower body: mean CMC 0.93, RMSE 5.45°. Upper body: CMC 0.48, RMSE 36.7°. Knee, hip and ankle RMSE differed significantly between normal and abnormal squats, so error grows with faulty technique. Caveat: the reference was OptiTrack with only 2 cameras at 60 Hz, which is a weak gold standard — [T&F 10.1080/1091367X.2025.2512361](https://www.tandfonline.com/doi/full/10.1080/1091367X.2025.2512361)
- J Biomech 2024 (lower-limb return-to-sport tasks): grand mean CMC 0.76, MAE 3.85°, RMSE 4.44°. Per-joint MAE was 1.91–5.41° and RMSE 2.39–6.87° — [J Biomech accepted manuscript S0021929024002781](https://www.sciencedirect.com/science/article/am/pii/S0021929024002781)
- An eScholarship thesis on OpenCap reported RMSE of 3.5–11.3° across all joints and tasks — [eScholarship](https://escholarship.org/content/qt2bw98461/qt2bw98461_noSplash_fbd217eb2189ecec58e50d55ed521c9a.pdf)
- A 2026 scoping review of OpenCap validations and applications exists — [PMC13468529](https://pmc.ncbi.nlm.nih.gov/articles/PMC13468529/); [Frontiers Digital Health 2026](https://www.frontiersin.org/journals/digital-health/articles/10.3389/fdgth.2026.1882536/full)

**OpenCap Monocular (arXiv 2603.24733, March 2026; Utah MoBL / Stanford)**
- Pipeline: WHAM monocular 3D pose, then optimization-based refinement (reprojection error, foot sliding and floor-penetration penalties, joint-velocity penalty, consistent floor during contact), then a constrained OpenSim model (33 DOF; knee 6 axes with 5 spline-coupled to flexion), then physics simulation and ML (GaitDynamics) for kinetics. Video-LLaMA3 classifies the activity to tune optimization weights — [arXiv HTML](https://arxiv.org/html/2603.24733v1); [project page](https://utahmobl.github.io/OpenCap-monocular-project-page/)
- n = 10 healthy adults (5 F, 26 ± 4 y). Each did 10 squats, 10 sit-to-stands and 6 walking trials. Result: 4.8° MAE across 18 rotational DOFs and 3.4 cm pelvis-translation MAE. That is 48% better in rotation (p = 0.036) and 69% better in translation (p < 0.001) than a WHAM + IK baseline; the implied baseline is about 9.3° and 11.0 cm. It is within 1° and 2 cm of two-camera OpenCap — [arXiv 2603.24733](https://arxiv.org/html/2603.24733v1)
- Camera view: a 45° anterolateral view was used. Pure frontal and pure sagittal views gave "visually worse" 3D results because of occlusion and a missing plane. The method assumes a static camera, known intrinsics and known participant height — [arXiv 2603.24733](https://arxiv.org/html/2603.24733v1)
- Drift: after 5 sit-to-stands, pelvis drift was 56.9 cm for CV+IK vs 4.9 cm for the refined pose. That is still more than two-camera OpenCap, which triangulates depth — [arXiv 2603.24733](https://arxiv.org/html/2603.24733v1)
- Kinetics: walking vertical GRF MAE was 9.7% BW, vs 13.6% for CV+IK and 12.2–13.5% for two-camera OpenCap. Sit-to-stand knee extension moment MAE was 5.8 Nm (r² 0.64) — [arXiv 2603.24733](https://arxiv.org/html/2603.24733v1)
- Limitations: jumping and flight phases are not supported, only young healthy adults were tested, and out-of-plane motion is hard to estimate — [project page](https://utahmobl.github.io/OpenCap-monocular-project-page/)

### Inferences
- For a back-squat product, 2-phone OpenCap-class accuracy is about 4–7° RMSE for sagittal hip and knee. The ankle (around 12°) and trunk/upper body (up to about 37° in the overhead squat) are not trustworthy without extra work.
- Monocular with heavy biomechanical and physics refinement now approaches 2-camera accuracy for slow, ground-contact movements like squats. The squat is one of only three validated tasks, which is a favorable fit for FormMaxx.

### Gaps
- Per-DOF squat-only MAE for OpenCap Monocular is only in Fig. S1 of the arXiv paper, not in the text. Frontal-plane (hip adduction, knee) values were not retrieved.
- Direct fetch of the original OpenCap PDF failed, so the per-DOF squat table and the camera-number ablation (2 vs 3 vs 5 phones) were not verified.

---

## 2. Commercial and open-source pipelines: Theia3D, Pose2Sim, FreeMoCap, Sports2D, Captury, KinaTrax, BioPose, SKEL

### Takeaway
Multi-camera research and commercial systems (Theia3D with about 8 cameras, Pose2Sim with calibrated multi-view) reach roughly 2–6° error for sagittal lower-limb angles. All of them struggle with transverse-plane rotation (about 9–13°+) and often show a hip-flexion offset. Single-camera 2D tools like Sports2D or raw MediaPipe can produce 17–48° errors in fast sport tasks.

### Cited Findings
**Theia3D**
- Sci Rep 2024 (gait, healthy plus 34 patients, vs CAST marker model): most angles had RMSE under 5° with high correlation. Transverse hip and knee were the worst, with RMSE about 9° and CC about 0.2 and −0.2. In patients, hip/knee rotation was about 9° and pelvic tilt and hip flexion about 6° — [Sci Rep s41598-024-80499-8](https://www.nature.com/articles/s41598-024-80499-8)
- Theia3D systematic review: accuracy is "reasonable" except for hip flexion/extension and transverse rotations. Sagittal-plane RMSE ranged 3.20–16.41° and RMSD 2.20–20.00° across studies. One included study reported RMSD (sagittal/frontal/transverse) of hip 11/2.6/6.9°, knee 3.3/3.2/13.2° and ankle 6.7/8/11.6°. The review's quality checklist rates ≥8 cameras "very good", 6–7 "adequate", 4–5 "doubtful" and ≤2 "inadequate" — [ResearchGate 398325344](https://www.researchgate.net/publication/398325344_The_accuracy_validity_and_reliability_of_Theia3D_markerless_motion_capture_for_studying_the_biomechanics_of_human_movement_A_systematic_review); vendor summary gives typical error of about 2–7° — [Theia blog](https://www.theiamarkerless.com/blog/systematic-review-evaluates-the-accuracy-and-reliability-of-theia3d-markerless-motion-capture)
- 8 movements, including exercise and postural-control movements, n = 10 vs Vicon: ankle and knee angles had Rxy ≥ 0.877 and RMSD ≤ 5.9°, and moments Rxy ≥ 0.934 — [ResearchGate 393073926](https://www.researchgate.net/publication/393073926_Validation_of_markerless_Theia3D_against_marker-based_Vicon_motion_capture_data_of_postural_control_movements_analyzed_through_principal_component_analysis); [ResearchGate 372963046](https://www.researchgate.net/publication/372963046_Markerless_motion_capture_estimates_of_lower_extremity_kinematics_and_kinetics_are_comparable_to_marker-based_across_8_movements)
- Knee OA cohort (Ann Biomed Eng 2026): sagittal hip and knee agreement was good to excellent, while most frontal and transverse angles agreed poorly. ICCs were lower and RMSEs higher in OA patients than controls — [Springer s10439-026-04339-8](https://link.springer.com/article/10.1007/s10439-026-04339-8)
- Boxing with 10 Theia3D cameras: shoulder RMSD 6–12°, and ≥20° for some elbow and wrist DOFs. This matters for upper-body pulling — [search summary of a Theia3D boxing validation; cited via Bennetts thesis context](https://vuir.vu.edu.au/49233/1/BENNETTS_Mark-Thesis_nosignature.pdf) (attribution uncertain; treat as indicative)

**Pose2Sim (open-source, multi-camera + OpenSim)**
- Pagnon et al. 2022 (Sensors, older): mean error over all lower-limb angles was 3.0° walking, 4.1° running and 4.0° cycling, with CMC > 0.85–0.95. A 15° hip offset appeared in running. Caveats: one participant and virtual cameras — [PMC9002957](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9002957/)
- The README claims 2–6° joint-angle error. It also cites a comparison where Pose2Sim had MAE_angle 10.48° vs 11.14° for OpenCap (PA-MPJPE 62.3 vs 77.2 mm); the task was not specified — [GitHub perfanalytics/pose2sim](https://github.com/perfanalytics/pose2sim)

**FreeMoCap**
- Minogue et al. (SSRN preprint), n = 27, body-weight exercises including squat and CMJ, sagittal plane: r ≥ 0.97 for all angles. Knee and ankle RMSE was ≤ 7.69°, and hip RMSE up to 10.99° — [SSRN 5089509](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=5089509)

**Sports2D and MediaPipe (single-camera 2D)**
- Badminton (PLOS ONE 2026, 311,411 frames, Qualisys vs MediaPipe vs Sports2D): joint-angle MAE 17.00–36.28° and RMSE 24.90–48.02°. The authors describe this as limited kinematic accuracy, though consistent patterns could be detected — [PLOS ONE 10.1371/journal.pone.0362967](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0362967)
- StrengthSense dataset: Sports2D elbow and knee angles vs IMU had RMSE of 6–17° (IMU reference, not mocap) — [arXiv 2511.02027](https://arxiv.org/pdf/2511.02027)

### Inferences
- The consistent pattern across vendors is that sagittal flexion/extension is OK, frontal is mixed, and transverse (hip/knee rotation, tibial rotation) is not reliable, even with 8 cameras.
- Error is dominated by the keypoint model's ability to locate hip joint centers and the foot. Hip-flexion offsets of 6–15° are common across Theia3D and Pose2Sim, so absolute hip angles are less trustworthy than knee angles. Relative changes (rep-to-rep) are more robust.

### Gaps
- No marker-based validation numbers were found for Captury, KinaTrax (a baseball pitching system), BioPose or SKEL-based fitting in strength exercises. Searches were not exhaustive on these because of the tool budget.
- No retrieved Sports2D validation against marker-based mocap specifically for squats.

---

## 3. MediaPipe / BlazePose / OpenPose / smartphone apps for squat (knee, hip, trunk, valgus, depth) and upper body (pull-up, overhead, elbow/shoulder)

### Takeaway
Single-camera 2D pose estimation gives usable sagittal knee flexion in squats when the camera is side-on. Typical error is about 5–9° with good ICC, but there are systematic biases of up to about 12–17° that calibration or offset correction can remove. Upper-limb angles (elbow, shoulder) are markedly worse, at about 6–15° RMSE even in good setups and 20–45° in poor views. No study validating a pull-up or chin-up against marker-based mocap was found.

### Cited Findings
**Squat / lower limb**
- MediaPipe BlazePose single camera, knee angle across functional tasks (2026; reference was Kinovea manual 2D annotation, not mocap). For squat with low-confidence frames filtered: RMSE 8.78°, ICC 0.773. Unfiltered: RMSE 25.43°, ICC 0.428. Confidence filtering is critical — [PMC13730411](https://pmc.ncbi.nlm.nih.gov/articles/PMC13730411)
- Pixel-based 2D squat pipeline vs marker-based (MDPI 2025/26): valid hip and knee estimates, but a systematic overestimation, e.g. a mean bias of −17.49° at the right hip — [MDPI 2673-7078/6/1/1](https://www.mdpi.com/2673-7078/6/1/1)
- Quantitative Movement Testing, single smartphone vs optical mocap (arXiv 2606.02301, 2026). Mini-squat left knee flexion had a raw bias of −12.72° (LoA −22.47 to −2.97°) with r = 0.95. After calibration, MAE was 4.30°. Planar (2D) surrogate angles matched better than 3D Euler angles — [arXiv 2606.02301](https://arxiv.org/html/2606.02301)
- Coach's Eye tablet 2D app vs Vicon, FMS deep squat (IJSPT 2015, older): reliable for sagittal hip, knee and ankle. Bland-Altman showed a systematic bias in hip ROM. Vicon reference peak values were hip 87.3°, knee 109.9° and ankle DF 24.1° — [PMC4325286](https://ncbi.nlm.nih.gov/pmc/articles/PMC4325286)
- 2D vs 3D sagittal displacement during single-leg squat: Bland-Altman mean differences were trunk 1.68°, hip 2.60°, knee 0.74° and ankle 3.12°. OpenPose vs Vicon frontal-plane knee valgus error was > 5° near initial contact — [ResearchGate 364090852 (AI pose estimation single-leg squat)](https://www.researchgate.net/publication/364090852_Validity_of_an_artificial_intelligence_human_pose_estimation_model_for_measuring_single-leg_squat_kinematics) (attribution of the 2D-vs-3D numbers within the snippet is uncertain)
- OpenPose literature cited in the Sensors 2025 paper: bilateral squat knee and hip biases of about 5–8°. With a sagittal camera in gait, MAE was hip 4.0°, knee 5.6° and ankle 7.4° — [Sensors 25(3):799, PMC11819822](https://pmc.ncbi.nlm.nih.gov/articles/PMC11819822/); [PLOS Comput Biol gait](https://journals.plos.org/ploscompbiol/article?id=10.1371%2Fjournal.pcbi.1008935)
- 3-camera MediaPipe 3D vs Vicon (deep squat and in-line lunge, n = 6; Sensors 2026 26(21):6773) reports position-level error (calibration RMSE < 3 mm); joint-angle errors not retrieved — [MDPI Sensors 26/21/6773](https://www.mdpi.com/1424-8220/26/21/6773)
- Markerless methods in general (OpenPose, MediaPipe, Pose2Sim) tend to overestimate lower-limb joint angles vs marker-based mocap — [PMC13730411](https://pmc.ncbi.nlm.nih.gov/articles/PMC13730411)

**Upper limb (relevant to pull-up, overhead, rows)**
- MediaPipe vs optical markers, full and partial ROM (Applied Sciences 2026): waveform ICC > 0.91 for the elbow and > 0.94 for the shoulder. Absolute RMSE was 12.76–14.17° for the elbow and 15.14–19.84° for the shoulder. Error rises near maximum flexion when segment vectors become colinear — [MDPI Appl Sci 16/3/1202](https://www.mdpi.com/2076-3417/16/3/1202)
- Viewpoint-dependent markerless tracking vs optoelectronic mocap (Sensors 2026, doi 10.3390/s26196248): shoulder abduction RMSE 9.00–11.23° (best), shoulder rotation 17.68–22.52°, elbow flexion 23.75–30.92° and forearm pronation 30.11–45.69°, depending on camera position — [doi 10.3390/s26196248](https://doi.org/10.3390/s26196248)
- RTMPose with 2 RealSense cameras vs Vicon in stroke survivors (ESOC 2026 abstract): shoulder and elbow flexion r = 0.90–0.99, shoulder RMSE 6.4–12.5° and elbow 11.7–13.4° — [PMC13146649](https://pmc.ncbi.nlm.nih.gov/articles/PMC13146649/)
- Single Azure Kinect with OpenSim IK vs OptiTrack (upper-limb ADLs): shoulder elevation RMSE 8° with IK vs 9° with the coordinate-frame method — [PMC12416023](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12416023/)
- Multi-camera markerless vs Xsens IMU: elbow RMSE about 12°, shoulder < 13° — [MDPI Sensors 26/17/5492](https://www.mdpi.com/1424-8220/26/17/5492)
- OpenPose lunge, 4 oblique views vs marker-based (Sensors 2025): elbow and shoulder RMSE 23.63–37.10°. Elbow Bland-Altman LoA were the widest of all joints in every view — [PMC11819822](https://pmc.ncbi.nlm.nih.gov/articles/PMC11819822/)
- An upper-extremity markerless validation reported median RMSE < 7° for elbow flexion and shoulder horizontal adduction and < 5° for shoulder elevation, but > 10° at 135° and at maximal abduction — [ResearchGate 380981971](https://www.researchgate.net/publication/380981971_Validation_of_Upper_Extremity_Kinematics_using_Markerless_Motion_Capture)

### Inferences
- For squat depth (knee or hip flexion at the bottom), a side-view single phone with confidence filtering and a per-user or global offset calibration is likely good to about 5–9°. That is enough for depth classification (e.g. parallel vs above parallel) if thresholds have a margin of about 10°.
- In a pull-up, the arms are overhead, where error is known to exceed 10° (high shoulder elevation, near-colinear segments at full elbow flexion and extension). Rep counting and ROM gating (chin over bar, elbow lockout) are more robust than absolute elbow and shoulder angles.

### Gaps
- No pull-up, chin-up or lat-pulldown validation against marker-based mocap was found. Overhead tasks were covered only through generic shoulder-elevation studies.
- No marker-validated MediaPipe trunk-lean error for the barbell back squat was found. Barbell and plate occlusion effects were not studied in any retrieved paper.

---

## 4. Monocular depth ambiguity: knee valgus / FPPA, out-of-plane rotation, camera angle, height, distance, fps, resolution, blur

### Takeaway
Frontal-plane knee valgus from a single 2D view (FPPA) is reliable (ICC 0.85–1.0) but its validity against 3D knee abduction in squats ranges from no correlation to good. 2D "valgus" mixes hip internal rotation, knee flexion and tibial rotation. Camera viewing angle changes 2D-pose joint-angle errors several-fold (e.g. a peak knee angle of 51° vs 99° depending on view).

### Cited Findings
- JOSPT 2018 systematic review and meta-analysis (older): single-leg squat 2D FPPA vs 3D knee frontal angle r = 0.127 (p = .094, not significant). Landing tasks r = 0.619 — [JOSPT 10.2519/jospt.2018.8006](https://www.jospt.org/doi/10.2519/jospt.2018.8006)
- Shared variance between FPPA and 3D valgus ranges from 0% to 64% across tasks. Apparent 2D valgus is a combination of sagittal, frontal and transverse motion at the hip and knee — [Frontiers Sports Act Living 2024](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2024.1352286/full)
- Shaharudin et al. (IJSPT, active females, 45° and 60° SLS): FPPA vs 3D valgus r = 0.64–0.78 for the dominant leg, but not significant for the non-dominant 60° SLS. Schurr et al. found r = 0.308 for a 90° SLS, so validity worsens with deeper squats — [IJSPT](https://ijspt.org/wp-content/uploads/2022/05/3-Shaharudin.pdf)
- Salford study (n = 15, SLS and landing): moderate-to-good 2D–3D relationship for FPPA and hip adduction, best in less dynamic tasks. Cites R² = 0.72 for single-leg hop landing — [Salford repository](https://salford-repository.worktribe.com/OutputFile/1492813)
- FPPA reliability: ICC 0.850–0.998. Quantitative FPPA is more reliable and valid than visual assessment — [PubMed 30414788](https://pubmed.ncbi.nlm.nih.gov/30414788/)
- FPPA predicted average frontal knee moment in 5 of 6 tasks but peak moment in only 2 of 6 — [IJSPT](https://ijspt.scholasticahq.com/article/39612-does-the-2d-frontal-plane-projection-angle-predict-frontal-plane-knee-moments-during-stepping-landing-and-change-of-direction-tasks)
- Camera view, OpenPose lunge (Sensors 2025, 4 views vs marker-based): knee RMSE 15.50–29.44° and hip 15.20–25.25°, with the overall average deviation by view at 15.2–36.5°. Peak knee angle at the lunge bottom varied by view: 56.9° (front-right), 51.5° (front-left), 99.3° (back-left) and 68.2° (back-right). Correlation stayed good (knee ICC 0.86–0.96, hip 0.74–0.91), so the shape is preserved but the magnitude is not — [PMC11819822](https://pmc.ncbi.nlm.nih.gov/articles/PMC11819822/)
- 2D frontal vs sagittal markerless capture (OpenPose) vs marker-based is examined in a dedicated paper (older, 2023) — [PMC10635560](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10635560/)
- OpenCap Monocular authors chose a 45° anterolateral view because pure frontal or pure sagittal views lose information for one plane — [arXiv 2603.24733](https://arxiv.org/html/2603.24733v1)
- Viewpoint changed upper-limb RMSE substantially. Elbow flexion was 23.75–30.92° across positions — [doi 10.3390/s26196248](https://doi.org/10.3390/s26196248)

### Inferences
- A consumer app should not report knee valgus "degrees" from a single front camera as a 3D measurement. It can report FPPA or knee-to-foot medial displacement as a 2D screening flag, which is reliable but only moderately valid.
- For 2D-only pipelines, the camera must be aligned perpendicular to the plane of interest: a side view for depth, hip and knee flexion, and trunk lean; a front view for FPPA. Oblique views corrupt 2D angles. For 3D monocular lifting (WHAM-type), a 45° view is preferred.

### Gaps
- No retrieved study quantified the effects of camera height, distance, frame rate, resolution or motion blur on joint-angle error for squats specifically. This needs a dedicated search (e.g. Sensors papers on frame rate and resolution in pose estimation).

---

## 5. Multi-view: 2 vs 3+ cameras, calibration, practicality of a 2-phone setup

### Takeaway
Two well-placed, calibrated cameras can achieve about 4.5–5° RMSE overall. The best geometry is about 70–80° horizontal separation, both cameras on the same side (front or back); poor geometry (about 28° separation) degrades results badly. Theia3D's review rates two cameras "inadequate" for research-grade work. The 2-phone OpenCap setup requires checkerboard calibration and synchronized recording, which makes it practical in a lab or for a coach but awkward for a solo gym user.

### Cited Findings
- Zhao, Zhang & Graham 2026 (Frontiers Sports Act Living 8:1850018): all 28 two-camera pairs from an 8-camera Theia3D rig were processed with Pose2Sim (RTMPose + LSTM marker augmentation) for broad jump, Y-balance, CMJ and L-hop. Front pairs (68.6 ± 17.7° separation) and back pairs (81.0 ± 22.4°) agreed best, especially in the sagittal plane. The best front pair at 69° gave 4.8° RMSE across all joint angles. Same-quadrant pairs (about 28°) were worst, especially for ankle angles and hip rotations. There was a systematic hip-flexion offset vs Theia3D, with RMSE 17–27° despite CMC > 0.90. Y-balance and L-hop had higher dropout from self-occlusion and leaving the field of view. Caveat: the reference was markerless Theia3D, not marker-based — [Frontiers fspor.2026.1850018](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2026.1850018/full); [PMC13402369](https://pmc.ncbi.nlm.nih.gov/articles/PMC13402369/); [Pose2Sim GitHub](https://github.com/perfanalytics/pose2sim)
- The Theia3D systematic review's quality checklist rates ≥8 cameras "very good" and ≤2 "inadequate" — [ResearchGate 398325344](https://www.researchgate.net/publication/398325344_The_accuracy_validity_and_reliability_of_Theia3D_markerless_motion_capture_for_studying_the_biomechanics_of_human_movement_A_systematic_review)
- OpenCap Monocular drifts more than two-camera OpenCap because two cameras compute depth analytically. Joint-angle MAE differs by only about 1° — [arXiv 2603.24733](https://arxiv.org/html/2603.24733v1)
- Pose2Sim with Qualisys cameras and perfect calibration and sync in elite boxing gave CMC > 0.95 for angles, which suggests calibration and sync quality is a major error source — [Pose2Sim GitHub](https://github.com/perfanalytics/pose2sim)

### Inferences
- Moving from 1 phone (with strong priors) to 2 phones buys mostly depth and drift robustness and frontal/transverse reliability, not much sagittal accuracy for squats. For a consumer gym product, a single phone with model-based refinement is the pragmatic default. A 2-phone mode could be an optional "pro" or coach mode.
- If two phones are used, place both on the same side of the lifter (front or back) about 70–80° apart. Avoid pairs closer than about 30° apart.

### Gaps
- No retrieved study gives a clean marker-referenced curve of error vs camera count (2/3/4/8) for squats. The OpenCap paper's 2-vs-3-vs-5 ablation was not verified because the PDF fetch failed.
- No data was retrieved on self-calibration (no checkerboard) accuracy vs checkerboard calibration, or on phone synchronization error.

---

## 6. Physics / biomechanical constraints (musculoskeletal model, joint limits, IK, foot contact)

### Takeaway
Adding a constrained skeletal model and optimization (foot contact, no floor penetration, velocity smoothness, reprojection) roughly halves monocular rotational error (about 9.3° to 4.8° MAE) and cuts translational error by about 69% and drift by about 10×. For single-camera upper-limb work, OpenSim IK gives a modest gain of about 1°.

### Cited Findings
- OpenCap Monocular: refinement + constrained OpenSim model vs WHAM + IK baseline gave 48% lower rotational MAE (about 9.3° to 4.8°, p = 0.036) and 69% lower translational MAE (about 11.0 to 3.4 cm). Pelvis drift after 5 sit-to-stands fell from 56.9 cm to 4.9 cm. Unrefined foot–floor kinematics were not usable for dynamic simulation — [arXiv 2603.24733](https://arxiv.org/html/2603.24733v1)
- Single Azure Kinect + OpenSim IK vs OptiTrack: shoulder elevation RMSE 8° with IK vs 9° without (coordinate-frame method) — [PMC12416023](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12416023/)
- Pose2Sim's 2-camera pipeline uses LSTM marker augmentation, trained on optical marker data, to infer anatomical markers before OpenSim IK. The authors note it as a possible source of systematic offsets, e.g. at the hip — [Frontiers fspor.2026.1850018](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2026.1850018/full)
- Confidence-based frame filtering, a simple quality constraint, improved BlazePose squat knee RMSE from 25.43° to 8.78° (ICC 0.428 to 0.773) — [PMC13730411](https://pmc.ncbi.nlm.nih.gov/articles/PMC13730411)

### Inferences
- For FormMaxx, the biggest cheap wins are confidence filtering, temporal smoothing and fixed bone-length / joint-limit constraints. Full musculoskeletal IK with foot-contact priors is what lifts monocular 3D into the about 5° range for squats.
- Constraints help less for overhead and upper-body tasks, where keypoint error itself (occluded or colinear segments) dominates.

### Gaps
- No quantitative ablation was found for SKEL-based fitting or BioPose against marker-based mocap. Their accuracy for strength exercises is unverified in these notes.
