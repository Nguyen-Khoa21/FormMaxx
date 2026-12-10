"""
    python3 -m unittest discover -s server/pose3d -p "test_*.py"
"""

from __future__ import annotations

import unittest

import numpy as np

import export_app

NAMES = sorted({n for n in export_app.MP33_FROM_MHR70 if n})


def fake_record(mp_vis: list[float] | None, mp_shift: float = 0.0) -> dict:
    """A frame with a standing person in the middle of a 1000×1000 picture."""
    rng = np.random.default_rng(0)
    kp2d = np.zeros((len(NAMES), 2))
    pos = {
        "left-shoulder": (520, 300), "right-shoulder": (480, 300),
        "left-hip": (515, 550), "right-hip": (485, 550),
    }
    for i, n in enumerate(NAMES):
        kp2d[i] = pos.get(n, (500 + rng.uniform(-60, 60), 200 + rng.uniform(0, 700)))
    rec: dict = {"i": 0, "sam3d": {"kp3d": np.zeros((len(NAMES), 3)).tolist(), "kp2d": kp2d.tolist()}}
    if mp_vis is not None:
        image = np.full((33, 3), 0.5)
        image[23] = (0.515 + mp_shift, 0.55, 0)
        image[24] = (0.485 + mp_shift, 0.55, 0)
        rec["mediapipe"] = {"image": image.tolist(), "visibility": mp_vis}
    return rec


class SamVisibility(unittest.TestCase):
    def test_takes_mediapipe_visibility_of_the_same_person(self):
        vis = [0.9] * 33
        vis[15] = 0.3  # left wrist hidden by the bar
        f = export_app.sam_frame(fake_record(vis), NAMES, 1000, 1000)
        image_vis = [p[3] for p in f["image"]]
        self.assertAlmostEqual(image_vis[15], 0.3)
        self.assertAlmostEqual(image_vis[11], 0.9)
        self.assertEqual(image_vis[9], 0.0)  # mouth: no SAM point

    def test_ignores_mediapipe_on_someone_else(self):
        f = export_app.sam_frame(fake_record([0.1] * 33, mp_shift=0.3), NAMES, 1000, 1000)
        self.assertAlmostEqual(f["image"][11][3], export_app.SAM_VISIBILITY)

    def test_without_mediapipe_keeps_full_visibility(self):
        f = export_app.sam_frame(fake_record(None), NAMES, 1000, 1000)
        self.assertAlmostEqual(f["image"][11][3], export_app.SAM_VISIBILITY)


def head_record(turn: float) -> tuple[dict, list[str]]:
    """A head 3 m in front of the camera (1000×1000, focal 1000), facing the camera turned by `turn` radians about the vertical."""
    names = NAMES + ["neck"]
    c, s = np.cos(turn), np.sin(turn)
    # Head frame at turn 0: across = −x (the person's left is the picture's right... any handedness), forward = −z (towards the camera), up = −y.
    rot = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    local = {
        "nose": (0, 0.13, 0), "left-eye": (0.03, 0.11, 0.03), "right-eye": (-0.03, 0.11, 0.03),
        "left-ear": (0.075, 0, 0), "right-ear": (-0.075, 0, 0), "neck": (0, -0.03, -0.15),
        "left-hip": (0.1, 0, -0.75), "right-hip": (-0.1, 0, -0.75),
    }
    to_cam = np.array([[-1, 0, 0], [0, 0, -1], [0, -1, 0]], dtype=float).T  # columns: across, forward, up in camera axes
    kp3d = np.zeros((len(names), 3))
    for i, n in enumerate(names):
        kp3d[i] = rot @ to_cam @ np.array(local.get(n, (0, 0, -0.5)))
    cam_t = np.array([0.0, 0.0, 3.0])
    kp2d = 1000 * (kp3d + cam_t)[:, :2] / (kp3d + cam_t)[:, 2:] + 500
    rec = {"i": 0, "sam3d": {"kp3d": kp3d.tolist(), "kp2d": kp2d.tolist(), "cam_t": cam_t.tolist(), "focal": 1000.0}}
    return rec, names


class Chin(unittest.TestCase):
    def test_chin_sits_below_and_in_front_of_the_ears(self):
        for turn in (0.0, 0.6, np.pi):  # facing the camera, three-quarter, from behind
            rec, names = head_record(turn)
            f = export_app.sam_frame(rec, names, 1000, 1000)
            kp3d = np.asarray(rec["sam3d"]["kp3d"])
            chin = export_app.chin_point(kp3d, {n: i for i, n in enumerate(names)})
            # 7.9 cm below the ears' level (y down) and 11 cm forward of them.
            self.assertAlmostEqual(chin[1], 0.0788, places=3)
            ears = (kp3d[names.index("left-ear")] + kp3d[names.index("right-ear")]) / 2
            nose_dir = kp3d[names.index("nose")] - ears
            self.assertAlmostEqual(float((chin - ears) @ nose_dir / np.linalg.norm(nose_dir)), 0.1111, places=3)
            # Projected like the keypoints: 1000 · 0.0788 / z below the picture centre.
            x, y, _, v = f["chin"]
            z = 3.0 + chin[2]
            self.assertAlmostEqual(y, (500 + 1000 * 0.0788 / z) / 1000, places=4)
            self.assertAlmostEqual(x, (500 + 1000 * chin[0] / z) / 1000, places=4)
            self.assertGreater(v, 0.5)

    def test_no_chin_without_the_head_keypoints(self):
        f = export_app.sam_frame(fake_record(None), NAMES, 1000, 1000)  # no neck keypoint, no camera
        self.assertNotIn("chin", f)


if __name__ == "__main__":
    unittest.main()
