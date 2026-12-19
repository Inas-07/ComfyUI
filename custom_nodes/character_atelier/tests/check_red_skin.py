"""CPU checks for the optional red-area guidance. No checkpoint required."""
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest

import torch

pkg = ModuleType("atelier_test")
pkg.__path__ = [str(Path(__file__).resolve().parents[1])]
sys.modules[pkg.__name__] = pkg
from atelier_test.red_skin import AFTER, BOTH, DURING, OFF, RedFinish, RedGuide, confidence


class PreviewModel:
    def __init__(self, supported=True):
        self.fmt = SimpleNamespace(latent_rgb_factors=torch.eye(3) if supported else None)

    def get_model_object(self, key):
        assert key == "latent_format"
        return self.fmt

    def clone(self):
        return PreviewModel()

    def set_model_sampler_post_cfg_function(self, hook):
        self.hook = hook


class ToneChecks(unittest.TestCase):
    tones = "#E9BFC0 #F4D9D8 #F5E9EA"

    def setUp(self):
        self.rgb = torch.tensor([.88, .76, .74]).expand(1, 16, 20, 3).clone()
        self.model = PreviewModel()
        self.edit = torch.zeros(1, 16, 20)
        self.edit[:, 4:12, 4:16] = 1
        self.orange = torch.zeros_like(self.edit)
        self.orange[:, 4:12, 12:16] = 1

    def guide(self, mode, tones=tones):
        return RedGuide().run(self.model, self.edit, self.orange, (4, 4, 12, 8), tones, mode, .4, .45)

    def test_disabled_without_reference_or_eligible_area(self):
        for mode, tones in [(OFF, self.tones), (BOTH, "")]:
            model, params, _ = self.guide(mode, tones)
            self.assertIs(model, self.model)
            out, mask = RedFinish().run(self.rgb, params)
            self.assertIs(out, self.rgb)
            self.assertFalse(mask.any())
        self.orange.copy_(self.edit)
        self.assertIs(self.guide(BOTH)[0], self.model)

    def test_after_only_protects_untouched_and_orange_regions(self):
        model, params, _ = self.guide(AFTER)
        self.assertIs(model, self.model)
        original = self.rgb.clone()
        out, weight = RedFinish().run(self.rgb, params)
        outside = (self.edit == 0) | (self.orange > 0)
        self.assertTrue(torch.equal(out[outside], original[outside]))
        self.assertTrue(torch.equal(self.rgb, original))
        self.assertFalse(weight[outside].any())
        self.assertTrue((out != original).any())
        other = torch.tensor([[.7,.7,.7],[.2,.5,.9],[.05,.03,.02],[.94,.05,.05]])
        self.assertFalse(confidence(other, params[1]).any())

    def test_sampling_applies_to_cloned_model_and_cropped_red_only(self):
        model, params, _ = self.guide(DURING)
        self.assertFalse(hasattr(self.model, "hook"))
        self.assertEqual(params[2], 0)
        raw = (self.rgb[:, 4:12, 4:16].movedim(-1, 1)*2-1).contiguous()
        for x in (raw, raw.unsqueeze(2)):
            out = model.hook({"denoised": x, "sigma": torch.tensor([.2])})
            self.assertEqual(out.shape, x.shape)
            self.assertTrue(torch.equal(out[..., 8:], x[..., 8:]))
            self.assertTrue((x[..., :8] != out[..., :8]).any())

    def test_unknown_preview_keeps_post_correction(self):
        self.model = PreviewModel(False)
        model, params, note = self.guide(BOTH)
        self.assertIs(model, self.model)
        self.assertIn("跳过采样引导", note)
        self.assertEqual(params[2], .45)


if __name__ == "__main__":
    unittest.main()
