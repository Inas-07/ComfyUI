"""Offline inference for lllyasviel/Annotators netG (anime) and HED weights."""
from pathlib import Path
import cv2
import numpy as np
import torch
from torch.nn import functional as F
import folder_paths
import comfy.model_management as mm


def _load(name):
    path = Path(folder_paths.models_dir) / "annotators" / name
    if not path.is_file():
        raise ValueError(f"缺少预处理权重 models/annotators/{name}")
    weights = torch.load(path, map_location="cpu", weights_only=True)
    return {name: t.float() for name, t in weights.items()}


def _conv(x, state, prefix, *, up=False, step=1):
    op = F.conv_transpose2d if up else F.conv2d
    weight = state[prefix + ".weight"]
    return op(x, weight, state[prefix + ".bias"], stride=step, padding=int(weight.shape[-1] > 1))


def _anime(x, state):
    # Eight encoder levels, mirror decoder with skip features. The output is
    # inverted into the white-on-black convention of the anime preprocessor.
    levels = []
    key = "module.model.model."
    for level in range(8):
        mm.throw_exception_if_processing_interrupted()
        if level:
            x = F.leaky_relu(x, .2)
        x = _conv(x, state, key + ("1" if level else "0"), step=2)
        if 0 < level < 7:
            x = F.instance_norm(x)
        levels.append((key, x))
        key += "3.model." if level else "1.model."
    for level in reversed(range(8)):
        key, skip = levels[level]
        if level < 7:
            x = torch.cat((skip, x), dim=1)
        x = _conv(F.relu(x), state, key + ("3" if level in (0, 7) else "5"), up=True, step=2)
        if level:
            x = F.instance_norm(x)
    return (1 - x.tanh()) * .5


def _hed(x, state):
    x = x - state["norm"]
    maps = []
    for i, count in enumerate((2, 2, 3, 3, 3), 1):
        mm.throw_exception_if_processing_interrupted()
        if i > 1:
            x = F.max_pool2d(x, 2)
        for j in range(count):
            x = F.relu(_conv(x, state, f"block{i}.convs.{j}"))
        logits = _conv(x, state, f"block{i}.projection")
        maps.append(F.interpolate(logits, size=maps[0].shape[-2:] if maps else logits.shape[-2:],
                                  mode="bilinear", align_corners=False))
    return torch.stack(maps).mean(dim=0).sigmoid()


@torch.inference_mode()
def detect(rgb, anime):
    state = _load("netG.pth" if anime else "ControlNetHED.pth")
    h, w = rgb.shape[:2]
    side = 768 if anime else 512
    image = cv2.resize(rgb, (side, side), interpolation=cv2.INTER_AREA)
    x = torch.from_numpy(image).movedim(-1, 0).unsqueeze(0).float()
    device = mm.get_torch_device()
    # Avoid retaining preprocessing weights alongside the checkpoint or ControlNet.
    if device.type == "cuda" and mm.get_free_memory(device) > 2300 * 1024**2:
        state = {k: t.to(device) for k, t in state.items()}
        x = x.to(device)
    result = _anime(x / 127.5 - 1, state) if anime else _hed(x, state)
    values = result[0, 0].cpu().numpy()
    return cv2.resize(values, (w, h), interpolation=cv2.INTER_LINEAR)
