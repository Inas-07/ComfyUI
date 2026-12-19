"""Numerical checks for edge-aware skin fills. No checkpoint or GPU required."""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from skin import correct, guide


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

if __name__=="__main__":
    unittest.main()
