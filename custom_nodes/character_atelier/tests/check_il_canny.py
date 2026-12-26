"""Exercise the skinGen-IL post-CFG hook without loading a checkpoint."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import torch

sys.path[:0] = [str(Path(__file__).resolve().parents[i]) for i in (1, 3)]
with patch.object(sys, "argv", ["test", "--cpu"]):
    import comfy.options
    comfy.options.enable_args_parsing()
    from comfy.controlnet import ControlBase
    import il_canny as il


class Control(ControlBase):
    def copy(self):
        return Control()


class Model:
    hook = None

    def clone(self):
        return Model()

    def set_model_sampler_post_cfg_function(self, fn):
        self.hook = fn


class ContourTests(unittest.TestCase):
    def setUp(self):
        self.model = Model()
        self.control = Control()
        self.image = torch.zeros(1, 72, 72, 3)
        self.image[0, 32, 32] = 1
        self.positive, self.negative = [[object(), {}]], [[object(), {}]]

    def guide(self, **kwargs):
        fields = dict(positive=self.positive, negative=self.negative, control_net=self.control,
                      image=self.image, model=self.model, strength=.8, start_percent=.2,
                      end_percent=.7, 轮廓CFG=5.5)
        return il.ILCannyGuide().run(**(fields | kwargs))

    def test_native_control_and_off_paths(self):
        for options in (dict(strength=0), dict(end_percent=.2), dict(start_percent=.9)):
            self.assertEqual(self.guide(**options), (self.positive, self.negative, self.model))
        for options in (dict(轮廓CFG=0), dict(image=torch.zeros_like(self.image))):
            pos, neg, model = self.guide(**options)
            self.assertIs(model, self.model)
            control = pos[0][1]["control"]
            self.assertIs(control, neg[0][1]["control"])
            self.assertEqual((control.strength, control.timestep_percent_range), (.8, (.2, .7)))
        self.assertIsNone(self.model.hook)

    @patch.object(il.comfy.samplers, "calc_cond_batch")
    def test_only_the_positive_canny_delta_is_boosted_on_the_contour(self, predict):
        previous = Control()
        self.positive[0][1]["control"] = previous
        pos, _, guided = self.guide()
        self.assertIsNone(self.model.hook)
        self.assertIsNot(guided, self.model)
        meta = pos[0][1]
        control = meta["control"]
        control.timestep_range = (8., 2.)
        meta["model_conds"] = object()
        base = torch.full((1, 4, 9, 9), 17.)
        params = dict(model=object(), input=object(), model_options={"ip": object()},
                      cond=[meta], denoised=base, cond_denoised=base+2, sigma=torch.tensor([4.]))
        predict.return_value = [base]
        for cfg in (1., 2.5, 4.5):
            result = guided.hook(dict(params, cond_scale=cfg))
            self.assertEqual(result[0, 0, 4, 4], 17 + (5.5-cfg)*2)
            self.assertTrue((result[:, :, 0, :] == base[:, :, 0, :]).all())
            self.assertTrue(17 < result[0, 0, 4, 6] < result[0, 0, 4, 4])
            self.assertIs(meta["control"], control)
            predict.assert_called_once_with(params["model"], [[dict(meta, control=previous)]],
                                            params["input"], params["sigma"], params["model_options"])
            predict.reset_mock()
        self.assertTrue((base == 17).all())

    @patch.object(il.comfy.samplers, "calc_cond_batch")
    def test_schedule_bounds_and_missing_control(self, predict):
        pos, _, guided = self.guide()
        meta = pos[0][1]
        control = meta["control"]
        control.timestep_range = (8., 2.)
        base = torch.zeros(1, 4, 9, 9)
        params = dict(model=object(), input=object(), model_options={}, cond=[meta],
                      denoised=base, cond_denoised=base+1, sigma=torch.tensor([4.]), cond_scale=3.)
        for options in (dict(cond_scale=5.5), dict(cond_scale=7.), dict(sigma=torch.tensor([9.])),
                        dict(sigma=torch.tensor([1.])), dict(cond=[{}]), dict(cond=[{"control": Control()}])):
            self.assertIs(guided.hook(params | options), base)
        predict.assert_not_called()
        predict.return_value = [base]
        for sigma in (8., 2.):
            self.assertEqual(guided.hook(params | dict(sigma=torch.tensor([sigma]))).max(), 2.5)
            self.assertNotIn("control", predict.call_args.args[1][0][0])
        self.assertEqual(predict.call_count, 2)
        self.assertIs(meta["control"], control)
