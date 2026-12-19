"""CPU tests of reusable boundary masks and spatial conditioning."""
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import patch
import unittest

import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from transitions import BoundaryBand, RegionGuide, INNER, OUTER, BOTH, DIRECT, HEM, PLAIN, PIPING, SHADOW


class Boundaries(unittest.TestCase):
    def setUp(self):
        self.subject = torch.zeros(1,48,64)
        self.subject[:,10:38,12:52] = 1
        self.allow = torch.ones_like(self.subject)
        self.protect = torch.zeros_like(self.allow)
        self.protect[:,:,45:] = .01

    def test_sides_and_clipping(self):
        outer,inner,both = [BoundaryBand().run(self.subject,self.allow,k,5,0,self.protect)[0]
                            for k in (OUTER,INNER,BOTH)]
        self.assertFalse((outer*self.subject).any())
        self.assertFalse((inner*(1-self.subject)).any())
        self.assertTrue(torch.equal(outer+inner,both))
        self.assertEqual(outer[0,5,20],1)
        self.assertEqual(outer[0,4,20],0)
        self.assertFalse(both[:,:,45:].any())
        limit = self.allow.clone()
        limit[:,:,20:] = 0
        self.assertTrue(torch.equal(BoundaryBand().run(self.subject,self.allow,DIRECT,3,2,
                                                       self.protect,limit)[0],limit))

    def test_empty_and_batched_masks(self):
        s = torch.cat([self.subject, self.subject*0])
        self.allow[:,0:8] = 0
        out = BoundaryBand().run(s,self.allow,OUTER,6,2)[0]
        self.assertEqual(tuple(out.shape),(2,48,64))
        self.assertFalse(out[1].any())
        self.assertFalse(out[:,:8].any())
        self.assertTrue(out[0].any())
        with self.assertRaises(ValueError):
            BoundaryBand().run(s,self.allow[:,:,:12],OUTER,6,2)

    def test_only_masked_rgb_changes(self):
        image=torch.full((1,48,64,4),.7)
        band=BoundaryBand().run(self.subject,self.allow,OUTER,9,2,self.protect)[0]
        for style in [HEM,SHADOW,PIPING]:
            out,cond,mask=RegionGuide().run(image,band,[],None,"",0,style,4,.8,self.subject)
            self.assertTrue(torch.equal(out[mask==0],image[mask==0]))
            self.assertTrue(torch.equal(out[...,3],image[...,3]))
            self.assertFalse(torch.equal(image,out))
        self.assertTrue((image==.7).all())
        self.assertIs(RegionGuide().run(image,band,[],None,"",0,HEM,4,0)[0],image)
        self.assertIs(RegionGuide().run(image,band*0,[],None,"ignored",1,HEM,4,.9)[0],image)

    def test_regional_prompt_keeps_global_condition_and_projects_mask(self):
        image=torch.full((1,32,48,3),.7)
        global_cond=["prior"]
        nodes=SimpleNamespace(CLIPTextEncode=lambda:SimpleNamespace(encode=lambda clip,text:([text],)),
                              ConditioningSetMask=lambda:SimpleNamespace(
                                  append=lambda cond,m,area,w:([(cond[0],m,w)],)))
        with patch.dict(sys.modules,{"nodes":nodes}):
            out,conditions,m=RegionGuide().run(image,self.subject,global_cond,None,"blue linen",1.25,
                                                PLAIN,4,.8,None,(4,4,24,16))
        self.assertIs(out,image)
        self.assertEqual(global_cond,["prior"])
        self.assertEqual(conditions[0],"prior")
        self.assertEqual(conditions[1][0],"blue linen")
        self.assertIs(conditions[1][1],m)
        self.assertEqual(tuple(m.shape),(1,32,48))
        self.assertEqual(m[0,0,0],0)
        self.assertEqual(m[0,-1,-1],1)
        with self.assertRaises(ValueError):
            RegionGuide().run(image,self.subject,[],None,"",0,PLAIN,4,.8,None,(61,4,24,16))


if __name__=="__main__":
    unittest.main()
