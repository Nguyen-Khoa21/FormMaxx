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

export const SQUAT_CONFIG = {
  /** Knee angle above this = standing (TOP). */
  standAngle: 160,
  /** Knee angle below this starts a rep (DESCENT). */
  descentStartAngle: 150,
  /** Knee angle must rise this much above its minimum to count as "coming up". */
  reboundDeg: 8,
  /** Knee angle at/below this = deep enough (≈ thighs parallel). */
  depthAngle: 100,
  /** If min knee angle never goes below this, it's a partial rep (not counted). */
  partialMaxAngle: 130,
  /** Hip-crease-below-knee tolerance in image space (fraction of image height). */
  hipBelowKneeTolerance: 0.01,
  /** Torso angle from vertical above which we warn about leaning forward. */
  maxTorsoLean: 45,
  /** Front view: knee-to-knee / ankle-to-ankle width below this = knees caving in. */
  valgusRatio: 0.8,
  /** Shoulder width / torso length above this = facing camera (front view). */
  frontViewRatio: 0.45,
  /** Heel rise relative to standing baseline (in shin lengths) that counts as lifting. */
  heelLiftDelta: 0.06,
  /** Front view: L/R knee angle difference at the bottom that counts as uneven. */
  asymmetryDeg: 15,
};

export const PULLUP_CONFIG = {
  /** Elbow angle above this = dead hang. */
  hangAngle: 155,
  /** Elbow angle below this starts the pull. */
  pullStartAngle: 140,
  /** Elbow angle change used to detect direction reversal. */
  reboundDeg: 10,
  /** Head point must be this far above the wrists (fraction of image height) to count as "over the bar". */
  chinOverBarMargin: 0.0,
  /** Hip horizontal travel during a rep, in shoulder widths, above which = swinging. */
  maxHipSwing: 0.5,
  /** Hip angle (shoulder–hip–knee) below this = knees driven up (kipping). */
  minHipAngle: 140,
  /** L/R elbow angle difference that counts as uneven pulling. */
  asymmetryDeg: 20,
};

export type SquatConfig = typeof SQUAT_CONFIG;
export type PullupConfig = typeof PULLUP_CONFIG;
export type CommonConfig = typeof COMMON_CONFIG;
