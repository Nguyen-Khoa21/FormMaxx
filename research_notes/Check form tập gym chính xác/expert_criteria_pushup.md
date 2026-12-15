# Expert "ground truth" criteria for the push-up, and how reliably they can be judged (as of Dec 2026)

Scope note: the same questions as `expert_criteria_squat_pullup.md`, for the push-up. Which criteria do rulebooks, test protocols and coaches use? Which have numbers? How far can human raters and single-camera pose models be trusted on them? Research budget: about 14 searches. Several numbers come from search-result snippets or secondary summaries, not from the full paper. These are flagged **(snippet)**.

---

## 1. Depth (range of motion at the bottom)

### Takeaway
There are two families of depth standard, and both are in real use. **"Upper arms at least parallel to the ground"** (≈ 90° elbow) comes from the US Army APFT, the Air Force, and FitnessGram's 90° push-up. **"Chest (or chin) to the floor"** comes from CSEP/ACSM chin-to-mat and the Army AFT hand-release push-up. The 90° standard is the less objective one: raters disagree on it more.

### Cited Findings
- US Army FM 7-22 (2012), App. A, and ATP 7-22.01 (2020): "lowering your entire body as a single unit until your upper arms are at least parallel to the ground". A rep does not count if the soldier fails "to lower your whole body until your upper arms are at least parallel to the ground" — [ATP 7-22.01 (2020)](https://h2f.army.mil/Portals/141/pdfs/unit/ATP%207-22.01.pdf); [APFT, Wikipedia](https://en.wikipedia.org/wiki/United_States_Army_Physical_Fitness_Test)
- Air Force PT: lower "until your upper arms are at least parallel to the floor (elbows bent at 90 degrees)" — [airforce-pt.com](https://airforce-pt.com/events/air-force-push-up-requirements/)
- Cadence / FitnessGram-style 90° test: the body goes down to "a 90-degree angle at the elbows, with the upper arms parallel to the floor". A partner's hand marks the depth — [Topend Sports](https://www.topendsports.com/testing/tests/pushup.htm); [Oregon State HHS 241 lab](https://courses.ecampus.oregonstate.edu/hhs241/four/flex_endurance/muscular_fitness_assess.htm)
- CSEP protocol (reprinted in ACSM materials): from the "down" position, push up to straight arms and return "until the chin touches the mat"; "the stomach should not touch the mat" — [COCC push-up procedure](https://cocc.edu/departments/health-and-human-performance/exercise-physiology-lab/files/push-up_procedure_and_norm.doc); [IDEA Fit](https://www.ideafit.com/muscular-fitness-tests/)
- Army Fitness Test (test of record since June 2025), hand-release push-up: "The chest, hips, and thighs touch the ground as a single unit" — [ATP 7-22.01 (March 2026)](https://armypubs.army.mil/epubs/DR_pubs/DR_a/ARN46104-ATP_7-22.01-000-WEB-1.pdf) **(snippet)**
- NASM: "descend until your chest nearly touches the floor or your elbows bend to approximately 90 degrees, whichever comes first based on mobility" — [NASM exercise library](https://www.nasm.org/resource-center/exercise-library/push-up)
- At full depth the elbow is bent more than 90°. An inverse-kinematics study reports elbow flexion of roughly 98–131° **(snippet)**, and a 2025 scapular-kinematics study used 105° as the bottom — [Inverse kinematics of push-up](https://www.researchgate.net/publication/278391758_Inverse_Kinematics_of_Push-Up_Exercise_Using_Joint_Coordinate_System); [J Orthop Surg Res 2025](https://link.springer.com/article/10.1186/s13018-025-06212-1)

### Inferences
- "Upper arm parallel to the ground" is the definition. "Elbow 90°" is the same thing only when the forearm is vertical. With the hands ahead of or behind the shoulders the two differ, so side-on the upper-arm angle should decide and elbow flexion should be the fallback. (This mirrors squat, where hip-vs-knee decides and knee flexion is the fallback.)
- A chest-to-floor rep puts the shoulder joint only a few cm above the wrist joint. In that mode "shoulder height above the hands", in upper-arm lengths, is the natural measure.
- On an incline the "ground" is not the support, and none of the standards define depth there. Elbow flexion is the only measure that transfers. "Chest to the bench edge" equals "shoulder down to hand level", which works because the hands are on the bench.

### Gaps
- None of the 90° standards gives a tolerance, and no source reports the elbow angle at chest contact as a population norm.

---

## 2. Lockout at the top

### Takeaway
Every test standard requires **fully extended arms** at the top and gives no number.

### Cited Findings
- APFT: "raising your entire body until your arms are fully extended"; a rep fails if you don't "extend your arms completely" — [ATP 7-22.01 (2020)](https://h2f.army.mil/Portals/141/pdfs/unit/ATP%207-22.01.pdf)
- CSEP: "the subject must push up to a straight-arm position" — [COCC](https://cocc.edu/departments/health-and-human-performance/exercise-physiology-lab/files/push-up_procedure_and_norm.doc)
- AFT graders watch for "stopping short of full elbow lockout" — [AFT event guide](https://aftscorecalculator.com/aft-event-guide/) **(secondary)**

### Inferences
- The number has to come from the pose model's own reading of a straight elbow. For pull-up the same reasoning gave elbow flexion ≤ 25° (MediaPipe tops out near 150° inner angle overhead). Push-up arms are in front of the body, not overhead, so a slightly tighter start (≤ 20°) is reasonable and must be checked on clips.

---

## 3. Body line: hips sagging, hips piking, moving as a unit

### Takeaway
All sources agree on a **rigid straight line from head to ankles that moves as one unit**. **No source gives a numeric tolerance** for sag or pike. The FMS trunk-stability push-up and the AFT both treat "chest rises before the hips" (lag / "worming") as a fault separate from a static sag.

### Cited Findings
- APFT: "Your body must remain rigid in a generally straight line and move as a unit while performing each repetition"; a rep fails "if you fail to keep your body generally straight" — [ATP 7-22.01 (2020)](https://h2f.army.mil/Portals/141/pdfs/unit/ATP%207-22.01.pdf)
- AFT: a fault is "failing to maintain a straight body alignment from the head to the ankles throughout the repetition, including extending the neck or arching the back" **(snippet)**. Secondary guides list "sagging hips, piking, bent knees" and "lifting the chest while the hips stay down" ("worming") — [ATP 7-22.01 (2026)](https://armypubs.army.mil/epubs/DR_pubs/DR_a/ARN46104-ATP_7-22.01-000-WEB-1.pdf); [Battle Bunker HRP guide](https://thebattlebunker.com/blogs/logbook/hand-release-push-ups-aft-standards-form)
- FMS trunk stability push-up (Cook 2001): "The body should be lifted as a unit; there should be no 'lag' in the lumbar spine". Score 3 = lifts as a unit with no lag — [FMS guide (Cook 2001)](https://nhfclassroom.com/wp-content/uploads/2023/02/FMS-guide-copy.pdf); [Kiesel et al., PMC2953296](https://pmc.ncbi.nlm.nih.gov/articles/PMC2953296/)
- NASM: "create a straight line from your head to heels, maintaining a neutral spine throughout" — [NASM](https://www.nasm.org/resource-center/exercise-library/push-up)
- Research on push-up trunk kinematics is thin. EMG studies brace the trunk straight rather than measuring it, and a 2025 comparative study notes that push-up trunk mechanics are "markedly underexplored" — [JOSPT 1998](https://www.jospt.org/doi/pdf/10.2519/jospt.1998.28.3.146); [Retos](https://revistaretos.org/index.php/retos/article/download/118076/84609/509006)

### Inferences
- "Generally straight" is measurable as the angle at the hip between the shoulder→hip and hip→ankle segments, with a sign: toward the floor = sag, away = pike. Rough geometry for an adult (torso ≈ 0.5 m, legs ≈ 0.9 m): a 10° bend moves the hip about 5 cm off the shoulder–ankle line. That is about the size of a single-camera pose error, so the uncertainty band must be wide.
- Sag is the safety fault (lumbar extension under load); pike makes the rep easier. A sensible split is sag = error, pike = warn, both tuned on labelled clips.
- Hip lag is a dynamic fault: the body line bends more on the way up than at the bottom. It can be measured as the rise of the sag angle during the ascent over its value at the bottom.

### Gaps
- No study reports pelvic or lumbar angles during push-ups in degrees, normal or faulty.

---

## 4. Head and neck

### Takeaway
Coaches want a **neutral neck in line with the trunk**, with the eyes on the floor a little ahead of the hands. Both directions are named as faults: **craning up (neck extension)** in the AFT, and **dropping the head toward the floor** in the FitAQA taxonomy. There are no numbers.

### Cited Findings
- AFT fault: "extending the neck … to keep the chest off the ground" — [ATP 7-22.01 (2026)](https://armypubs.army.mil/epubs/DR_pubs/DR_a/ARN46104-ATP_7-22.01-000-WEB-1.pdf) **(snippet)**
- The FitAQA form-error taxonomy includes "head reaches forward toward the floor in push-up" — [FitAQA, arXiv 2608.08736](https://arxiv.org/pdf/2608.08736)
- The "head to heels" straight-line cue: [NASM](https://www.nasm.org/resource-center/exercise-library/push-up). Popular guides say to look at the floor 6–12 inches ahead of the hands — [Odin](https://odin.fitness/blog/push-up-progression-beginner-to-advanced) **(non-authoritative)**

### Inferences
- The fault can be measured as the ear's angle off the trunk line (shoulder→ear vs hip→shoulder), with a sign: toward the floor = drop, away = crane. Ears are noisy in MediaPipe, and the head is small relative to the error, so the threshold should be generous and the fault only a warning.

---

## 5. Left/right asymmetry

### Takeaway
"Side to side" is a labelled push-up fault in at least one dataset. Force studies find left/right differences under about 10% in healthy athletes. **No source has a kinematic threshold.**

### Cited Findings
- The QEVD push-up labels include "side to side" (18 of 237 clips) — [exercise-form-evaluator (uses QEVD)](https://github.com/shivshekhar12/exercise-form-evaluator)
- Dual force plates on youth soccer players found push-up asymmetries mostly < 5–10% — [Frontiers 2025](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2025.1510803/xml); [Research Square preprint](https://www.researchsquare.com/article/rs-3973662/v1)
- > 15% has been suggested as the level where injury risk rises (general interlimb literature) — [Bishop et al.](https://www.researchgate.net/publication/322569194_Interlimb_Asymmetries_Understanding_How_to_Calculate_Differences_From_Bilateral_and_Unilateral_Tests)

### Inferences
- From video, the measurable form is the left/right elbow-angle difference during the rep, after removing the steady difference the model reads at the top (the same approach as pull-up). The pull-up starting value (20°, band 5) is a reasonable start. It needs a head-on view, or the 3D model up to a yaw limit.

---

## 6. Variants (knee, incline)

### Cited Findings
- Peak ground reaction force as a share of body mass (Ebben et al. 2011, JSCR, n = 23): hands on a 61 cm box 41%, knee push-up 49%, hands on a 30.5 cm box 55%, regular 64%, feet on a 30.5 cm box 70% — [ISBS paper](https://ojs.ub.uni-konstanz.de/cpa/article/view/4457/4146); [Contreras et al., SCJ "The Biomechanics of the Push-up"](https://www.ovid.com/jnls/nsca-scj/fulltext/10.1519/ssc.0b013e31826d877b)
- The CSEP knee push-up is "legs together, lower legs in contact with mat … back straight … using the knees as the pivotal point". Knee and toe norms are not interchangeable — [COCC](https://cocc.edu/departments/health-and-human-performance/exercise-physiology-lab/files/push-up_procedure_and_norm.doc)

### Inferences
- Knee push-up: the body line runs shoulder → hip → **knee**; everything else is unchanged.
- Incline: the body line and the lockout are unchanged. Depth in elbow-90 mode cannot use the support as "the ground", so it falls back to elbow flexion.

---

## 7. Reliability of human raters, and measurability from video

### Takeaway
Human agreement on push-ups is **weak for the 90° depth criterion** and better with objective markers such as chest contact or a target to touch. Single-camera pose estimation of push-up elbow angles has **large errors** in at least one study. The camera viewpoint is the strongest constraint, and side-on is best.

### Cited Findings
- 90° push-up review: inter-rater reliability 0.10–0.97; on video, intra-rater 0.63–0.97 but inter-rater 0.36–0.56 (Murr 1997) — [Objectivity and Reliability of the 90° Push-Up Test](https://www.researchgate.net/publication/233033233_Objectivity_and_Reliability_of_the_90_Push-Up_Test) **(snippet)**
- 2-minute push-up test: rep-by-rep intra-rater agreement 41.8–84.8%, with "rater drift" (standards loosen over a session) — [Inter-/Intra-rater reliability of the 2-minute push-up test](https://www.researchgate.net/publication/292337294_Inter-Rater_Reliability_and_Intra-Rater_Reliability_of_Assessing_the_2-Minute_Push-Up_Test) **(snippet)**
- 10 experienced raters judging 50 videos: counts differed significantly between raters; agreement on "high-quality technique" averaged 77.5% — [JPES 2023](https://www.researchgate.net/publication/371699503_Objectivity_of_push-up_tests_and_technique_assessment_-_JPES); [follow-up](https://efsupit.ro/images/stories/iulie2023/Art%20209.pdf)
- Baumgartner's revised push-up, with the torso touching the ground, was designed to fix inter-rater problems and reached r = 0.997 — [Revised push-up protocol](https://www.researchgate.net/publication/261579660_Objectivity_Reliability_and_Validity_for_a_Revised_Push-Up_Test_Protocol) **(snippet)**
- MediaPipe vs a motion-capture suit: push-up right-elbow angle errors of about 15–35° across subject/camera conditions — [Accuracy Evaluation of 3D Pose Estimation with MediaPipe Pose](https://www.researchgate.net/publication/374081734_Accuracy_Evaluation_of_3D_Pose_Estimation_with_MediaPipe_Pose_for_Physical_Exercises) **(snippet; the source may mix two papers)**
- Push-ups: keypoint MAE < 30 mm in 70.9% of trials, but only 43% of joint angles within 5° (already in `sota_3d_pose_hmr.md`) — [PMC11566680](https://pmc.ncbi.nlm.nih.gov/articles/PMC11566680/)
- BlazePose on resistance training: "camera viewpoint emerged as the strongest practical constraint" — [arXiv 2608.24384](https://arxiv.org/pdf/2608.24384)

### Inferences
- Bands for depth and lockout should be at least as wide as squat's (±8–10° on elbow angles). Body-line, head and lag faults should stay "warn" or "uncertain" until labelled clips show they separate.
- Chest-to-floor mode is the more reliable criterion for humans; it may also be for the machine, since it is a distance to a support rather than an angle.

---

## 8. Data for evaluation

- **QEVD** (Qualcomm) push-up clips with fault labels: too shallow 31/237, hips raised or sagging 57/237, side to side 18/237, too deep 86/237 (pike and sag labelled together). The license must be checked before use — [exercise-form-evaluator](https://github.com/shivshekhar12/exercise-form-evaluator)
- **Mendeley** "A Multi-View Raw Video Dataset of Seven Fitness Exercises with Good/Bad Form Labels" v2, **CC BY 4.0**. 15 fps, one label per video — same repo as above
- **FitAQA** benchmark: push-up form errors include hip sagging, insufficient depth, head reaching toward the floor, and lower back rounding — [arXiv 2608.08736](https://arxiv.org/pdf/2608.08736)
- The user's own clips, labelled per `eval/README.md`, are the primary set.
