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
    from atelier_green import adapters as ad
    from atelier_green import stages as st
    from atelier_green.transitions import SkinReference


def png(pixels):
    stream = io.BytesIO()
    Image.fromarray(pixels).save(stream, format="PNG")
    return base64.b64encode(stream.getvalue()).decode("ascii")


class ILSkinGreen(unittest.TestCase):
    def setUp(self):
        layers = np.zeros((48, 64, 3), np.uint8)
        layers[12:36, 8:32, 0] = 255
        layers[15:33, 14:36, 2] = 255  # spans red, blue and the sampling margin
        layers[18:26, 46:56, 2] = 255  # beyond the crop
        band = np.zeros((48, 64, 4), np.uint8)
        band[27:31, 6:36, 3] = 255
        pixels = np.full_like(layers, 40)
        pixels[layers[..., 2] > 0] = [214, 166, 159]
        pixels[18:26, 46:56] = [214, 112, 84]
        pixels[20, 20] = [0, 0, 0]
        self.source = rt.tensor(pixels)
        self.transparent = torch.zeros(1, 48, 64)
        self.transparent[0, 20, 20] = 1
        ink = json.dumps(dict(m=png(layers), seam={"mask": png(band)}))
        self.brush = ad.ILSkinBrush().run(self.source, self.transparent, rt.SPLIT, ink)

    def test_green_supplies_ip_adapter_without_cutting_the_partition_or_expanded_mask(self):
        self.assertNotIn("保护绿色", ad.ILSkinBrush.INPUT_TYPES()["required"])
        self.assertNotIn("保护范围", ad.ILSkinReference.INPUT_TYPES()["required"])
        red, skin, green, _, _, _, blue, _, outside = self.brush
        self.assertEqual(green[0, 20, 20], 0)
        self.assertTrue(torch.equal(skin + blue, red))
        self.assertEqual((skin * green)[0, 18, 26], 1)
        self.assertEqual((blue * green)[0, 28, 18], 1)
        self.assertTrue(torch.equal(outside, green * (red == 0)))
        local, sample, rect, *_ = st.SkinStage().run(
            self.source, self.transparent, red, skin, blue, st.CANNY, 4, .5, 采样扩边=24)
        self.assertLess(rect[0] + rect[2], 46)
        margin = ad.projection(outside[0].numpy(), rect, tuple(sample.shape[1:]))
        self.assertTrue(((margin > .9) & (sample[0].numpy() > .9)).any())
        expected = sample.clone()
        for enabled, weight, area, active in [(True, .55, green, True), (False, .55, green, False),
                                               (True, 0, green, False), (True, .55, green * 0, False)]:
            settings, preview, mask = ad.ILSkinReference().run(
                self.source, area, local, sample, enabled, ad.S1, ad.GREEN, weight)
            self.assertEqual(settings[0], ad.S1 if active else None)
            self.assertTrue(torch.equal(mask, expected))
            self.assertTrue(torch.equal(settings[3], expected))
            self.assertIs(settings[1], preview)
            if area.any():
                colors = rt.byte(preview)
                self.assertTrue((colors[..., 0] == 214).all())
                for rgb in ([214, 166, 159], [214, 112, 84]):
                    self.assertTrue((colors == rgb).all(axis=-1).any())
            else:
                self.assertFalse(preview.any())

    def test_paste_lock_preserves_green_without_moving_the_feather_on_other_pixels(self):
        _, skin, green, _, _, _, _, _, outside = self.brush
        node = st.ILSkinComposite()
        self.assertIs(node.INPUT_TYPES()["optional"]["保护绿色"][1]["default"], False)
        inputs = (self.source, self.transparent, torch.ones_like(self.source), torch.ones_like(skin),
                  skin, (4, 8, 32, 32, "custom", False), outside)
        options = [dict(回贴模式=st.FEATHER, 羽化方向=d) for d in (st.INWARD, st.OUTWARD, st.BOTH)]
        options.extend([dict(回贴模式=st.DIRECT, 外扩像素=0), dict(回贴模式=st.DIRECT, 外扩像素=3),
                        dict(回贴模式=st.DIRECT, 直贴范围=st.FULL_CROP),
                        dict(回贴模式=st.LEGACY), dict(回贴模式=st.LEGACY, 羽化占比=.4)])
        for opts in options:
            with self.subTest(**opts):
                off, _ = node.run(*inputs, 绿色参考=green, **opts)
                on, _ = node.run(*inputs, 绿色参考=green, 保护绿色=True, **opts)
                self.assertTrue(torch.equal(on[green == 0], off[green == 0]))
                self.assertTrue(torch.equal(on[..., :3][green > 0], self.source[green > 0]))
                self.assertTrue((off[0, 18, 26, :3] == 1).all())
                keep = (outside > 0) | (self.transparent > 0)
                for rgba in (off, on):
                    self.assertTrue(torch.equal(rgba[..., :3][keep], self.source[keep]))
                    self.assertTrue(torch.equal(rgba[..., 3], 1 - self.transparent))


class GreenProtection(unittest.TestCase):
    def test_adapter_reference_is_independent_of_redraw_and_sampling_margin(self):
        layers = np.zeros((24, 32, 3), np.uint8)
        layers[4:16, 4:16, 0] = 255
        layers[6:10, 10:24, 2] = 255
        blue = np.zeros((24, 32, 4), np.uint8)
        blue[7:9, 6:16, 3] = 255
        ink = json.dumps(dict(m=png(layers), seam={"mask": png(blue)}))
        pixels = np.zeros_like(layers)
        pixels[layers[..., 2] != 0] = [214, 166, 159]
        source = rt.tensor(pixels)
        alpha = torch.zeros(1, 24, 32)
        alpha[:, 6, 10] = 1
        rect = (4, 4, 12, 12, "custom", False)
        local = source[:, 4:16, 4:16]
        default = ad.AdapterBrush.INPUT_TYPES()["required"]["保护绿色"][1]["default"]
        self.assertIs(default, False)
        for protect in (default, True):
            out = ad.AdapterBrush().run(source, alpha, rt.SPLIT, ink, protect)
            self.assertEqual(out[2][0, 6, 10], 0)
            self.assertEqual(out[2][0, 8, 11], 1)
            self.assertEqual(out[8][0, 8, 11], int(protect))
            self.assertEqual(out[8][0, 8, 20], 1)
            self.assertEqual(out[1][0, 9, 11], int(not protect))
            self.assertEqual(out[6][0, 8, 11], int(not protect))
            for enabled in (False, True):
                settings, preview, sample = ad.ILReference().run(
                    source, out[2], local, torch.ones(1, 12, 12), out[8], rect, enabled, ad.S1, ad.GREEN, .55)
                self.assertEqual(settings[0], ad.S1 if enabled else None)
                self.assertEqual(sample[0, 4, 7], int(not protect))
                self.assertTrue((rt.byte(preview) == [214, 166, 159]).all())

    def test_empty_green_skips_adapter_and_local_reference_preserves_clothing(self):
        image = torch.rand(1, 24, 32, 3)
        empty = torch.zeros(1, 24, 32)
        rect = (0, 0, 32, 24, "custom", False)
        inputs = (image, empty, image, 1 - empty, empty, rect, True, ad.A1)
        for source, weight, active in [(ad.GREEN, 1., None), (ad.LOCAL, 0., None), (ad.LOCAL, 1., ad.A1)]:
            settings, preview, sample = ad.AnimaReference().run(*inputs, source, weight)
            self.assertEqual(settings[0], active)
            self.assertTrue((sample == 1).all())
            if active:
                self.assertIs(preview, image)
            self.assertIs(ad.AnimaTransfer().run(image, settings)[0], image)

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
