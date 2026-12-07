/**
 * All thresholds in one place so they can be tuned against real footage.
 * Angles are in degrees, 3D joint angles from world landmarks
 * (180° = fully straight joint).
 */
export const COMMON_CONFIG = {
  /** Landmark visibility below this is treated as "not seen". */
  minVisibility: 0.5,
  /** A fault must be present this many consecutive frames before it shows. */
  faultMinFrames: 3,
  /** Max reps kept in history. */
  historyLimit: 50,
};

export type BarPosition = "none" | "high" | "low";
export type PullupMode = "strict" | "kipping";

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
  /** Elbow angle change used to detect direction reversal. */
  reboundDeg: 10,

  /** Chin height above the bar line (fraction of image height) needed at the top. */
  chinOverBarMargin: 0.0,
  chinBand: 0.015,
  /** The bar is guessed from the wrists: shrink confidence towards 0.5 by this factor. */
  barFromWristsConfidence: 0.8,

  /** Lockout at the bottom: elbow FLEXION left (degrees, 0 = straight). */
  lockoutElbowFlexion: 25,
  lockoutBand: 5,
  lockoutHoldMs: 600,
  /** Wrists are often hidden by the bar: below this mean visibility the lockout is "uncertain". */
  lockoutMinWristVisibility: 0.7,

  /** Hip horizontal travel during a rep, in torso lengths, above which = swinging. Side view. */
  maxHipSwing: 0.5,
  swingBand: 0.1,
  /** Hip angle (shoulder–hip–knee) below this = knees driven up (kipping). Side view. */
  minHipAngle: 140,
  kipBand: 8,
  /** L/R elbow angle difference that counts as uneven pulling. Front/back view. */
  asymmetryDeg: 20,
  asymmetryBand: 5,
  ...VIEW_YAW,
};

export type SquatConfig = typeof SQUAT_CONFIG;
export type PullupConfig = typeof PULLUP_CONFIG;
export type CommonConfig = typeof COMMON_CONFIG;
