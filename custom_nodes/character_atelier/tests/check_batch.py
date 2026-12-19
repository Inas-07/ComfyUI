"""Run with the ComfyUI Python interpreter. No checkpoint or active server needed."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import torch

atelier = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(atelier.parents[1]), str(atelier)]
import seed_batch as sb


class BatchChecks(unittest.TestCase):
    def test_seeds(self):
        self.assertEqual(sb.make_seeds("0  9，42\n13", sb.FIXED, 1), [0, 9, 42, 13])
        self.assertEqual(sb.make_seeds("0,1", sb.FILL, 3)[:2], [0, 1])
        self.assertEqual(len(set(sb.make_seeds("", sb.RANDOM, 16))), 16)
        for text in ("", "1 -2", "3.3", str(2**64), "12 " * 17):
            with self.assertRaises(ValueError):
                sb.make_seeds(text, sb.FIXED, 1)
        with self.assertRaises(ValueError):
            sb.make_seeds("1,2,3", sb.FILL, 2)

    def test_width(self):
        x = torch.zeros(1, 4, 96, 96)
        with patch.object(sb.mm, "get_torch_device", return_value=torch.device("cuda")), \
                patch.object(sb.mm, "get_total_memory", return_value=12*1024**3), \
                patch.object(sb.mm, "get_free_memory", return_value=6*1024**3):
            self.assertEqual(sb.choose_width(x, False, "自动", "euler"), 2)
            self.assertEqual(sb.choose_width(x, True, "自动", "euler"), 1)
            self.assertEqual(sb.choose_width(x, False, "4", "euler_ancestral"), 1)

    def test_retry_does_not_drop_or_reorder_a_seed(self):
        x = torch.zeros(1, 4, 12, 12)
        calls = []
        def sampler(model, noise, *args, **kwargs):
            calls.append(noise.shape[0])
            if len(calls) == 2:
                raise torch.cuda.OutOfMemoryError("simulated allocation failure")
            return noise
        with patch.object(sb.comfy.sample, "fix_empty_latent_channels", return_value=x), \
                patch.object(sb.comfy.sample, "sample", side_effect=sampler), \
                patch.object(sb.latent_preview, "prepare_callback", return_value=None), \
                patch.object(sb.mm, "soft_empty_cache"):
            seeds = (3, 44, 77, 109, 256)
            latent, report = sb.BatchSampler().run(None, 12, 5., "euler", "normal", [], [],
                                                   {"samples": x}, .5, seeds, "2")
            self.assertEqual(calls, [2, 2, 1, 1, 1])
            expected = torch.cat([sb.comfy.sample.prepare_noise(x, s) for s in seeds])
            self.assertTrue(torch.equal(latent["samples"], expected))
            self.assertIn("2 + 1 + 1 + 1", report)


if __name__ == "__main__":
    unittest.main()
