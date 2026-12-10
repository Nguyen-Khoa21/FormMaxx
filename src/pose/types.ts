/** A single body landmark. */
export interface Landmark {
  x: number;
  y: number;
  z: number;
  /** 0..1 — how likely the point is visible (not occluded / in frame). */
  visibility: number;
}

/**
 * One detected pose for one video frame.
 *
 * - `image`: normalized image coords (x, y in 0..1, y points DOWN). Use for
 *   screen-space checks like "is the chin above the bar".
 * - `world`: metric 3D coords in meters, origin between the hips, y points
 *   DOWN. Use for joint angles — robust to the person's distance from camera.
 */
export interface PoseFrame {
  image: Landmark[];
  world: Landmark[];
  /** Monotonic timestamp in ms. */
  timestamp: number;
  /** videoWidth / videoHeight — needed to compare x and y distances in `image`. */
  aspect: number;
  /**
   * The chin, in `image` coordinates (z: metres from the hips, like `world`), when
   * the pose model gives one (SAM 3D Body, placed from the whole head, also from
   * behind). MediaPipe's 33 points have no chin: the analyzers then estimate it.
   */
  chin?: Landmark;
}
