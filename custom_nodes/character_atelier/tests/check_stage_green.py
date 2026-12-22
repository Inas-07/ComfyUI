"""Regression checks for green protection in the two red/blue workflows."""
import base64
import io
import json
from pathlib import Path
import sys
from types import ModuleType
import unittest
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image
import torch

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root.parents[1]))
pkg = ModuleType("atelier_green")
pkg.__path__ = [str(root)]
sys.modules[pkg.__name__] = pkg
with patch.object(sys, "argv", ["test", "--cpu"]):
    import comfy.options
    comfy.options.enable_args_parsing()
    from atelier_green import retouch as rt
    from atelier_green.transitions import SkinReference


def png(pixels):
    stream = io.BytesIO()
    Image.fromarray(pixels).save(stream, format="PNG")
    return base64.b64encode(stream.getvalue()).decode("ascii")


class GreenProtection(unittest.TestCase):
    def test_green_wins_over_both_materials_even_with_legacy_overlap_flag(self):
        layers = np.zeros((24, 32, 3), np.uint8)
        layers[2:22, 2:28, 0] = 255
        layers[4:20, 12:30, 2] = 255
        band = np.zeros((24, 32, 4), np.uint8)
        band[8:16, :, 3] = 255
        ink = json.dumps(dict(m=png(layers), seam={"mask": png(band)}, allowGreenOverlap=True))
        source = rt.tensor(np.full_like(layers, 97))
        transparent = torch.zeros(1, 24, 32)
        transparent[:, :3] = 1
        edit, skin, green, _, _, _, blue, red = rt.Brush().run(source, transparent, rt.SPLIT, ink)
        self.assertNotIn("绿色仅参考", rt.Brush.INPUT_TYPES()["optional"])
        self.assertTrue(torch.equal(green, rt.tensor(layers[..., 2])))
        allowed = (rt.tensor(layers[..., 0]) > 0) & (green == 0) & (transparent == 0)
        fabric = rt.tensor(band[..., 3]) > 0
        self.assertTrue(torch.equal(edit, red))
        for target, expected in [(skin, allowed & ~fabric), (blue, allowed & fabric), (red, allowed)]:
            self.assertTrue(torch.equal(target > 0, expected))
            # An all-white replacement and full paste gate expose any leaked pixel.
            rgba, rgb = rt.Composite().run(source, transparent, torch.ones_like(source),
                                             torch.ones_like(edit), target, (0, 0, 32, 24, "custom", False))
            self.assertTrue(torch.equal(rgb[~expected], source[~expected]))
            self.assertTrue((rgb[expected] == 1).all())
            self.assertTrue(torch.equal(rgba[..., 3], 1 - transparent))

    def test_reference_uses_crop_and_zero_repeats_still_protect(self):
        green = torch.zeros(1, 24, 32)
        green[:, 2:8, 20:28] = 1
        expanded = torch.ones(1, 12, 12)
        rect = (4, 4, 12, 12, "custom", False)
        model = Mock()
        node = SkinReference()
        self.assertIs(node.run(model, green, expanded, rect, 8)[0], model)
        green[:, 8:12, 8:12] = 1
        for repeats in (0, 8):
            result, sample = node.run(model, green, expanded, rect, repeats)
            self.assertTrue(torch.equal(sample, 1 - green[:, 4:16, 4:16]))
            self.assertIs(result, model.clone.return_value if repeats else model)
        model.clone.assert_called_once()
        model.clone.return_value.set_model_attn1_patch.assert_called_once()


if __name__ == "__main__":
    unittest.main()
