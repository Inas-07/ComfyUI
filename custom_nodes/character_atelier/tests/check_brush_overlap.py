"""B02 → D05 → guide, correction and composite, with synthetic CPU inputs."""
import base64
import io
import json
from pathlib import Path
import sys
from types import ModuleType
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import torch

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root.parents[1]))
pkg = ModuleType("atelier_overlap")
pkg.__path__ = [str(root)]
sys.modules[pkg.__name__] = pkg
with patch.object(sys, "argv", ["test", "--cpu"]):
    import comfy.options
    comfy.options.enable_args_parsing()
    from atelier_overlap import retouch as rt


def pack(array):
    stream = io.BytesIO()
    Image.fromarray(array).save(stream, format="PNG")
    return base64.b64encode(stream.getvalue()).decode("ascii")


class OverlapTests(unittest.TestCase):
    def setUp(self):
        self.src = np.full((32, 48, 3), 230, np.uint8)
        self.src[4:12, 8:36] = [214, 166, 159]
        self.src[12:20, 8:36] = [232, 194, 189]
        self.src[20:28, 8:36] = [250, 221, 218]
        self.image = rt.tensor(self.src)
        self.transparent = torch.zeros(1, 32, 48)
        self.transparent[:, :3] = 1
        self.layers = np.zeros_like(self.src)
        self.layers[4:28, 8:36, 2] = 255
        self.layers[4:28, 4:22, 0] = 255
        self.layers[4:28, 18:30, 1] = 255
        self.layers[0:3] = 255
        self.ink = np.zeros((32, 48, 4), np.uint8)
        self.ink[10, 11:34] = [10, 20, 30, 255]
        self.graph = {"3": {"class_type": "AtelierBrush", "inputs": {"方案": rt.FREE}},
                      "18": {"class_type": "AtelierSkinMatch", "inputs": {"新皮肤": ["3", 1]}}}

    def brush(self, **options):
        raw = json.dumps(dict(m=pack(self.layers), ink=pack(self.ink), **options))
        self.graph["3"]["inputs"]["笔迹"] = raw
        return rt.Brush().run(self.image, self.transparent, rt.FREE, raw)

    def tones(self, ref):
        return rt.Palette().run(self.image, ref, "本图绿色取色", "")["result"][0]

    def test_red_blue_owns_disjoint_regions_without_ink_or_palette(self):
        manual = np.zeros_like(self.ink)
        manual[0:14,:,3] = 255
        manual[14:16,:,3] = 127
        self.layers[16:18,5,0] = 171
        raw = json.dumps(dict(m=pack(self.layers), ink=pack(self.ink), allowGreenOverlap=True,
                              seam={"mask":pack(manual)}, base="tie"))
        edit, skin, green, (ink, key), _, _, blue, red = rt.Brush().run(
            self.image, self.transparent, rt.SPLIT, raw)
        self.assertIsNone(ink)
        self.assertEqual(key,"custom")
        self.assertTrue(torch.equal(edit,red))
        self.assertTrue(torch.equal(blue+skin,red))
        self.assertFalse((blue*skin).any())
        self.assertFalse(edit[green > 0].any())
        self.assertFalse(edit[:, :3].any())
        self.assertFalse(edit[:, :, 22:].any())
        self.assertEqual(blue[0,12,5],1)
        self.assertEqual(skin[0,14,5],1)
        self.assertAlmostEqual(skin[0,16,5].item(),171/255)
        empty = json.dumps(dict(m=pack(self.layers), ink=""))
        edit, skin, _, _, _, _, blue, _ = rt.Brush().run(self.image, self.transparent, rt.SPLIT, empty)
        self.assertTrue(torch.equal(edit,skin))
        self.assertFalse(blue.any())

    def test_switch_preserves_full_reference_and_respects_priority(self):
        for options in [{}, {"allowGreenOverlap": False}, {"allowGreenOverlap": "false"}]:
            edit, skin, ref, (ink, _), _, _, seam, red = self.brush(**options)
            for mask in edit, skin, red, seam:
                self.assertFalse(mask[ref > 0].any())
            self.assertEqual(ink[10, 11, 3], 0)
        edit, skin, sample, (ink, _), _, preview, seam, red = self.brush(allowGreenOverlap=True)
        self.assertTrue(torch.equal(sample, ref))
        self.assertEqual(self.tones(sample), "#D6A69F #E8C2BD #FADDDA")
        self.assertTrue(torch.equal(edit, torch.maximum(skin, red)))
        self.assertTrue((edit[0, 4:28, 4:30] == 1).all())
        self.assertFalse(edit[:, :, 30:].any())
        for mask in edit, skin, red, seam, sample:
            self.assertFalse(mask[:, :3].any())
        self.assertEqual(ink[10, 11, 3], 255)
        self.assertFalse(ink[10, 18:, 3].any())
        self.assertEqual(seam[0, 15, 17], 1)
        self.assertFalse(seam[skin > 0].any())
        self.assertGreater(preview[0, 15, 20, 0], preview[0, 15, 20, 1])
        self.assertLess(preview[0, 15, 34, 0], preview[0, 15, 34, 1])

    def test_partition_control_uses_only_a_conditioning_hint(self):
        from atelier_overlap.transitions import PartitionControl
        skin = torch.zeros(1,32,48)
        skin[:,12:22,10:38] = 1
        blue = torch.zeros_like(skin)
        blue[:,8:12,10:38] = 1
        src = self.image.clone()
        inputs = (self.image,skin+blue,skin,blue,(0,0,48,32,"custom",False),
                  ["skin+"],["skin-"])
        node = PartitionControl()
        with patch.object(rt.nodes,"ControlNetLoader") as loader, patch.object(
                rt.nodes,"ControlNetApplyAdvanced") as controller:
            apply = controller.return_value.apply_controlnet
            apply.side_effect = lambda a,b,*args: (a,b)
            p,n,hint,noise = node.run(*inputs,"Canny SDXL",1.05,.88,4)
            self.assertEqual((p,n), inputs[5:])
            self.assertTrue(torch.equal(self.image,src))
            # Extra sampling context is temporary. The input masks stay disjoint.
            self.assertTrue(noise[blue.bool()].any())
            self.assertFalse((skin*blue).any())
            self.assertTrue(noise[0,23,20])
            self.assertGreater(hint[0,11,20,0],.7)
            loader.return_value.load_controlnet.assert_called_once_with("control-lora-canny-rank256.safetensors")
            self.assertEqual(apply.call_count,1)
            self.assertIs(apply.call_args.args[3],hint)
            self.assertEqual(apply.call_args.args[4:],(1.05,0.,.88))
            off=node.run(*inputs,"关闭",1.,1.)
            self.assertFalse(off[2].any())
            self.assertTrue(torch.equal(off[3],skin))
            self.assertFalse(off[3][blue.bool()].any())
            self.assertEqual(apply.call_count,1)
            shared = object()
            node.run(*inputs,"Canny SDXL",.68,.78,0,shared)
            self.assertIs(apply.call_args.args[2],shared)
            self.assertEqual(loader.return_value.load_controlnet.call_count,1)

    def test_reference_uses_only_cropped_green_features_and_original_model_is_intact(self):
        from atelier_overlap.transitions import SkinReference
        from unittest.mock import Mock
        model = Mock()
        crop = (8,4,32,24,"custom",False)
        noise = torch.ones(1,24,32)
        green = torch.zeros_like(self.transparent)
        green[:,4:12,8:16] = 1
        node = SkinReference()
        untouched, protected = node.run(model,green,noise,crop,0)
        self.assertIs(untouched,model)
        self.assertFalse(protected[:,:8,:8].any())
        self.assertTrue(protected[:,8:,:].all())
        patched, mask = node.run(model,green,noise,crop,2)
        self.assertTrue(torch.equal(protected,mask))
        self.assertIs(patched,model.clone.return_value)
        model.set_model_attn1_patch.assert_not_called()
        attend = patched.set_model_attn1_patch.call_args.args[0]
        tokens = torch.arange(12).reshape(1,12,1).float()
        q,k,v = attend(tokens,tokens,tokens+10,{})
        self.assertIs(q,tokens)
        self.assertEqual(k.shape[1],14)
        self.assertEqual(k[0,-2:,0].tolist(),[0,0])
        self.assertEqual(v[0,-2:,0].tolist(),[10,10])
        self.assertTrue(noise.all())
        same, full = node.run(model,green*0,noise,crop,5)
        self.assertIs(same,model)
        self.assertIs(full,noise)

    def test_partition_crop_keeps_source_pixels_and_original_paste_gate(self):
        import cv2
        edit = torch.zeros_like(self.transparent)
        edit[:,10:18,15:25]=1
        patch, _, rect, gate = rt.PartitionCrop().run(self.image,self.transparent,edit,5,0.)
        self.assertEqual(rect[:4],(10,4,20,20))
        self.assertTrue(torch.equal(gate,edit))
        expected=cv2.resize(self.src[4:24,10:30],(patch.shape[2],patch.shape[1]))
        np.testing.assert_array_equal(rt.byte(patch),expected)

    def test_skin_feather_only_reduces_paste_weight_on_smooth_outer_skin(self):
        edit = torch.zeros_like(self.transparent)
        edit[:,5:27,8:38] = 1
        skin = edit.clone()
        skin[:,:,31:] = 0
        image = torch.full_like(self.image, .8)
        image[:, :5] = .1
        args = image,self.transparent,edit,4,0.
        crop = rt.PartitionCrop()
        raw, noise, rect, gate = crop.run(*args)
        after, noise2, rect2, soft = crop.run(*args,skin,6)
        self.assertTrue(torch.equal(raw, after) and torch.equal(noise, noise2))
        self.assertEqual(rect,rect2)
        self.assertTrue(torch.all(soft <= gate))
        self.assertTrue(torch.equal(soft[skin==0],gate[skin==0]))
        self.assertEqual(soft[0,5,20],1)
        self.assertLess(soft[0,16,8],soft[0,16,10])
        self.assertEqual(soft[0,16,20],1)

    def test_independent_skin_and_fabric_passes_are_bounded_and_disjoint(self):
        from atelier_overlap.stages import SkinStage, ClothStage, BLUE, RED, CANNY
        red = torch.zeros_like(self.transparent)
        red[:,8:24,10:33] = 1
        blue = torch.zeros_like(red)
        blue[:,8:12,10:33] = 1
        skin = red-blue
        args = self.image,self.transparent,red,skin,blue,CANNY,4,.5
        skin_pass = SkinStage().run(*args,采样扩边=8,皮肤内羽化=10)
        hem = ClothStage().run(*args,衣物范围=BLUE)
        shirt = ClothStage().run(*args,衣物范围=RED)
        self.assertTrue(torch.equal(skin_pass[4],skin))
        self.assertTrue(torch.equal(hem[4],blue))
        self.assertTrue(torch.equal(shirt[4],red))
        self.assertFalse((skin_pass[4]*hem[4]).any())
        self.assertTrue(torch.equal(skin_pass[5],hem[5]))
        self.assertTrue((shirt[1]>=hem[1]).all())
        plain = self.image,self.transparent,red,red,blue*0,CANNY,4,.5
        with self.assertRaisesRegex(ValueError,"蓝区为空"):
            ClothStage().run(*plain)
        self.assertTrue(torch.equal(ClothStage().run(*plain,衣物范围=RED)[4],red))
        with self.assertRaisesRegex(ValueError,"没有可补画"):
            SkinStage().run(self.image,self.transparent,red,skin*0,red,CANNY,4,.5)

    def test_edge_edits_follow_source_coordinates_on_both_crops(self):
        from atelier_overlap.stages import apply_strokes, SkinStage, CANNY
        stroke = dict(erase=False,width=1.5,points=[[18,13],[24,13]])
        for rect in [(0,0,48,32),(10,5,20,15)]:
            edge = np.zeros((96,96),np.float32)
            at=(round((13-rect[1])*96/rect[3]-.5),round((20-rect[0])*96/rect[2]-.5))
            self.assertEqual(apply_strokes(edge,rect,[stroke])[at],1)
            self.assertEqual(apply_strokes(edge,rect,[stroke,{**stroke,"erase":True}])[at],0)
            self.assertFalse(edge.any())
        red=torch.zeros_like(self.transparent)
        red[:,8:24,10:33]=1
        args=self.image,self.transparent,red,red,red*0,CANNY,4,.5
        saved={"id":"a.png","size":[48,32],"maps":{CANNY:[stroke]}}
        plain=SkinStage().run(*args)
        edited=SkinStage().run(*args,手绘边缘=json.dumps(saved))
        self.assertTrue(torch.equal(plain[4],edited[4]))
        self.assertFalse(torch.equal(plain[5],edited[5]))
        with self.assertRaisesRegex(ValueError,"底图不符"):
            SkinStage().run(*args,手绘边缘=json.dumps({**saved,"size":[50,32]}))

    def test_feather_uses_the_final_partition_even_when_the_old_gate_is_solid(self):
        from atelier_overlap.stages import StageComposite, FEATHER, FULL_CROP, INWARD, OUTWARD, BOTH
        # A straight blue seam running through the middle of a fully selected red area.
        rgb = torch.zeros_like(self.image)
        target = torch.zeros_like(self.transparent)
        target[:, 4:28, 8:24] = 1
        rect = (4, 2, 40, 28, "custom", False)
        green = torch.zeros_like(target)
        node = StageComposite()
        ramps = {}
        for direction in (INWARD, OUTWARD, BOTH):
            args = rgb, self.transparent, 1-rgb, torch.ones_like(target), target, rect, green
            result = node.run(*args, 回贴模式=FEATHER, 羽化方向=direction, 羽化宽度=5)
            other = node.run(*args[:3], torch.zeros_like(target), *args[4:],
                             0., FULL_CROP, 90, FEATHER, direction, 5)
            self.assertTrue(torch.equal(result[0], other[0]))
            ramp = rt.byte(result[1])[16, 17:31, 0].astype(int)
            self.assertEqual((ramp[0], ramp[-1]), (255, 0))
            self.assertTrue((np.diff(ramp) <= 0).all())
            self.assertLess(np.abs(np.diff(ramp)).max(), 85)
            ramps[direction] = ramp
        self.assertTrue((ramps[INWARD][7:] == 0).all())
        self.assertTrue((ramps[OUTWARD][:7] == 255).all())
        self.assertTrue((ramps[BOTH][:7] + ramps[BOTH][7:][::-1] == 255).all())
        self.assertTrue(0 < ramps[BOTH][7] < 128 < ramps[BOTH][6] < 255)

    def test_directional_feather_respects_locks_holes_and_crop(self):
        from atelier_overlap.stages import StageComposite, FEATHER, INWARD, OUTWARD, BOTH, feather_selection
        # A diagonal with a hole, a green lock and an adjacent fully transparent pixel.
        y,x = np.indices(self.src.shape[:2])
        selection = (x+y < 39) & (x+y >= 23)
        selection[14:18, 13:16] = False
        target = rt.tensor(selection.astype(np.uint8)*255)
        protected = torch.zeros_like(target)
        protected[:, 12, 18] = .2
        self.transparent[:, 12, 19] = 1
        self.transparent[:, 16, 17] = .4
        crop = (x>=8)&(x<34)&(y>=7)&(y<26)
        allowed = crop & (rt.byte(protected)==0) & (rt.byte(self.transparent)<255)
        args = (self.image, self.transparent, torch.zeros_like(self.image), target*0,
                target, (8,7,26,19,"custom",False), protected)
        for direction in (INWARD, OUTWARD, BOTH):
            rgba, rgb = StageComposite().run(*args, 回贴模式=FEATHER, 羽化方向=direction, 羽化宽度=3)
            pixels = rt.byte(rgb)
            np.testing.assert_array_equal(rt.byte(rgba)[...,3],255-rt.byte(self.transparent))
            np.testing.assert_array_equal(pixels[~allowed],self.src[~allowed])
            if direction == INWARD:
                np.testing.assert_array_equal(pixels[~selection],self.src[~selection])
            if direction == OUTWARD:
                self.assertFalse(pixels[selection & allowed].any())
            if direction != INWARD:
                self.assertLess(pixels[15,15,0],self.src[15,15,0])
        for full in (True,False):
            weights = feather_selection(np.full((6,7),full),BOTH,5)
            self.assertTrue((weights == int(full)*255).all())
        for direction,width in [(BOTH,0),(BOTH,513),("unknown",3)]:
            with self.assertRaises(ValueError):
                feather_selection(selection,direction,width)

    def test_stage_paste_endpoints_midpoint_and_protection(self):
        from atelier_overlap.stages import StageComposite, EXPANDED, FULL_CROP
        target = torch.zeros_like(self.transparent)
        target[:, 10:15, 16:23] = 1
        target[:, 10, 16] = .25
        gate = target * .6
        rect = (10, 6, 18, 14, "custom", False)
        protected = torch.zeros_like(target)
        protected[:, 9, 18] = .01
        self.transparent[:, 9, 17] = 1
        self.transparent[:, 9, 19] = 51 / 255
        args = self.image, self.transparent, torch.zeros_like(self.image), gate, target, rect
        old = rt.Composite().run(*args)
        node = StageComposite()
        for scope in (EXPANDED, FULL_CROP):
            with self.subTest(scope=scope):
                prior = node.run(*args, protected, 1., scope)
                for a, b in zip(prior, old):
                    self.assertTrue(torch.equal(a, b))
                direct = node.run(*args, protected, 0., scope)
                self.assertTrue((direct[1][target > 0] == 0).all())
                self.assertTrue(torch.equal(direct[0][..., 3], old[0][..., 3]))
                self.assertTrue(torch.equal(direct[1][0, 9, 17:19], self.image[0, 9, 17:19]))
                self.assertFalse(direct[1][0, 9, 19].any())
                self.assertTrue(torch.equal(direct[1][0, 12, 28], self.image[0, 12, 28]))
                self.assertEqual(bool(direct[1][0, 6, 10].any()), scope == EXPANDED)
                mixed = node.run(*args, protected, .25, scope)
                torch.testing.assert_close(mixed[0], .25*old[0] + .75*direct[0], atol=1/255, rtol=0)

    def test_stage_expands_only_the_direct_target_in_source_pixels(self):
        from atelier_overlap.stages import StageComposite, EXPANDED, FULL_CROP, DIRECT
        target = torch.zeros_like(self.transparent)
        target[0, 14, 19] = 1
        blank = torch.zeros_like(target)
        rect = (10, 6, 18, 14, "custom", False)
        args = self.image, self.transparent, torch.zeros_like(self.image), blank, target, rect, blank
        node = StageComposite()
        y, x = np.indices(self.src.shape[:2])
        crop = (y >= 6) & (y < 20) & (x >= 10) & (x < 28)
        for radius in (0, 1, 4, 5, 6, 512):
            for mode in (EXPANDED, FULL_CROP):
                with self.subTest(radius=radius, mode=mode):
                    _, rgb = node.run(*args, 0., mode, radius)
                    _, explicit = node.run(*args, 1., mode, radius, DIRECT)
                    self.assertTrue(torch.equal(rgb, explicit))
                    expected = crop if mode == FULL_CROP else crop & (np.hypot(y-14, x-19) <= radius)
                    np.testing.assert_array_equal(np.all(rt.byte(rgb)==0, axis=2), expected)
        for r in (-1, 1.5, 513):
            with self.assertRaisesRegex(ValueError, "外扩像素"):
                node.run(*args, 0., EXPANDED, r)
        for mix in (-.1, 1.2, float("nan")):
            with self.assertRaisesRegex(ValueError, "羽化占比"):
                node.run(*args, mix)

    def test_full_coverage_is_valid_for_both_colors_and_still_samples_original(self):
        for channel in [0, 1]:
            self.layers[:, :, :2] = 0
            self.layers[:, :, channel] = self.layers[:, :, 2]
            with self.assertRaisesRegex(ValueError, "允许红橙重绘绿区"):
                self.brush()
            edit, skin, ref, sketch, _, _, _, red = self.brush(allowGreenOverlap=True)
            self.assertTrue(torch.equal(edit, ref))
            self.assertTrue(torch.equal((red, skin)[channel], ref))
            tones = self.tones(ref)
            base, _ = rt.SkinBase().run(self.image, skin, tones, "补画皮肤")
            _, noise, rect, gate = rt.Prepare().run(
                self.image, self.transparent, edit, skin, base, sketch, False, "补画皮肤", 3, 1)
            self.assertTrue(noise.any())
            generated = torch.tensor([.88, .76, .74]).expand_as(self.image).clone()
            matched, = rt.SkinMatch().run(generated, base, skin, tones, "补画皮肤", 1, self.graph, "18")
            self.assertFalse(torch.equal(matched[0, 16, 14], generated[0, 16, 14]))
            result, rgb = rt.Composite().run(self.image, self.transparent, matched, gate, edit, rect)
            self.assertTrue(torch.equal(rgb[edit == 0], self.image[edit == 0]))
            self.assertFalse(torch.equal(rgb[edit > 0], self.image[edit > 0]))
            self.assertTrue(torch.equal(result[..., 3], 1 - self.transparent))
            self.assertEqual(self.tones(ref), tones)
            np.testing.assert_array_equal(rt.byte(self.image), self.src)

    def test_red_tint_is_limited_to_skin_in_overlap_once(self):
        _, skin, ref, _, _, _, _, _ = self.brush(allowGreenOverlap=True)
        tones = self.tones(ref)
        generated = torch.tensor([220, 193, 190]).expand_as(self.image).clone().float() / 255
        generated[:, 6:10, 9:15] = 1
        match = rt.SkinMatch().run
        args = (generated, self.image, skin, tones, "补画皮肤")
        plain, = match(*args, 1)
        out, = match(*args, 1, self.graph, "18")
        changed = (out != plain).any(-1)
        self.assertTrue(changed[0, 15, 13])
        self.assertFalse(changed[:, 6:10, 9:15].any())
        self.assertFalse(changed[(skin > 0) | (ref == 0)].any())
        self.assertFalse(changed[:, :, 30:].any())
        self.assertIs(match(*args, 0, self.graph, "18")[0], generated)
        self.graph["52"] = {"class_type": "AtelierRedGuide", "inputs": {"新皮肤": ["3", 1]}}
        self.assertTrue(torch.equal(match(*args, 1, self.graph, "18")[0], plain))

    def test_manual_seam_and_soft_edges_obey_red_opacity(self):
        self.layers[15, 15, 0] = 73
        manual = np.full_like(self.ink, 255)
        edit, skin, ref, _, _, _, seam, red = self.brush(
            allowGreenOverlap=True, seam={"mask": pack(manual)})
        self.assertAlmostEqual(float(edit[0, 15, 15]), 73/255)
        self.assertTrue(torch.equal(seam, torch.where(skin > 0, 0., red)))
        self.assertFalse(seam[(ref > 0) & (red == 0)].any())

    def test_red_correction_follows_selected_palette_and_reduces_color_error(self):
        self.layers[:, :, 1] = 0
        _, skin, ref, *_ = self.brush(allowGreenOverlap=True)
        generated = torch.tensor([218, 192, 187]).expand_as(self.image).float() / 255
        def chroma(color):
            return color[0] - color[1]
        original = chroma(generated[0, 15, 13])
        for source in ["本图绿色取色", "使用保存值"]:
            tones = rt.Palette().run(self.image, ref, source, "#B29F9A #E0D2CB #F5EBEA")["result"][0]
            corrected, = rt.SkinMatch().run(generated, self.image, skin, tones, "补画皮肤", 1, self.graph, "18")
            target = chroma(rt.palette(tones)[1]) / 255
            self.assertLess(abs(chroma(corrected[0, 15, 13]) - target), abs(original - target))

    def test_queue_binds_matching_original_and_green_only_for_current_image(self):
        self.graph["3"]["inputs"]["原图"] = ["1", 0]
        palette = {"原图": ["1", 0], "取色保护": ["3", 2], "来源": "本图绿色取色"}
        self.graph["6"] = {"class_type": "AtelierPalette", "inputs": palette}
        base = {"原图": ["1", 0], "新皮肤": ["3", 1], "三色值": ["6", 0]}
        self.graph["7"] = {"class_type": "AtelierSkinBase", "inputs": base}
        match = self.graph["18"]["inputs"]
        match["三色值"] = ["6", 0]
        request = {"prompt": self.graph}
        self.brush()
        rt.bind_skin_references(request)
        self.assertNotIn("取色原图", match)
        self.assertNotIn("绿色样本", base)
        self.brush(allowGreenOverlap=True)
        for field, value in [("来源", "使用保存值"), ("原图", ["9", 0]), ("取色保护", ["8", 2])]:
            with patch.dict(palette, {field: value}):
                rt.bind_skin_references(request)
                self.assertNotIn("绿色样本", match)
                self.assertNotIn("绿色样本", base)
        with patch.dict(match, {"取色原图": ["7", 0]}), patch.dict(base, {"原图": ["8", 0]}):
            rt.bind_skin_references(request)
            self.assertEqual(match["取色原图"], ["7", 0])
            self.assertNotIn("绿色样本", match)
            self.assertNotIn("绿色样本", base)
        self.assertIs(rt.bind_skin_references(request), request)
        self.assertEqual(match["取色原图"], ["1", 0])
        self.assertEqual(match["绿色样本"], ["3", 2])
        self.assertEqual(base["绿色样本"], ["3", 2])
        self.assertNotIn("取色原图", base)

    def test_smart_map_is_independent_of_green_footprint_and_feeds_post_correction(self):
        self.layers[4:28, 4:44, 1] = 255
        _, skin, green, *_ = self.brush(allowGreenOverlap=True)
        tones = self.tones(green)
        args = (self.image, skin, tones, "补画皮肤")
        small = green.clone()
        small[:, :, :28] = 0
        base, known = rt.SkinBase().run(*args, 绿色样本=small)
        other, detected = rt.SkinBase().run(*args, 绿色样本=green)
        self.assertTrue(torch.equal(base, other))
        self.assertTrue(torch.equal(known, detected))
        self.assertEqual(float(known[0, 14, 15]), 1)
        self.assertTrue(torch.equal(base[0, 14, 15], self.image[0, 14, 15]))
        self.assertEqual(float(known[0, 14, 41]), 0)
        self.assertFalse(torch.equal(base[0, 14, 41], self.image[0, 14, 41]))
        self.assertTrue(torch.equal(base[skin == 0], self.image[skin == 0]))
        direct, empty = rt.SkinBase().run(*args, 打底方式=rt.RAW_BASE)
        self.assertIs(direct, self.image)
        self.assertFalse(empty.any())
        prior, prior_mask = rt.SkinBase().run(*args, 绿色样本=small, 打底方式=rt.CLASSIC_BASE)
        self.assertFalse(torch.equal(prior, base))
        self.assertTrue(torch.equal(prior_mask, torch.minimum(small, skin)))

        self.graph["3"]["inputs"].update(原图=["1", 0], 透明遮罩=["1", 1])
        self.graph["6"] = {"class_type": "AtelierPalette", "inputs": {
            "原图": ["1", 0], "取色保护": ["3", 2], "来源": "本图绿色取色"}}
        self.graph["7"] = {"class_type": "AtelierSkinBase", "inputs": {
            "原图": ["1", 0], "新皮肤": ["3", 1], "三色值": ["6", 0]}}
        self.graph["18"]["inputs"].update(皮肤底色=["7", 0], 三色值=["6", 0])
        rt.bind_skin_references({"prompt": self.graph})
        self.assertEqual(self.graph["7"]["inputs"]["透明遮罩"], ["1", 1])
        self.assertEqual(self.graph["18"]["inputs"]["绿色样本"], ["7", 1])

    def test_painted_gaps_only_between_different_solid_anchors(self):
        red = np.array([[255, 41, 0, 0, 0, 0]], np.uint8)
        orange = np.array([[0, 0, 29, 60, 255, 0]], np.uint8)
        rt.bridge_painted_edges(red, orange)
        np.testing.assert_array_equal(red, [[255, 255, 0, 0, 0, 0]])
        np.testing.assert_array_equal(orange, [[0, 0, 255, 255, 255, 0]])
        for values in ([255, 15, 0, 32, 0], [255, 1, 1, 1, 1, 0]):
            a = np.array([values], np.uint8)
            b = np.zeros_like(a)
            b[:, -1] = 255
            rt.bridge_painted_edges(a, b)
            np.testing.assert_array_equal(a, [values])
        self.layers.fill(0)
        self.layers[10:20, 8:10, 0] = 255
        self.layers[10:20, 10, 0] = 50
        self.layers[10:20, 10, 2] = 255
        self.layers[10:20, 11:16, 1] = 255
        self.assertFalse(self.brush()[0][0, 10:20, 10].any())
        self.transparent[:, 10:20, 10] = 1
        self.assertFalse(self.brush(allowGreenOverlap=True)[0][0, 10:20, 10].any())

    def test_original_local_shading_overrides_dark_gray_only_in_orange_green(self):
        # Test the full-strength interior separately from the transition below.
        self.layers[4:28, 18:40, 1] = 255
        self.layers[4:28, 24, 2] = 128
        self.transparent[:, 12:16, 33:35] = .1
        _, skin, ref, *_ = self.brush(allowGreenOverlap=True)
        tones = self.tones(ref)
        base, _ = rt.SkinBase().run(self.image, skin, tones, "补画皮肤")
        generated = torch.full_like(self.image, 130/255)
        args = (generated, base, skin, tones, "补画皮肤")
        match = rt.SkinMatch().run
        kwargs = dict(取色原图=self.image, 绿色样本=ref, 重叠区明暗=1.)
        old, = match(*args, 1, self.graph, "18")
        new, = match(*args, 1, self.graph, "18", **kwargs)
        outside = (skin == 0) | (ref == 0)
        self.assertTrue(torch.equal(old[outside], new[outside]))
        self.assertIs(match(*args, 0, self.graph, "18", **kwargs)[0], generated)
        half, = match(*args, .5, self.graph, "18", **kwargs)
        self.assertLess(float((half - (generated+new)/2).abs().max()), 2/255)
        colors = rt.byte(new)
        self.assertGreater(int(colors[26, 20, 1])-int(colors[5, 20, 1]), 45)
        self.assertGreater(colors[16, 20, 0], 220)
        self.assertTrue(170 < colors[16, 24, 0] < 200)
        np.testing.assert_array_equal(rt.byte(self.image), self.src)

    def test_shared_transition_is_inside_overlap_and_preserves_sampler_permissions(self):
        self.layers[4:28, 8:44, 1] = 255
        self.src[4:28, 8:36] = [224, 180, 166]
        self.src[16, 12] = [170, 120, 100]
        self.image = rt.tensor(self.src)
        edit, skin, ref, sketch, *_ = self.brush(allowGreenOverlap=True)
        tones = self.tones(ref)
        args = (self.image, skin, tones, "补画皮肤")
        plain = rt.byte(rt.SkinBase().run(*args, 打底方式=rt.CLASSIC_BASE)[0])
        base, _ = rt.SkinBase().run(*args, 绿色样本=ref, 打底方式=rt.CLASSIC_BASE)
        img = rt.byte(base)
        np.testing.assert_array_equal(img[:, :28], self.src[:, :28])
        np.testing.assert_array_equal(img[:, 36:], plain[:, 36:])
        self.assertLessEqual(np.abs(img[16, 35].astype(int)-plain[16, 35]).max(), 1)
        _, noise, _, gate = rt.Prepare().run(self.image, self.transparent, edit, skin, base,
                                             sketch, False, "补画皮肤", 0, 0)
        self.assertTrue(noise.any())
        self.assertEqual(float(gate[0, 16, 12]), 1.)
        raw = torch.full_like(self.image, 130/255)
        corrected, = rt.SkinMatch().run(raw, base, skin, tones, "补画皮肤", 1,
                                        取色原图=self.image, 绿色样本=ref)
        row = rt.byte(corrected)[16, 27:37, 0].astype(int)
        self.assertGreater(row[0], 180)
        self.assertEqual(row[-1], 130)
        self.assertLessEqual(abs(row[-2]-row[-1]), 2)
        self.assertTrue((np.diff(row) <= 0).all())
        self.assertLess(np.abs(np.diff(row)).max(), 18)

    def test_color_and_light_are_independent_even_for_a_small_fully_covered_island(self):
        self.layers.fill(0)
        self.layers[12:20, 12:18, 1:] = 255
        _, skin, ref, *_ = self.brush(allowGreenOverlap=True)
        tones = self.tones(ref)
        base, _ = rt.SkinBase().run(self.image, skin, tones, "补画皮肤", 绿色样本=ref)
        self.assertTrue(torch.equal(base, self.image))
        raw = torch.full_like(self.image, 130/255)
        def apply(**controls):
            result, = rt.SkinMatch().run(raw, base, skin, tones, "补画皮肤", 1.,
                                        取色原图=self.image, 绿色样本=ref, **controls)
            return rt.byte(result)[14, 14].astype(float)
        def light(rgb):
            return rgb @ [.25, .625, .125]
        chroma = apply(重叠区明暗=0.)
        shade = apply(重叠区明暗=1., 重叠区肤色=0.)
        self.assertAlmostEqual(light(chroma), 130., delta=.6)
        self.assertEqual(chroma[0]-chroma[1], 38.)
        self.assertEqual(shade[0], shade[1])
        self.assertAlmostEqual(light(shade), light(self.src[14, 14]), delta=.6)
        self.assertAlmostEqual(light(apply()), (light(chroma)+light(shade))/2, delta=1.)
        np.testing.assert_array_equal(apply(重叠区明暗=1.), self.src[14, 14])
        np.testing.assert_array_equal(apply(重叠区明暗=0., 重叠区肤色=0.), [130]*3)

    def test_spatial_correction_preserves_new_detail_without_copying_old_lines(self):
        self.layers[4:28, 8:36, 1] = 255
        self.src[4:28, 8:36] = [230, 196, 191]
        self.src[6:26, 18] = [33, 28, 24]
        self.image = rt.tensor(self.src)
        _, skin, ref, *_ = self.brush(allowGreenOverlap=True)
        tones = self.tones(ref)
        pixels = np.full_like(self.src, 135)
        pixels[10:22, 12] = 20
        pixels[10:22, 24] = 255
        pixels[10:22, 27] = 146
        pixels[10:22, 28] = 124
        for kind in ("补画皮肤", "衣物破损", "去薄袜"):
            corrected, = rt.SkinMatch().run(rt.tensor(pixels), self.image, skin, tones, kind, 1,
                                           取色原图=self.image, 绿色样本=ref)
            out = rt.byte(corrected)
            self.assertGreater(out[16, 18, 0], 190)
            self.assertTrue((out[16, 12] == 20).all())
            self.assertTrue((out[16, 24] == 255).all())
            self.assertGreater(int(out[16, 27, 1])-int(out[16, 28, 1]), 18)


if __name__ == "__main__":
    unittest.main()
