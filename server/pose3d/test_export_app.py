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


if __name__ == "__main__":
    unittest.main()
