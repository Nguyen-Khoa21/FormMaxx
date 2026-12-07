# Automated Exercise Form Assessment Methods (beyond hand-tuned angle thresholds), as of Dec 2026

Scope note: research done 2026-12-07 with a limited tool budget (~20 calls). Two key PDFs (Fitness-AQA ECCV'22, FitAQA arXiv 2608.08736) could not be parsed as PDFs; FitAQA was read via its arXiv HTML. Fitness-AQA's own per-error F1 table was NOT read directly. Gaps are listed explicitly. Older (pre-2025) results are marked [older].

## 1. Rule-based vs learned pose-sequence classifiers vs end-to-end video models: reported accuracy per fault

### Takeaway
On controlled lab data, pose-sequence classifiers (GCN on 3D pose) reach ~90% fault-classification accuracy (EC3D), and even simple rules do well there because the faults are exaggerated. On in-the-wild video (Fitness-AQA), subtle faults like knees-inward are hard for everyone: F1 is around 0.4 to 0.5. Off-the-shelf 2D/3D pose features underperform self-supervised, pose-focused representations fine-tuned for the fault. Static faults such as squat depth suit per-frame (image) models better than temporal models.

### Cited Findings
- **EC3D / "3D Pose Based Feedback for Physical Exercises" (Zhao, Kiciroglu et al., ACCV 2022) [older]**: two-branch GCN on DCT coefficients of 3D joint trajectories. The classification branch labels the mistake type; the correction branch outputs a corrected pose sequence, with a feedback module linking the two. Top-1 classification accuracy is **90.9%** and correction success **94.2%** (a correction "succeeds" if the classifier then labels it correct). Training the classifier separately gave 89.8%. Code and data are on GitHub (Jacoo-Zhao). — [arXiv 2208.03257](https://arxiv.org/html/2208.03257v1); [ACCV paper](https://openaccess.thecvf.com/content/ACCV2022/papers/Zhao_3D_Pose_Based_Feedback_For_Physical_Exercises_ACCV_2022_paper.pdf); [project page](https://senakicir.github.io/projects/exercise_feedback.html)
- EC3D contents: 132 squat, 127 lunge and 103 plank sequences, each correct and with mistakes. Squat mistakes: feet too wide, (upper body) bent forward, knees inward. Lunge mistakes: not low enough, knee passes toe. — [arXiv 2208.03257](https://arxiv.org/pdf/2208.03257v1)
- **Rules on EC3D (low-quality source, an unreviewed GitHub PR dated Oct 2026)**: hand-written squat/lunge rules gave 98.6% rep-count accuracy on squats (132 reps), **knees-caving-in F1 = 0.80**, and 99.2% on lunges (127). The PR also notes EC3D's "not low enough" squats still reach about 86° while "correct" squats reach about 57°, so EC3D faults are exaggerated and easy to separate. Treat as anecdotal. — [NutriMove-AI PR #23](https://github.com/Hanzm10/NutriMove-AI/pull/23)
- **Fitness-AQA (Parmar, Gharat, Rhodin, ECCV 2022) [older]**: the authors found pose features from off-the-shelf pose estimators "cannot be reliably used" for detecting subtle form errors, because of unusual poses, occlusion, lighting and clothing. They propose self-supervised pose-contrastive learning and motion disentangling (CVCSPC etc.) on unlabeled in-the-wild video, then fine-tune to separate harmful irregularities from harmless variation. These representations beat off-the-shelf 2D and 3D pose estimators. — [arXiv 2202.14019](https://arxiv.org/abs/2202.14019v2); [ECCV PDF](https://www.ecva.net/papers/eccv_2022/papers_ECCV/papers/136980104.pdf)
- Fitness-AQA reports F1 rather than accuracy because the data are imbalanced. BackSquat was evaluated on knees-inward (KIE) and knees-forward (KFE). Shallow depth is a "static" error, so 2D-CNN image models suit it better than video stacks; its label is glutes above vs below the knee line. — [arXiv 2202.14019](https://arxiv.org/pdf/2202.14019)
- BackSquat knees-inward F1: **CVCSPC 0.5195 vs OpenPose-feature baseline 0.4143**. This comes from a third-party summary site; verify against Table 5.2.1 of the paper. — [Lacuna summary](https://lacuna.tiptreesystems.com/work/domain-knowledge-informed-self-supervised-representations-for-workout-form/wrk_ce4cb73b1188392800b9b2804f01e85d)
- Fitness-AQA also ran a controlled-conditions case study on the **Waseda Squat** dataset, with faults KIE, convex rounded back, concave rounded back, shallow squat and KFE. — [arXiv 2202.14019](https://arxiv.org/pdf/2202.14019)
- **ALEX-GYM-1 (SCITEPRESS 2025)**: hybrid 3D-pose plus vision model scoring squats, lunges and Romanian deadlifts. Average accuracy is **75.34%** on the MMDOS dataset. — [ALEX-GYM-1 paper](https://www.scitepress.org/Papers/2025/136694/136694.pdf)
- **"AI, Spot Me!" (Ital-IA 2025)**: a multimodal LLM correctly told squat from overhead press but "failed to identify the execution errors". Pose-based **GYMetricPose** (3D HPE, per-body-part F1), trained per exercise, served as the baseline. Knees-inward is rare and visually subtle. — [CEUR-WS Vol-4121](https://ceur-ws.org/Vol-4121/Ital-IA_2025_paper_23.pdf)
- **Pose Trainer [older]**: recorded more than 100 videos of correct and incorrect form following personal-training guidelines, and compared geometric heuristics with ML. — cited in [arXiv 2005.03194](https://arxiv.org/pdf/2005.03194)

### Inferences
- For squat, the evidence supports a per-fault decomposition. Use geometric/static features (hip vs knee height, from the best available 3D pose) for depth. Use temporal learned models (GCN/TCN/Transformer on pose sequences, ideally with a self-supervised pretrained encoder) for dynamic faults such as knee valgus and knees forward.
- Results from controlled datasets (EC3D ~91%, rules F1 0.80) are not a guide to in-the-wild accuracy (Fitness-AQA F1 ~0.5 for KIE). An accuracy-maximizing system should control capture conditions (camera angle, distance, framing) to stay close to the lab regime.
- Rules and learned classifiers can be complementary. Rules are strong on gross, well-defined faults like depth; learned models matter for subtle faults where pose noise dominates.

### Gaps
- Exact per-fault F1 tables from Fitness-AQA (KFE, shallow squat, OHP and BarbellRow faults, Waseda results) were not retrieved: the PDF could not be parsed.
- Per-mistake EC3D accuracies (Table 2) were not retrieved.
- I found no head-to-head paper comparing ST-GCN, Transformer, TCN and LSTM on the same squat-fault dataset with per-fault F1.

## 2. Datasets (size, labels, license, label provenance)

### Takeaway
No public pull-up form-fault dataset was found. Candidate squat datasets are Fitness-AQA (in-the-wild, expert-labeled, non-commercial), EC3D (lab 3D, small), Waseda Squat, FLEX (2025, 20 weight-loaded actions, sEMG + 3D pose, 7,512 samples) and FitAQA (2026, 30 bodyweight exercises, 38-error taxonomy). Rehab datasets (KIMORE, UI-PRMD) use continuous scores rather than fault labels.

### Cited Findings
- **Fitness-AQA**: BackSquat, BarbellRow and OverheadPress, curated from social media (YouTube and Instagram, per a summary site). Expert trainers labeled common errors, and an extra unlabeled set is provided for self-supervision. Access is by request form under a license PDF, and the README says "This dataset shall only be used for non-commercial purposes." The paper itself is CC BY-NC-SA 4.0. — [GitHub](https://github.com/ParitoshParmar/Fitness-AQA); [arXiv](https://arxiv.org/abs/2202.14019v2); [Lacuna summary](https://lacuna.tiptreesystems.com/work/domain-knowledge-informed-self-supervised-representations-for-workout-form/wrk_ce4cb73b1188392800b9b2804f01e85d)
- **EC3D**: 132 squat, 127 lunge and 103 plank 3D sequences with mistake labels (see section 1). — [arXiv 2208.03257](https://arxiv.org/html/2208.03257v1)
- **FLEX (Yin, Gu, Parmar et al., arXiv 2506.03198, June 2025)**: 20 weight-loaded fitness actions, 40+ hours, **7,512 samples** (billed as the largest AQA dataset). Multimodal (sEMG + 3D pose), multiview, multiple skill levels, with fine-grained annotations and a Fitness Knowledge Graph of key action steps. Multimodal data, multiview data and fine-grained annotations all improved performance. — [HF paper page](https://huggingface.co/papers/2506.03198); [GitHub](https://github.com/HaoYin116/FLEX_AQA_Dataset)
- **FitAQA (Zheng et al., arXiv 2608.08736, 2026, CC BY 4.0 paper)**: 2,219 videos, 5,512 QA instances, 30 bodyweight exercises. 38 form errors across six dimensions (alignment, symmetry, stability, coordination, tempo, completeness). Two sports-science experts built the taxonomy; three sports-college students annotated and experts reviewed. Expert cross-check agreement was 98.4% exact-answer on perception and 97.3% mIoU on temporal intervals. — [arXiv 2608.08736](https://arxiv.org/html/2608.08736v2)
- **QEVD (Qualcomm, Panchal et al., arXiv 2407.08101, 2024) [older]**: QEVD-FIT-300K for pre-training. QEVD-FIT-COACH has 149 train and 74 test videos, 23 exercises and about 2,484 timestamped feedback instances for streaming coaching. — [arXiv 2407.08101](https://arxiv.org/html/2407.08101); [BioCoach](https://arxiv.org/html/2603.26938v1)
- **LLM-FMS (Xing et al., PLOS ONE 2025)**: 1,812 keyframe images from 45 subjects, 15 action representations of 7 Functional Movement Screen movements. FMS experts standardized per-keyframe scoring criteria (joint positions, angles, distances). — [PLOS ONE](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0313707); [PMC](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11896072/)
- **Fit3D-derived pair set (FormCoach, arXiv 2508.07501, 2025)**: Fit3D multi-view clips segmented into single reps and paired as reference/user. The evaluation set is 1,700 pairs across 22 exercises. Expert annotators wrote corrections of under 15 words, released on Hugging Face. — [arXiv 2508.07501](https://arxiv.org/html/2508.07501)
- **EgoExo-Fitness**: used as a keypoint-guideline-verification benchmark. — [arXiv 2604.08294](https://arxiv.org/html/2604.08294v1)
- **KIMORE**: 78 subjects (44 healthy, 34 with motor dysfunction), 5 exercises with clinical scores. **UI-PRMD**: 10 exercises. — [search summary of rehab literature](https://link.springer.com/article/10.1007/s11517-025-03372-4)
- **Virtual-Squat (synthetic)**: 240 videos from 10 avatars × 6 executions (1 correct, 5 incorrect: arms not raised, too low, knees not bent, upper-body tilt, too fast) × 4 rotations/translations. Motion was hand-animated; the real test set is Office-Squat (OpenPose). — [arXiv 2102.10034](https://arxiv.org/pdf/2102.10034); [PubMed 36274912](https://pubmed.ncbi.nlm.nih.gov/36274912/)
- **Pull-ups**: the only data found is UCF101 pull-up clips used for recognition and rep counting: 101 pull-up videos and 12,707 keypoint frames, with no fault labels. — [arXiv 2005.03194](https://arxiv.org/pdf/2005.03194)

### Inferences
- For pull-up fault detection (kipping, partial ROM, chin not over bar, incomplete lockout), FormMaxx will likely need its own labeled data. Many pull-up faults are ROM and tempo faults, which geometric features detect well, for example chin above bar, elbow extension at the bottom, and hip and knee swing amplitude.
- Fitness-AQA's non-commercial license limits it to research or benchmarking for a commercial product. FLEX and FitAQA licenses were not confirmed.

### Gaps
- Fit3D/AIFit (CVPR 2021) details were not retrieved: size, license and AIFit's feedback accuracy.
- MM-Fit, FineGym and UI-PRMD specifics, and Fitness-AQA labeled/unlabeled counts, were not retrieved.
- FLEX and FitAQA licenses were not confirmed.
- No public pull-up form-fault dataset was found; this is absence of evidence, not proof none exists.

## 3. Action Quality Assessment (AQA) literature: score regression, contrastive ranking, reference comparison, feedback

### Takeaway
Sports AQA (diving, gymnastics) has matured to Spearman ρ ≈ 0.94–0.95 on FineDiving and MTL-AQA using contrastive regression against exemplars (CoRe lineage) and procedure-aware parsing. Rehab AQA on KIMORE and UI-PRMD uses skeleton GCN/CNN regressors with MAD ≈ 0.13 (KIMORE). Skeleton methods beat RGB for exercise assessment. Comparing against a reference rep is a core, well-supported design.

### Cited Findings
- FineDiving baselines without step annotations: USDL 0.8913, MUSDL 0.8978, **CoRe 0.9061** (Spearman ρ). — [arXiv 2312.11024](https://arxiv.org/pdf/2312.11024)
- TSA (FineDiving, CVPR 2022) improved ρ by 6.23%, 4.98% and 2.94% over USDL, MUSDL and CoRe respectively. — [arXiv 2204.03646](https://arxiv.org/pdf/2204.03646)
- FineParser (CVPR 2024) beats CoRe by 1.27% ρ and 0.0546 relative-ℓ2. **FineCausal (CVPRW 2025): ρ = 0.9447 on FineDiving-HM**, versus FineParser's 0.9435. — [FineParser](https://arxiv.org/pdf/2405.06887); [FineCausal](https://openaccess.thecvf.com/content/CVPR2025W/CVSPORTS/papers/Han_FineCausal_A_Causal-Based_Framework_for_Interpretable_Fine-Grained_Action_Quality_Assessment_CVPRW_2025_paper.pdf)
- RICA2 (ECCV 2024): rubric-informed, calibrated AQA (calibrated uncertainty); SOTA on FineDiving, MTL-AQA and JIGSAWS, with +0.94% ρ on FineDiving. — [arXiv 2408.02138](https://arxiv.org/pdf/2408.02138)
- Uncertainty-driven AQA (UD-AQA) claims SOTA ρ on MTL-AQA among CNN-backbone methods. — [arXiv 2207.14513](https://arxiv.org/html/2207.14513)
- A visual-transformer + biomechanical-constraints model reports ρ 0.9512 on MTL-AQA and 0.9247 on FineDiving. Its SOTA claim is questionable versus older CoRe/TPT numbers (see Gaps). — [PMC13376193](https://pmc.ncbi.nlm.nih.gov/articles/PMC13376193/)
- Rehab AQA results (MAD, lower is better):

  | Model | KIMORE MAD | UI-PRMD MAD |
  |---|---|---|
  | CNN-SE with SHAP explanations (MBEC 2025) | **0.127** | 0.014 |
  | C-GNN (EAAI 2025) | 0.132 | 0.029 |

  A contrastive-learning AQA network (IEEE TNSRE 2023) notes that skeleton-based methods beat RGB-based ones on KIMORE. — [CNN-SE](https://link.springer.com/article/10.1007/s11517-025-03372-4); [C-GNN](https://www.sciencedirect.com/science/article/abs/pii/S0952197625008334); [TNSRE 2023](https://doi.org/10.1109/tnsre.2023.3317411)
- **Reference-rep comparison in fitness coaching**: BioCoach's motion-quality context uses cycle detection, **reference alignment** and constraint checks to produce text on current joint angles and violations. Removing this context dropped LLM-Bio-Acc from **3.26 to 2.04**, the largest ablation effect. — [arXiv 2603.26938](https://arxiv.org/html/2603.26938v1)
- FormCoach frames assessment as a user rep versus an expert reference rep (paired single-rep clips). — [arXiv 2508.07501](https://arxiv.org/html/2508.07501)
- HieroAction: general VLMs "still lag behind specialized AQA models on fine-grained metrics." — [arXiv 2508.16942](https://arxiv.org/pdf/2508.16942)

### Inferences
- For rep scoring, a contrastive or exemplar-relative design (score relative to a coach-verified reference rep, aligned per phase via cycle detection or DTW) is the best-supported pattern. It also yields interpretable per-phase deviations for feedback.
- Calibrated-uncertainty AQA (RICA2, UD-AQA) gives a principled base for abstaining on low-confidence reps.

### Gaps
- CoRe (ICCV 2021) and TPT (ECCV 2022) numbers on MTL-AQA were not verified from primary sources; ~0.95 and ~0.96 ρ are recalled figures. No direct DTW-vs-learned-alignment comparison was found for gym exercises.

## 4. Vision-language / video-LLM judges vs pose-based methods

### Takeaway
As of late 2026, general VLMs are poor form-fault detectors. On Fitness-AQA squat/OHP errors, Gemini 3.1 Pro and Qwen3-VL-235B score about **0.52–0.56 balanced accuracy (chance 0.50)**. On FitAQA, the best judgement F1 is 72.1 (Gemini 3.1 Pro), against 54.1 for uniform random. VLMs show a strong "looks correct" bias and high hallucination rates (74–97% in FormCoach). Supplying correct perception raises VLM judgement F1 dramatically (GPT-5.5: 57.8 → 94.4). Supplying explicit biomechanics as text works (BioCoach), whereas skeleton overlays or raw keypoints mostly do not. Best pattern: pose/biomechanics model detects; LLM verbalizes.

### Cited Findings
- **"Can VLMs Judge Action Quality?" (arXiv 2604.08294, 2026)**, balanced accuracy unless noted:

  | Benchmark (random) | Qwen3-VL-235B Instruct | Qwen3-VL Thinking | InternVL3.5-241B | Gemini 3.1 Pro |
  |---|---|---|---|---|
  | Fitness-AQA error detection, squat + OHP avg (0.50) | 0.5557 | 0.5224 | 0.5296 (thinking 0.5131) | 0.5596 |
  | EgoExo-Fitness guideline verification (0.50) | 0.5733 | | | 0.5167 |
  | LLM-FMS VQA (0.431) | 0.4725 | | | 0.6029 |
  | FineFS regression, Spearman ρ (0.0) | ≈0.20 | ≈0.28 | ≈0.20 | ≈0.27 |
  | MTL-AQA regression, Spearman ρ (0.0) | 0.23 | | 0.26 | 0.06 |

  - Contrastive reformulation on Fitness-AQA stayed near chance: 50.6% Qwen, 52.5% Gemini, 47.2% InternVL.
  - Gemini on EgoExo-Fitness rose to 0.6002 with cropping and 0.5825 with skeleton overlays.
  - Gemini on LLM-FMS rose to 0.6260 with in-context learning; its contrastive LLM-FMS accuracy was 80.1%.
  - Skeleton overlays and skeleton-only renders lowered Fitness-AQA accuracy for most models.
  - Models over-predict "correct" and are swayed by guideline phrasing. Reasoning traces cite prior knowledge of how the exercise "should" look.
  - Conclusion: VLMs are near random on most tasks, and no prompt, preprocessing or model was consistently effective.

  — [arXiv 2604.08294](https://arxiv.org/html/2604.08294v1)
- **FitAQA (arXiv 2608.08736, 2026)**:
  - Judgement F1: **Gemini-3.1-pro-preview 72.1** (best) and GPT-5.5 57.8, against uniform random 54.1. All open-source models (Qwen3-VL, Qwen3.5, InternVL3.5, Gemma-4, VideoLLaMA3) fall below random F1.
  - MLLM recall is at most 48.3% and lower than precision, so models miss errors.
  - Perception: Gemini 54.3 Q-MAcc against an always-correct baseline of 43.2.
  - Temporal grounding: GPT-5.5 is best at R@0.7 27.0 and mIoU 47.5. Models find the right exercise but the wrong rep.
  - **Oracle test**: with ground-truth perception given, GPT-5.5's judgement F1 rises from 57.8 to **94.4**; Gemma-4-31B reaches 76.3 and Qwen3.5-27B 78.2.
  - The authors conclude visual perception is the bottleneck.
  - Claude was not evaluated, and no pose-based baseline was run.

  — [arXiv 2608.08736](https://arxiv.org/html/2608.08736v2)
- **FormCoach (arXiv 2508.07501, 2025)**: reference-vs-user rep pairs from Fit3D (1,700 pairs). Accuracy and hallucination scores are graded by GPT-4.1, so self-grading bias is possible for GPT models.

  | Model | Accuracy | Hallucination |
  |---|---|---|
  | GPT-4.1 | 58.2% | 74.3% |
  | o4-mini | 56.2% | 94.0% |
  | Claude Opus 4 | 49.6% | 82.8% |
  | Qwen2.5-VL-7B | 46.6% | 94.4% |
  | InternVL2.5-8B | 46.4% | 93.6% |
  | VideoLLaMA3 | 44.8% | 76.0% |
  | Gemini-2.0-Flash | 43.8% | 97.3% |

  Hallucination is defined as flagging a nonexistent error. No pose baseline was run. — [arXiv 2508.07501](https://arxiv.org/html/2508.07501)
- **VidDiff (ICLR 2025)**, video action differencing including fitness. Closed-set: GPT-4o 53.5, Gemini-1.5-Pro 57.7, and harder splits are no better than chance. Open-set: GPT-4o 41.7 vs Gemini 28.3. — [arXiv 2503.07860](https://arxiv.org/html/2503.07860)
- **QEVD-FIT-COACH streaming feedback** (LLM-Acc is a 1–5 LLM-judged score):
  - Zero-shot video LLMs: 1.29–2.16.
  - Fine-tuned Stream-VLM: 2.45, T-F 0.56.
  - FitCoachPipe (Qwen3.5-based, VAR workshop, not directly comparable split): 2.96 → 3.09, T-F 0.495 → 0.586.

  — [arXiv 2407.08101](https://arxiv.org/html/2407.08101); [FitCoachPipe](https://varworkshop.github.io/assets/pdf/14.pdf)
- **BioCoach (arXiv 2603.26938, Mar 2026)**, a hybrid:
  - Inputs: HSMR+SKEL 3D kinematics (46-D joint angles), an MLP that selects the top-12 joints per exercise, morphometrics (height, mass, girths) written as text, and motion-quality text (cycle detection, reference alignment, constraint checks), feeding LLaMA-2-7B.
  - QEVD-bio-fit-coach: LLM-Bio-Acc 1.72 → **3.26** and LLM-Acc 1.86 → 3.12 versus Stream-VLM.
  - Original QEVD: LLM-Acc 2.56 vs 2.45.
  - Ablations: no motion-quality context 3.26 → 2.04; no morphometrics 3.07; no DoF selection 3.14.
  - Limitations: depends on 3D reconstruction quality; no hallucination analysis.

  — [arXiv 2603.26938](https://arxiv.org/html/2603.26938v1)
- **LLM-FMS**: expert rule features (joint position, angle, distance) are injected into the LLM prompt for fine-grained scoring plus explanation. — [PLOS ONE](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0313707)
- GPT-4o with few-shot prompting on Kinect-derived feature sequences (REHAB24-6, UI-PRMD squat) worked well for squat, but the lack of a seed hurt reproducibility. — [arXiv 2505.18412](https://arxiv.org/pdf/2505.18412)
- Soccer-shot VLM study (ICCVW 2025): feeding raw keypoint trajectories instead of handcrafted descriptors was "visibly worse"; feature engineering remains valuable. — [ICCVW 2025](https://openaccess.thecvf.com/content/ICCV2025W/SAUAFG/papers/Noworolnik_Assessing_the_Quality_of_Soccer_Shots_from_Single-Camera_Video_with_ICCVW_2025_paper.pdf)
- "AI, Spot Me!": an MLLM failed at squat/OHP error detection where a per-exercise pose model (GYMetricPose) worked. — [CEUR-WS](https://ceur-ws.org/Vol-4121/Ital-IA_2025_paper_23.pdf)
- X-AQA (arXiv 2611.28548, late 2026) unifies AQA with MLLMs and multi-domain training on QEVD and LLM-FMS. Numbers were not retrieved. — [arXiv 2611.28548](https://arxiv.org/pdf/2611.28548)

### Inferences
- Do not use a VLM or video-LLM as the fault detector. Use it only as the explanation and feedback layer, fed with computed, handcrafted biomechanical descriptors as text, not overlays or raw keypoints. The FitAQA oracle result (F1 94.4 given correct perception) and the BioCoach ablation both point to this split.
- VLM bias toward "correct" (low recall) is the opposite of what a safety-minded coach needs. Even as a second opinion, VLM "no fault" verdicts should carry little weight.

### Gaps
- No paper found evaluates Claude on FitAQA or Fitness-AQA, or GPT-5/Gemini 3 on pull-ups specifically.
- No direct same-dataset comparison exists between a fine-tuned pose classifier and frontier VLMs on squat faults; FitAQA and 2604.08294 omit specialist baselines.
- I found no published accuracy for specialized fitness VLMs.

## 5. Hybrid designs, personalization, uncertainty/abstention

### Takeaway
The strongest 2025–26 evidence favors hybrid pipelines: 3D kinematics, then explicit biomechanical features and constraint checks against a reference rep, then a learned classifier or scorer, then an LLM for language. Personalization via body-shape morphometrics gives a measurable but modest gain. Calibrated-uncertainty AQA methods exist, but I found no fitness-specific abstention study.

### Cited Findings
- BioCoach morphometrics (height, mass, chest, waist, hip from SMPL/SKEL shape) helped: LLM-Bio-Acc 3.07 without, 3.26 with. Per-exercise joint selection helped too: 3.14 without, 3.26 with. — [arXiv 2603.26938](https://arxiv.org/html/2603.26938v1)
- ALEX-GYM-1 is a hybrid 3D pose + vision model (75.34% average accuracy on MMDOS). — [SCITEPRESS 2025](https://www.scitepress.org/Papers/2025/136694/136694.pdf)
- Fitness-AQA's fine-tuning goal is to separate "harmful irregularities" from "harmless variations": a learned tolerance to individual style. — [arXiv 2202.14019](https://arxiv.org/abs/2202.14019v2)
- RICA2 (calibrated, rubric-informed scores with uncertainty) and UD-AQA (uncertainty-driven) are candidate bases for confidence-aware scoring. — [RICA2](https://arxiv.org/pdf/2408.02138); [UD-AQA](https://arxiv.org/html/2207.14513)
- CNN-SE rehab assessment uses SHAP per time step for interpretable features. — [MBEC 2025](https://link.springer.com/article/10.1007/s11517-025-03372-4)
- Personalization via a reference rep: a Virtual-Squat-style setup has an expert-supervised correct execution serve as the per-user reference for later feedback. — [PubMed 36274912](https://pubmed.ncbi.nlm.nih.gov/36274912/)

### Inferences
- Practical recipe for FormMaxx:
  - Per-user baseline or calibration rep, plus anthropometric normalization (limb-length ratios, femur/torso length) to set personal thresholds.
  - Explicit features fed to a small learned classifier per fault.
  - Abstain when pose-keypoint confidence or 3D-reconstruction quality is low, or the camera view is unsuitable for that fault (for example, knee valgus needs a frontal view). BioCoach lists occlusion, loose clothing and extreme viewpoints as failure modes.

### Gaps
- I found no study quantifying accuracy gains from per-user calibration or abstention (coverage/accuracy curves) in gym-exercise fault detection.

## 6. Commercial systems: disclosed accuracy and methods

### Takeaway
Commercial vendors disclose almost nothing about fault-detection accuracy. The only independently validated figures found concern joint-angle measurement (Kemtai), not fault classification.

### Cited Findings
- Kemtai's own claims:
  - 2 cm average deviation versus Vicon 3D mocap, tracking 111 body points.
  - The footnote source is "Kemtai data on file... ALYN. March 2025", which suggests an unpublished, internal study despite a "peer-reviewed" claim on the FAQ.
  - The company says it is FDA-listed and CE-marked.

  — [Kemtai homepage](https://kemtai.com/); [Kemtai FAQ](https://kemtai.com/faqs/)
- Independent Kemtai study (Nedović et al., Montenegrin J Sports Sci Med, Sept 2024), on an iPhone 12 mini versus an EasyAngle goniometer:
  - Reliability: ICC 0.91 for knee flexion and 0.93 for hip extension; typical error about 2.4°.
  - It possibly overestimates, especially hip extension.

  — [MJSSM 2024](https://www.mjssm.me/clanci/MJSSM_September_2024_Nedovic.pdf)
- No validation studies were found for Tempo, Tonal, Sency, QuickPose, Mirror, Peloton Guide, Zing, Onyx or Form Lift. Searches returned only Kemtai material and press reviews. — [search results incl. Tom's Guide review](https://www.tomsguide.com/reviews/kemtai-app)
- A US patent describes "Synthesis of exercise guidance training data": video converted to 32 3D keypoints and labeled good or bad form. The assignee was not confirmed. — [USPTO 12364905](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12364905)

### Inferences
- Vendor "accuracy" claims are about keypoint or angle precision, not fault-detection precision and recall, so they are not comparable to research F1. FormMaxx should define its own per-fault precision and recall evaluation.

### Gaps
- Methods and accuracy for Tempo (3D camera), Tonal, Sency, QuickPose, Peloton Guide, Zing, Onyx and Form Lift were not found. Further vendor-specific searches are needed.

## 7. Labeled data requirements, active learning, synthetic data

### Takeaway
Existing fault datasets are small: hundreds to a few thousand clips per exercise. Self-supervised pretraining on unlabeled exercise video measurably improves fault F1 (Fitness-AQA). Synthetic avatar data exists for squat faults (Virtual-Squat, 240 videos) and for fitness poses (InfiniteForm, 60k SMPL-X images), but I found no strong evidence that rendered-SMPL fault data alone transfers well to real users.

### Cited Findings
- Fitness-AQA uses an extra unlabeled in-the-wild set for self-supervised pose-contrastive and motion-disentangling pretraining. This beats off-the-shelf pose features (KIE F1 0.52 vs 0.41, from the third-party summary). — [arXiv 2202.14019](https://arxiv.org/abs/2202.14019v2); [Lacuna](https://lacuna.tiptreesystems.com/work/domain-knowledge-informed-self-supervised-representations-for-workout-form/wrk_ce4cb73b1188392800b9b2804f01e85d)
- EC3D reaches ~91% with only ~100–130 sequences per exercise, but in controlled 3D capture. — [arXiv 2208.03257](https://arxiv.org/html/2208.03257v1)
- Virtual-Squat: synthetic avatars allow faulty executions "that could be harmful for real people to perform". Continual learning goes from synthetic to real Office-Squat data. — [arXiv 2102.10034](https://arxiv.org/pdf/2102.10034)
- InfiniteForm: 60k Blender-rendered images with 1–5 SMPL-X avatars each in fitness poses, with segmentation, depth and shape labels, but no fault labels. — [arXiv 2110.01330](https://arxiv.org/html/2110.01330.pdf)
- In-context examples were the most reliable VLM improvement in 2604.08294: LLM-FMS 0.6029 → 0.6260. — [arXiv 2604.08294](https://arxiv.org/html/2604.08294v1)

### Inferences
- A pose-sequence classifier per fault is data-efficient compared with end-to-end video models: EC3D-scale data (~100+ labeled reps per fault class) suffices in controlled settings.
- Fault injection in pose space (perturbing correct 3D rep trajectories, e.g. adding knee adduction or truncating ROM) is a cheap augmentation idea. However, it is not validated in the sources found.

### Gaps
- I found no learning-curve study (fault F1 vs number of labeled reps) for gym exercises.
- I found no active-learning study for exercise form.
- I found no paper on synthetic SMPL fault-injection for squat or pull-up with real-world transfer results.
