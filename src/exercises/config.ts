/**
 * All thresholds in one place so they can be tuned against real footage.
 * Angles are in degrees, 3D joint angles from world landmarks
 * (180° = fully straight joint).
 */
export const COMMON_CONFIG = {
  /** Landmark visibility below this is treated as "not seen". */
  minVisibility: 0.5,
  /**
   * A fault must be present this many consecutive frames before it shows, and a
   * per-rep extreme must be held this long. Used as is when the frame rate is
   * unknown (frame by frame); offline, `sustainMs` sets it from the frame rate.
   */
  faultMinFrames: 3,
  /** How long (ms) a per-rep extreme must be held to count: the same at 15, 30 or 120 fps. */
  sustainMs: 100,
  /** Max reps kept in history. */
  historyLimit: 50,
};

/**
 * Picking the athlete out of everyone the model sees (passers-by, spotters).
 * Distances are in torso lengths (mid-shoulder → mid-hip in the image), so they
 * don't depend on how far the person stands from the camera.
 */
export const TRACKING_CONFIG = {
  /** Max frame-to-frame jump (torso lengths + log size change) to stay the same person. */
  matchMaxCost: 0.8,
  /** Extra allowed jump per second the person was not detected. */
  matchCostPerSecondGap: 0.7,
  /** A person missing longer than this starts a new track... */
  maxGapMs: 1000,
  /** ...which is joined back to the athlete if it reappears this close to where they were. */
  stitchMaxCost: 1.2,
  /** Horizontal travel (torso lengths) a lifter normally has; beyond it the person is walking. */
  maxHorizontalDrift: 1.0,
  /** Another person covering this share of the athlete's box hides the athlete. */
  occlusionOverlap: 0.3,
  /** ...but only if they are at least this big relative to the athlete (= not standing behind them). */
  occluderMinSizeRatio: 0.9,
  /** Someone walking past within this distance (torso lengths) of the athlete's box already distorts the athlete's pose. */
  passerByMargin: 0.25,
  /** The athlete missing within this long (ms) of someone else being seen counts as hidden, not just "not found". */
  passerByNearMs: 500,
  /** Up-and-down hip movement (torso lengths) counts towards being the athlete, up to this much. */
  maxActivityBonus: 1,
  /** Tracks shorter than this are model noise, not people. */
  minTrackFrames: 3,
  /** A rep with this share of hidden frames gets "uncertain" instead of "fail" verdicts. */
  occludedRepShare: 0.2,
  /**
   * Someone right in front of the athlete can get merged into the athlete's pose
   * (e.g. arms from one person, shoulders from the other). Left/right are checked
   * only when the athlete's shoulders (or hips) are normally at least this far
   * apart sideways (torso lengths) — not in a side view, where they overlap...
   */
  minSideWidth: 0.3,
  /** ...and a frame whose left/right are reversed by more than this share of the usual width is mixed up. */
  swappedSideShare: 0.25,
  /** "Usual" = median over the frames within this long (ms) before and after, so turning around is not a swap. */
  mixedUpWindowMs: 500,
  /** Mixed-up frames come in bursts: frames between two of them less than this far apart (ms) aren't trusted either. */
  mixedUpGapMs: 200,
};

/**
 * Looking at the whole clip before judging (exercises/calibrate.ts).
 */
export const CALIBRATION_CONFIG = {
  /** Upright frames needed to estimate the camera roll at all. */
  rollMinFrames: 10,
  /**
   * The upright body axis leans this much from posture alone (shoulders a bit
   * ahead of the ankles, a bar on the back): a tilt this small is not corrected.
   */
  rollDeadzoneDeg: 2,
  /** A larger tilt than this is not a camera roll we trust (wrong upright frames). */
  rollMaxDeg: 12,
};

export type BarPosition = "none" | "high" | "low";
export type PullupMode = "strict" | "kipping";
/** standard = on the toes; knee = on the knees; incline = hands on a bench / box. */
export type PushupVariant = "standard" | "knee" | "incline";
/** elbow90 = elbows to 90° (upper arm parallel to the floor); chest = chest (almost) to the floor. */
export type PushupDepth = "elbow90" | "chest";

/**
 * Squat thresholds. Each fault has a threshold and an uncertainty `band`:
 * within ±band of the threshold the rep gets "uncertain" instead of pass/fail.
 * Starting values — tune them against labelled footage (docs/technical-plan.md §8).
 */
/**
 * Camera view bands, as body yaw in degrees (0 = facing the camera, 90 = side-on).
 * Left/right comparisons (asymmetry, knee caving) need both sides in view:
 * front only. Sagittal checks (depth, torso, heel, swing) need side-on.
 * Between the two (a diagonal camera) neither kind is judged.
 */
const VIEW_YAW = {
  frontMaxYaw: 30,
  sideMinYaw: 55,
};

export const SQUAT_CONFIG = {
  /** Knee angle above this = standing (TOP). Kept below the lockout threshold so an unfinished stand still ends the rep. */
  standAngle: 155,
  /** Knee angle below this starts a rep (DESCENT). */
  descentStartAngle: 145,
  /** Knee angle must rise this much above its minimum to count as "coming up". */
  reboundDeg: 8,
  /** If min knee angle never goes below this, it's a partial rep (not counted). */
  partialMaxAngle: 130,
  /**
   * Someone passed in front right at the bottom: the rep still counts (with depth
   * "uncertain") if the knees were seen bent at least this much next to the gap.
   */
  hiddenBottomMaxKnee: 140,

  /**
   * Depth, side view (decisive): hip joint centre below knee joint centre,
   * measured as (hip.y − knee.y) / thigh length in the image. ≥ 0 = deep enough
   * (≈ IPF "hip crease below top of knee").
   */
  depthHipBelowKnee: 0,
  depthHipBelowKneeBand: 0.03,
  /**
   * Depth, other views (fallback): knee FLEXION in degrees (0 = straight).
   * "Thighs parallel" spans roughly 90–110° of flexion, so that whole range is the band.
   */
  depthKneeFlexion: 100,
  depthKneeFlexionBand: 10,

  /** Lockout between reps: knee / hip flexion left at the top (degrees). */
  lockoutKneeFlexion: 15,
  lockoutHipFlexion: 20,
  lockoutBand: 5,
  /** How long the user must stay at the top before the lockout of the last rep is judged. */
  lockoutHoldMs: 600,

  /** Torso leaning further forward than the shin (FMS: torso parallel to tibia or more upright). */
  maxTorsoMinusShin: 15,
  torsoBand: 5,
  /** Extra allowance for each bar position (low-bar squats lean more by design). */
  torsoAllowance: { none: 0, high: 0, low: 10 } as Record<BarPosition, number>,
  barPosition: "none" as BarPosition,

  /** Front view: 2D frontal plane projection angle increase vs standing, in degrees. Screening flag only. */
  valgusFppaIncrease: 10,
  valgusBand: 3,
  /** FPPA is read while the knee is in this inner-angle window (ill-defined when the thigh points at the camera). */
  valgusKneeWindow: [90, 135] as [number, number],
  ...VIEW_YAW,

  /** Heel rise relative to standing baseline (in shin lengths) that counts as lifting. */
  heelLiftDelta: 0.06,
  heelLiftBand: 0.02,
  /** If heel/toe are visible in less than this fraction of rep frames, heel lift is "uncertain". */
  minVisibleFraction: 0.6,

  /** Front view: L/R knee angle difference at the bottom that counts as uneven. */
  asymmetryDeg: 15,
  asymmetryBand: 5,
};

export const PULLUP_CONFIG = {
  /** strict = USMC-style (no kip, no swing); kipping = CrossFit-style (kip/swing allowed). */
  mode: "strict" as PullupMode,
  /** Elbow angle above this = straight-arm dead hang (starts the lockout watch after a rep). Not needed to start counting. */
  hangAngle: 155,
  /**
   * A pull starts when the elbow drops below this AND at least `pullStartDrop`
   * below the straightest it was in this hang (so a hang that only reads ~150°
   * still starts a rep, and a little wobble at 175° does not).
   */
  pullStartAngle: 140,
  pullStartDrop: 15,
  /**
   * A pull also needs the head to rise this much (torso lengths) from its lowest
   * point since the last hang: elbow angles alone are noisy — SAM 3D Body seen
   * from behind swings the elbow 30° while the head stays put, which counted
   * phantom partial reps. A real rep moves the head ~0.8 torso lengths.
   */
  pullStartRise: 0.3,
  /**
   * Arms hidden, head seen (filmed from behind, near the top): the head alone keeps the count
   * going, unless it is this many torso lengths below its lowest dead-hang height (let go of the bar).
   */
  headOnlyBelowHang: 0.25,
  /**
   * Hands more than this (torso lengths) below where they hung have left the bar:
   * the chin is not "over the bar" then (letting go put the wrists under the chin
   * and counted a 0.3 s rep at the end of a set).
   */
  handsOffBarDrop: 0.35,
  /** Elbow angle change used to detect direction reversal. */
  reboundDeg: 10,
  /**
   * Someone passed in front right at the top: the rep still counts (with the chin
   * check "uncertain") if the elbows were seen bent at least this much next to the gap.
   */
  hiddenTopMaxElbow: 110,

  /** Chin height above the bar line (fraction of image height) needed at the top. */
  chinOverBarMargin: 0.0,
  /**
   * Measurement error of chin vs bar. Within it the chin verdict is "uncertain", and the rep
   * still counts: only a chin clearly below the bar (margin − band) makes it a partial rep.
   */
  chinBand: 0.015,
  /** The bar is guessed from the hands (not marked): shrink confidence towards 0.5 by this factor. */
  barFromWristsConfidence: 0.8,
  /**
   * Where the hands hold the bar. An overhand grip holds it at about the knuckles
   * (MediaPipe's index / pinky points), roughly a hand's length above the wrist.
   * Knuckle points farther than this many forearm lengths from the wrist are misplaced and ignored...
   */
  maxKnuckleFromWrist: 0.7,
  /** ...and without them the grip is this many forearm lengths beyond the wrist (wrist→knuckles ≈ 9 cm, forearm ≈ 26 cm). */
  gripFromWrist: 0.35,
  /**
   * Chin from the face: about 1.5 nose→mouth distances below the mouth (adult
   * face: nose tip→mouth ≈ 3 cm, mouth→chin ≈ 4.5 cm). Scales with the face, so
   * tilting the head back changes both alike.
   */
  chinFromMouth: 1.5,
  /** No mouth (seen from behind, or SAM 3D Body, which has no mouth points): chin ≈ ears + this many torso lengths (≈ 11 cm)... */
  chinBelowEarTorso: 0.22,
  /** ...or ≈ nose + this many torso lengths (≈ 7 cm). */
  chinBelowNoseTorso: 0.14,
  /** Ears / nose only give a rough chin: the uncertainty band is this many times wider. */
  roughChinBand: 1.5,

  /** Lockout at the bottom: elbow FLEXION left (degrees, 0 = straight). */
  lockoutElbowFlexion: 25,
  lockoutBand: 5,
  lockoutHoldMs: 600,
  /** Wrists are often hidden by the bar: below this mean visibility the lockout is "uncertain". */
  lockoutMinWristVisibility: 0.7,

  /** Hip fore-aft travel during a rep, in torso lengths, above which = swinging. Side view, or any view with a 3D body model. */
  maxHipSwing: 0.5,
  swingBand: 0.1,
  /** Hip angle (shoulder–hip–knee) below this = knees driven up (kipping). Side view, or any view with a 3D body model. */
  minHipAngle: 140,
  kipBand: 8,
  /**
   * L/R elbow angle difference on the way up that counts as uneven pulling, after
   * removing the steady difference the pose model reads at the dead hang (a far
   * arm often reads 10–20° more bent all set long). Live (frame by frame, no
   * whole clip): front/back view only, raw difference.
   */
  asymmetryDeg: 20,
  asymmetryBand: 5,
  /**
   * Offline, any view: the bar's direction to the camera (scene/barView.ts) lets the
   * arms be compared from an angle. Past this bar yaw (nearly end-on) the far arm is
   * hidden behind the body: not judged.
   */
  maxAsymmetryYaw: 70,
  /** The far arm is measured less well the more the bar turns away: band grows by this per degree of bar yaw (3D body model). */
  farArmBandPerDeg: 0.15,
  /** …and this many times more with MediaPipe (its depth is a guess). */
  roughFarArmFactor: 2,
  /** A dead-hang L/R difference beyond this: the model reads the arms too differently to compare them. */
  maxHangOffset: 25,
  /** Dead-hang frames for that difference: within this many degrees of the straightest hang of the clip. */
  hangOffsetWindow: 10,
  /**
   * Elbow path in the bar's frame (out along the bar, forward across it), L/R difference
   * on the way up beyond the dead hang's, in forearm lengths. Not calibrated on labelled clips: on four
   * ordinary-looking NLF sets the per-rep value stayed ≤ 0.5 (mostly the sideways part), so only a clearly
   * lopsided elbow flare counts.
   */
  elbowPathDiff: 0.65,
  elbowPathBand: 0.1,
  /** Both arms must be seen on at least this share of a rep's frames to compare them. */
  minBothArmsShare: 0.5,
  ...VIEW_YAW,
};

/**
 * Push-up thresholds (docs/technical-plan.md §3.4, research note expert_criteria_pushup.md).
 * Everything is measured in the body's own frame: the body line runs
 * shoulder→ankle (shoulder→knee on the knees) and "down" is across it towards the
 * hands, so camera roll and the camera's direction don't change the numbers.
 * Lengths are relative to the torso (shoulder→hip) or the upper arm.
 */
export const PUSHUP_CONFIG = {
  variant: "standard" as PushupVariant,
  depth: "elbow90" as PushupDepth,

  /** Elbow angle above this = arms straight (TOP). MediaPipe reads straight arms near 150°. */
  topAngle: 150,
  /** A rep starts when the elbow drops below this... */
  descentStartAngle: 140,
  /** ...and the shoulders have come down this share of their height above the hands (elbow alone made phantom reps). */
  startDrop: 0.1,
  /** Elbow angle change that counts as turning around at the bottom. */
  reboundDeg: 10,
  /** Elbow flexion (degrees) a rep must reach to be counted; less is a partial rep (a bob). */
  partialMinFlexion: 50,
  /** Hidden right at the bottom: the rep still counts (depth "uncertain") if the elbow was seen bent this much next to the gap. */
  hiddenBottomMaxElbow: 140,

  /** Depth "elbow90", sagittal (decisive): upper arm at or below parallel to the hand→toe line (degrees, + = below). */
  depthUpperArmDeg: 0,
  depthUpperArmBand: 6,
  /** Depth "elbow90", other views / incline (fallback): elbow flexion at the bottom (degrees). */
  depthElbowFlexion: 90,
  depthElbowFlexionBand: 8,
  /** Depth "chest", sagittal: shoulder above the hand level at the bottom, in upper-arm lengths. */
  chestShoulderAboveHands: 0.4,
  chestBand: 0.1,

  /** Lockout at the top: elbow flexion left (degrees). */
  lockoutElbowFlexion: 20,
  lockoutBand: 5,
  lockoutHoldMs: 600,

  /** Hip below the body line (torso lengths), sustained over the rep. */
  maxHipSag: 0.1,
  hipSagBand: 0.03,
  /** Hip above the body line (torso lengths). */
  maxHipPike: 0.15,
  hipPikeBand: 0.04,
  /** Head dropped or craned from the trunk line (degrees). */
  maxHeadAngle: 25,
  headBand: 10,
  /** Hip sinking further on the way up than at the bottom ("worm"), torso lengths. */
  maxHipLag: 0.06,
  hipLagBand: 0.03,
  /** Bottom frames for that baseline: within this many degrees of the most bent elbow. */
  hipLagBottomWindow: 5,
  /** Hip / ankle / ear seen on less than this share of a rep's frames: that check is "uncertain". */
  minVisibleFraction: 0.6,

  /** L/R elbow difference during the rep, after removing the steady difference at the top. */
  asymmetryDeg: 20,
  asymmetryBand: 5,
  /** 3D body model: arms are compared up to this body yaw; the band grows by this per degree of yaw. */
  maxAsymmetryYaw: 70,
  farArmBandPerDeg: 0.15,
  /** A top L/R difference beyond this: the model reads the arms too differently to compare. */
  maxTopOffset: 25,
  /** Top frames for that difference: within this many degrees of the straightest top of the clip. */
  topOffsetWindow: 10,
  /** Both arms must be seen on at least this share of a rep's frames to compare them. */
  minBothArmsShare: 0.5,

  /** Variant check (prepare): knees above the floor (shin lengths) below this = on the knees... */
  kneeDownMax: 0.2,
  /** ...above this = on the toes. */
  kneeUpMin: 0.3,
  /** Hand line rising more than this (degrees) from the feet = hands on a bench... */
  inclineMinDeg: 12,
  /** ...less than this = hands on the floor. */
  floorMaxDeg: 5,
  ...VIEW_YAW,
};

export type SquatConfig = typeof SQUAT_CONFIG;
export type PushupConfig = typeof PUSHUP_CONFIG;
export type PullupConfig = typeof PULLUP_CONFIG;
export type CommonConfig = typeof COMMON_CONFIG;
