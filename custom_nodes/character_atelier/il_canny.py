"""SDXL contour guidance for the skinGen-IL sampling pass."""
import torch.nn.functional as F

import comfy.samplers
import nodes


def contour_band(image, size):
    # Pool before softening so even one-pixel edits survive the VAE downscale.
    edges = F.adaptive_max_pool2d(image[:, None, :, :, 0].float(), size)
    return F.avg_pool2d(F.max_pool2d(edges, 3, 1, 1), 3, 1, 1)


def contour_guidance(image, controls, target):
    band = None

    def boost(args):
        nonlocal band
        result = args["denoised"]
        extra = target - args["cond_scale"]
        if extra <= 0:
            return result

        # Compare the same positive branch at the same sigma. Keep the prompt,
        # IP-Adapter and any earlier ControlNets in both predictions.
        plain = []
        changed = False
        for entry in args["cond"]:
            control = entry.get("control")
            if control in controls and control.timestep_range is not None:
                start, end = control.timestep_range
                if end <= args["sigma"][0] <= start:
                    entry = entry.copy()
                    if control.previous_controlnet is None:
                        del entry["control"]
                    else:
                        entry["control"] = control.previous_controlnet
                    changed = True
            plain.append(entry)
        if not changed:
            return result

        if band is None or band.shape[-2:] != result.shape[-2:]:
            band = contour_band(image, result.shape[-2:])
        # calc_cond_batch does not re-enter CFG or run the negative branch.
        positive, = comfy.samplers.calc_cond_batch(
            args["model"], [plain], args["input"], args["sigma"], args["model_options"])
        return result + extra * ((args["cond_denoised"] - positive) * band.to(result))

    return boost


class ILCannyGuide:
    CATEGORY, FUNCTION = "立绘 / 分步重绘", "run"
    RETURN_TYPES = ("CONDITIONING", "CONDITIONING", "MODEL")
    RETURN_NAMES = ("positive", "negative", "model")

    @classmethod
    def INPUT_TYPES(cls):
        spec = nodes.ControlNetApplyAdvanced.INPUT_TYPES()
        spec["required"].update(model=("MODEL",), 轮廓CFG=("FLOAT", {
            "default": 5.5, "min": 0., "max": 12., "step": .1,
            "tooltip": "06 的 CFG 较低时，仅在 03 轮廓附近补强 Canny 的正向引导。"
                       "0 恢复常规 ControlNet。强度设为 0 则完全关闭 Canny。"}))
        return spec

    def run(self, positive, negative, control_net, image, model, strength, start_percent,
            end_percent, 轮廓CFG, vae=None):
        if not strength or start_percent >= end_percent:
            return positive, negative, model
        pos, neg = nodes.ControlNetApplyAdvanced().apply_controlnet(
            positive, negative, control_net, image, strength, start_percent, end_percent, vae=vae)
        if not 轮廓CFG or not image[..., 0].any():
            return pos, neg, model

        controls = {entry["control"] for _, entry in pos}
        guided = model.clone()
        guided.set_model_sampler_post_cfg_function(contour_guidance(image, controls, 轮廓CFG))
        return pos, neg, guided
