"""Numerical checks for edge-aware skin fills. No checkpoint or GPU required."""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from skin import correct, guide, smart_guide


class SkinContactTests(unittest.TestCase):
    tones = "#C89385 #E2C2BC #F4E6E5"

    def setUp(self):
        self.img = np.full((92, 128, 3), 245, np.uint8)
        self.mask = np.zeros(self.img.shape[:2], np.uint8)
        self.mask[12:82, 36:78] = 255
        self.img[:46, 78:] = [243, 226, 223]
        self.img[46:, 78:] = [220, 180, 174]

    def base(self, join=True, sheer=False):
        return guide(self.img.copy(), self.mask, self.tones, sheer, join=join)

    def test_contact_follows_highlights_and_shadows(self):
        new = self.base()
        old = self.base(False)
        self.assertTrue(np.array_equal(new[self.mask==0], self.img[self.mask==0]))
        for y in (28,65):
            def jump(im):
                return np.abs(im[y,77].astype(float)-im[y,78]).mean()
            self.assertLess(jump(new), 3.)
            self.assertLess(jump(new), jump(old))
        self.assertGreater(int(new[28,68,1])-int(new[65,68,1]), 24)

    def test_no_contact_preserves_fallback_and_sheer_mode(self):
        self.assertTrue(np.array_equal(self.base(True,True),self.base(False,True)))
        self.img[:,78:93]=245
        self.assertTrue(np.array_equal(self.base(),self.base(False)))
        self.mask.fill(0)
        self.assertTrue(np.array_equal(self.base(),self.img))

    def test_disconnected_selection_does_not_borrow_across_fabric(self):
        self.mask[35:62,9:22]=255
        a,b=self.base(),self.base(False)
        self.assertTrue(np.array_equal(a[35:62,9:22],b[35:62,9:22]))
        self.assertFalse(np.array_equal(a[:,76],b[:,76]))

    def test_final_correction_preserves_boundary_and_unselected_pixels(self):
        base=self.base()
        generated=base.copy()
        generated[14:80,74:78]=[149,137,134]
        off=correct(generated.copy(),base,self.mask,self.tones,False,0,join=True)
        self.assertTrue(np.array_equal(off,generated))
        out=correct(generated.copy(),base,self.mask,self.tones,False,1,join=True)
        self.assertTrue(np.array_equal(out[self.mask==0],generated[self.mask==0]))
        self.assertLess(np.abs(out[24,77].astype(float)-base[24,78]).mean(),3.)

    def test_neutral_cloth_and_highlights_survive_even_at_skin_contact(self):
        base=self.base()
        generated=base.copy()
        generated[self.mask>0]=[232,202,196]
        # Include the bright fold and its cool shadow, both inside the orange mask.
        stripe=np.array([[255,255,255],[254,254,254],[253,252,253],
                         [249,245,244],[221,216,220],[42,40,43]],np.uint8)
        generated[30:36,48:78]=stripe[:,None,:]
        for join in (False,True):
            with self.subTest(join=join):
                out=correct(generated.copy(),base,self.mask,self.tones,False,1,join=join)
                np.testing.assert_array_equal(out[30:36,48:78],generated[30:36,48:78])
                self.assertFalse(np.array_equal(out[40:50,50:70],generated[40:50,50:70]))

    def test_white_area_does_not_bias_nearby_skin_brightness(self):
        base=self.base()
        generated=base.copy()
        generated[self.mask>0]=[254,254,254]
        generated[40:52,48:66]=[236,202,196]
        out=correct(generated.copy(),base,self.mask,self.tones,False,1)
        skin_only=np.zeros_like(self.mask)
        skin_only[40:52,48:66]=255
        expected=correct(generated.copy(),base,skin_only,self.tones,False,1)
        np.testing.assert_array_equal(out,expected)

    def test_smart_lighting_uses_interior_shading_and_excludes_cool_fabric(self):
        original = np.full_like(self.img, [236, 227, 232])
        original[12:46, 36:56] = [242, 217, 210]
        original[46:82, 36:56] = [207, 159, 148]
        original[36:39, 42:45] = 254
        mask = self.mask.copy()
        mask[30:50, 100:111] = 255
        result, known = smart_guide(original.copy(), mask, self.tones)
        self.assertFalse(known[:, 56:].any())
        np.testing.assert_array_equal(result[24:72, 40:50], original[24:72, 40:50])
        self.assertGreater(int(result[23, 65, 1])-int(result[66, 65, 1]), 20)
        self.assertLess(abs(int(result[23, 56, 1])-int(result[23, 55, 1])), 5)
        plain = guide(original.copy(), mask, self.tones, False)
        np.testing.assert_array_equal(result[30:50, 100:111], plain[30:50, 100:111])
        blank = np.where(original[..., 0] == 236, 0, 255).astype(np.uint8)
        fallback, known = smart_guide(original.copy(), mask, self.tones, blank)
        self.assertFalse(known.any())
        np.testing.assert_array_equal(fallback, plain)

    def test_smart_preserves_all_corners_and_texture_of_existing_skin(self):
        original = self.img.copy()
        original[self.mask > 0] = [223, 182, 176]
        original[22:54:2, 50:70] = [217, 171, 162]
        result, known = smart_guide(original.copy(), self.mask, self.tones)
        np.testing.assert_array_equal(known, self.mask)
        np.testing.assert_array_equal(result, original)

if __name__=="__main__":
    unittest.main()
