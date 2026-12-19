"""Run with the ComfyUI interpreter. No inference or checkpoint required."""
from pathlib import Path
import sys
from types import ModuleType
import unittest
from unittest.mock import patch

import torch

root = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root.parents[1]))
pkg=ModuleType("atelier_local")
pkg.__path__=[str(root)]
sys.modules[pkg.__name__]=pkg
with patch.object(sys, "argv", ["test","--cpu"]):
    import comfy.options
    comfy.options.enable_args_parsing()
    import nodes
    from atelier_local import retouch as rt
    from atelier_local.transitions import RegionGuide, PLAIN


class SamplingChecks(unittest.TestCase):
    def test_previews_match_sampling_values_for_all_modes(self):
        meta=rt.sampling_presets()
        for task,record in meta["tasks"].items():
            for variant in [task, "draw_"+task] if task!="custom" else [task]:
                for alias in (rt.PRESET, rt.AUTO):
                    result=rt.Settings().run(variant,next(iter(rt.MODELS)),"贴合草图",alias,alias,0,0)
                    self.assertEqual(result[1:4],(record["kind"],record["erase"],record["seed"]))
                    self.assertEqual(result[8],record["amount"])
        self.assertEqual(rt.effective_settings("custom","去薄袜")["amount"],.24)
        self.assertEqual(rt.effective_settings("custom","衣物破损")["amount"],.42)
        self.assertEqual(rt.effective_settings("custom")["seed"],381219)
        self.assertEqual(rt.effective_settings("draw_soft","补画皮肤","否",.37,1),
                         dict(kind="补画皮肤",erase=False,amount=.37,seed=1))


class PromptChecks(unittest.TestCase):
    def test_main_and_local_text(self):
        args=("custom",next(iter(rt.MODELS)),"自定义","不指定","white shirt seam","","自动识别中英文")
        self.assertEqual(rt.LocalPrompt().run(*args),("white shirt seam",""))
        self.assertIn("adult woman",rt.Prompt().run(*args)[0])
        self.assertEqual(rt.LocalPrompt().run(*args[:4],"","stripes","自动识别中英文"),("","stripes"))
        self.assertEqual(rt.LocalPrompt().run(*args[:4],"wool","spots","完整英文直通"),("wool","spots"))
        self.assertIn("white",rt.LocalPrompt().run(*args[:2],"白衬衫","不指定","","","自动识别中英文")[0])

    def test_actual_conditioning_binds_both_outputs_to_same_blue_mask(self):
        class Clip:
            def tokenize(self,text):
                return text
            def encode_from_tokens_scheduled(self,text):
                return [[text,{}]]
        image=torch.zeros(1,12,14,3)
        region=torch.zeros(1,12,14)
        region[:,2:6,3:8]=1
        positive=[["original",{}]]
        negative=[["original negative",{}]]
        with patch.object(rt,"translate",return_value=["white seam","black stripe"]) as convert:
            out,p,m,n=RegionGuide().run(image,region,positive,Clip(),"白色细边",1.15,PLAIN,5,.7,
                                        负向=negative,额外排除="黑色条纹",模型名=rt.ANIMA)
        self.assertFalse(convert.call_args.args[1])
        self.assertIs(image,out)
        self.assertEqual(positive,p[:1])
        self.assertEqual(negative,n[:1])
        for cond,text in [(p,"white seam"),(n,"black stripe")]:
            self.assertEqual(cond[1][0],text)
            self.assertTrue(torch.equal(cond[1][1]["mask"],m))
            self.assertEqual(cond[1][1]["mask_strength"],1.15)
        with patch.object(rt,"translate",side_effect=AssertionError):
            for enabled,mask in [(True,region*0),(False,region)]:
                out,p,m,n=RegionGuide().run(image,mask,positive,Clip(),"不翻译",1,PLAIN,4,1,
                                            负向=negative,启用衔接=enabled)
                self.assertIs(p,positive)
                self.assertIs(n,negative)
                self.assertIs(out,image)


if __name__=="__main__":
    unittest.main()
