"""CPU-only numerical tests. The fixture is a synthetic color field."""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from matting import extract, proof, ESTIMATE, PLATE, KEEP


class LayerTests(unittest.TestCase):
    def setUp(self):
        self.rgb = np.full((36, 52, 3), [212, 190, 168], np.uint8)
        self.alpha = np.full(self.rgb.shape[:2], 255, np.uint8)
        self.mask = np.zeros_like(self.alpha)
        self.mask[3:32, 6:47] = 255
        self.solid = np.zeros_like(self.alpha)

    def render(self, mode=ESTIMATE, **kwargs):
        options = dict(tint="#f8f4e9", base=.32, detail=.9, cleanup=.97, feather=0)
        return extract(self.rgb, self.alpha, self.mask, self.solid, mode, **(options | kwargs))

    def test_keep_is_straight_rgba_with_no_second_multiplication(self):
        self.alpha[:] = np.arange(self.alpha.size).reshape(self.alpha.shape) % 256
        self.mask[:] = 255
        result, _ = self.render(KEEP)
        np.testing.assert_array_equal(result[..., 3], self.alpha)
        visible = self.alpha > 0
        np.testing.assert_array_equal(result[visible, :3], self.rgb[visible])
        self.assertFalse(result[~visible].any())

    def test_flat_veil_embroidery_soft_edges_and_protected_hole(self):
        self.mask[14:18, 22:26] = 0
        self.mask[:, 6] = 128
        self.solid[10:13, :] = 255
        self.alpha[12, 25] = 77
        out, box = self.render()
        self.assertEqual(box, (6, 0, 41, 36))
        self.assertEqual(out[20, 20, 3], 82)
        self.assertEqual(out[20, 6, 3], 41)
        self.assertEqual(out[12, 25].tolist(), [212, 190, 168, 77])
        self.assertFalse(out[self.mask == 0].any())
        soft, _ = self.render(feather=2)
        self.assertTrue(np.all(soft[..., 3] <= self.mask))
        self.assertFalse(soft[self.mask == 0].any())
        self.assertLess(soft[3, 17, 3], out[3, 17, 3])
        self.assertEqual(proof(self.rgb, self.alpha, out, box).shape[-1], 3)

    def test_detail_delta_and_exterior_colors(self):
        self.rgb[15, 30] = [100, 141, 165]
        one, _ = self.render()
        self.assertGreater(one[15, 30, 3], one[15, 13, 3])
        self.rgb[self.mask == 0] = [0, 0, 0]
        two, _ = self.render()
        np.testing.assert_array_equal(one, two)

    def test_aligned_plate_known_opacity_and_unmix(self):
        plate = np.full_like(self.rgb, [12, 69, 132])
        self.rgb[:] = [72, 99, 152]
        matte = np.full_like(self.mask, 85)
        expected = [192, 159, 192, 85]
        known, _ = self.render(PLATE, plate=plate, matte=matte)
        np.testing.assert_array_equal(known[14, 30], expected)
        inferred, _ = self.render(PLATE, plate=plate, tint="#C09FC0")
        np.testing.assert_array_equal(inferred, known)
        # Coincident plate and material use the opacity prior without NaNs.
        out, _ = self.render(PLATE, plate=self.rgb.copy(), tint="#486398")
        self.assertEqual(out[14, 30].tolist(), [72, 99, 152, 82])

    def test_random_plate_roundtrip_with_unknown_material(self):
        rng = np.random.default_rng(58)
        self.rgb[:] = rng.integers(0, 256, self.rgb.shape)
        plate = rng.integers(0, 256, self.rgb.shape, dtype=np.uint8)
        out, _ = self.render(PLATE, plate=plate)
        a = out[..., 3:] / 255.
        reconstructed = np.rint(a * out[..., :3] + (1-a) * plate)
        self.assertLessEqual(np.abs(reconstructed - self.rgb)[self.mask > 0].max(), 1)

    def test_bad_inputs(self):
        with self.assertRaisesRegex(ValueError, "#RRGGBB"):
            self.render(tint="red")
        with self.assertRaisesRegex(ValueError, "同尺寸"):
            self.render(PLATE, plate=self.rgb[:3])
        with self.assertRaisesRegex(ValueError, "仅用于"):
            self.render(KEEP, matte=self.alpha)
        self.alpha[10, 13] = 120
        with self.assertRaisesRegex(ValueError, "完全不透明"):
            self.render(PLATE, plate=self.rgb)
        self.mask[:] = 0
        with self.assertRaisesRegex(ValueError, "可提取"):
            self.render()


if __name__ == "__main__":
    unittest.main()
