"""List output for stock samplers and explicit microbatches for 2D latents."""
import logging
import re
import secrets

import torch
import comfy.model_management as mm
import comfy.sample
import comfy.samplers
import latent_preview
import nodes

FIXED, FILL, RANDOM = "使用手填列表", "不足数量随机补齐", "每次全部随机"
SIZES = ["自动", "1", "2", "4"]
MAX_COUNT = 16


def make_seeds(text, mode, count):
    if not 1 <= count <= MAX_COUNT:
        raise ValueError("数量必须是 1–16。")
    items = [] if mode == RANDOM else [s for s in re.split(r"[,，;\s；]+", text.strip()) if s]
    if len(items) > MAX_COUNT or any(not re.fullmatch(r"[0-9]{1,20}", s) for s in items):
        raise ValueError("最多 16 个非负整数种子，用逗号、空格或换行分隔。")
    seeds = list(map(int, items))
    if any(s >= 2**64 for s in seeds):
        raise ValueError("种子不能超过 2⁶⁴−1。")
    if mode == FIXED and not seeds:
        raise ValueError("请填写种子，或选用随机模式。")
    if mode not in (FIXED, FILL, RANDOM):
        raise ValueError("请选择一种种子模式。")
    if mode == FILL and len(seeds) > count:
        raise ValueError("手填种子超过目标数量，请增加数量或改用手填列表。")
    while mode != FIXED and len(seeds) < count:
        candidate = secrets.randbits(48)
        if candidate not in seeds:
            seeds.append(candidate)
    return seeds


class SeedList:
    CATEGORY = "立绘 / 批量与传图"
    FUNCTION = "run"
    RETURN_TYPES = ("ATELIER_SEEDS", "INT", "STRING")
    RETURN_NAMES = ("批量计划", "逐个种子", "实际种子")
    OUTPUT_IS_LIST = (False, True, False)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "种子列表": ("STRING", {"default": "45177, 72163", "multiline": True, "dynamicPrompts": False}),
            "模式": ([FIXED, FILL, RANDOM],),
            "目标数量": ("INT", {"default": 2, "min": 1, "max": MAX_COUNT}),
        }}

    @classmethod
    def IS_CHANGED(cls, 种子列表, 模式, 目标数量):
        return 种子列表 if 模式 == FIXED else float("nan")

    def run(self, 种子列表, 模式, 目标数量):
        seeds = make_seeds(种子列表, 模式, 目标数量)
        text = ", ".join(map(str, seeds))
        return {"ui": {"seeds": [text]}, "result": (tuple(seeds), seeds, text)}


def choose_width(samples, controlled, requested, sampler):
    # Extra noise in stochastic samplers uses a single seed per invocation.
    # Keep each such invocation independent even if a larger width was requested.
    if sampler not in ("euler", "heun", "dpmpp_2m", "lms", "ddim"):
        return 1
    if requested != "自动":
        return int(requested)
    device = mm.get_torch_device()
    if device.type != "cuda":
        return 1
    total = mm.get_total_memory(device) / 1024**3
    free = mm.get_free_memory(device) / 1024**3
    pixels = samples.shape[-1] * samples.shape[-2] * 64
    if total >= 22 and free > 12 and pixels <= 1024**2:
        return 2 if controlled else 4
    if total >= 11 and free >= 4 and not controlled and pixels <= 896**2:
        return 2
    return 1


class BatchSampler:
    CATEGORY = SeedList.CATEGORY
    FUNCTION = "run"
    RETURN_TYPES = ("LATENT", "STRING")
    RETURN_NAMES = ("批量潜空间", "执行记录")

    @classmethod
    def INPUT_TYPES(cls):
        values = nodes.KSampler.INPUT_TYPES()["required"].copy()
        del values["seed"]
        values["批量计划"] = ("ATELIER_SEEDS",)
        values["单批上限"] = (SIZES,)
        return {"required": values}

    def run(self, model, steps, cfg, sampler_name, scheduler, positive, negative, latent_image, denoise,
            批量计划, 单批上限):
        if not 批量计划:
            raise ValueError("批量计划不能为空。")
        x = latent_image["samples"]
        if x.is_nested or x.ndim != 4 or x.shape[0] != 1:
            raise ValueError("请连接单张 2D 潜图，每个种子会从此图独立采样。视频或已有批次可改用「逐个种子」输出。")
        x = comfy.sample.fix_empty_latent_channels(model, x, latent_image.get("downscale_ratio_spacial"),
                                                   latent_image.get("downscale_ratio_temporal"))
        mask = latent_image.get("noise_mask")
        controlled = any(c.get("control") is not None for stream in (positive,negative) for _,c in stream)
        width = min(len(批量计划), choose_width(x, controlled, 单批上限, sampler_name))
        results, widths = [], []
        offset = 0
        while offset < len(批量计划):
            mm.throw_exception_if_processing_interrupted()
            group = 批量计划[offset:offset+width]
            images = x.expand(len(group), -1, -1, -1).contiguous()
            noise = torch.cat([comfy.sample.prepare_noise(x, seed) for seed in group])
            try:
                batch = comfy.sample.sample(model, noise, steps, cfg, sampler_name, scheduler, positive,
                                            negative, images, denoise=denoise, noise_mask=mask,
                                            callback=latent_preview.prepare_callback(model, steps), seed=group[0])
            except Exception as ex:
                if not mm.is_oom(ex) or len(group) == 1:
                    raise
                width = max(1, len(group)//2)
                logging.warning("Atelier: retrying unfinished seeds at batch size %d", width)
            else:
                results.append(batch.cpu())
                widths.append(len(group))
                offset += len(group)
                continue
            del images, noise
            mm.soft_empty_cache()
        out = latent_image.copy()
        for k in ("batch_index", "downscale_ratio_spacial", "downscale_ratio_temporal"):
            out.pop(k, None)
        out["samples"] = torch.cat(results)
        report = f"{len(批量计划)} 张 · 分批 " + " + ".join(map(str, widths))
        logging.info("Atelier %s | %s", report, 批量计划)
        return (out, report)


class BatchDecode(nodes.VAEDecode):
    """Bound the VAE peak after a multi-ControlNet comparison on a small GPU."""
    CATEGORY = SeedList.CATEGORY

    def decode(self, vae, samples):
        x = samples["samples"]
        if x.is_nested or x.ndim != 4:
            return super().decode(vae, samples)
        device = mm.get_torch_device()
        if device.type == "cuda":
            reserve = min(4 * 1024**3, mm.get_total_memory(device) // 3)
            if mm.get_free_memory(device) < reserve:
                mm.free_memory(reserve, device)
        frames = []
        for item in x.split(1):
            mm.throw_exception_if_processing_interrupted()
            frames.append(vae.decode(item).cpu())
        return (torch.cat(frames),)
