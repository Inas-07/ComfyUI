"""Inspect local LoRA headers off the event loop. Never deserialize pickle weights."""
from functools import lru_cache
from math import prod
from pathlib import Path
from threading import Lock
from types import SimpleNamespace
import logging

import torch
from safetensors import safe_open, SafetensorError
import comfy.lora
import comfy.model_detection as detection
import folder_paths
from server import PromptServer

from .adapters import BASES, SNAP_FILES, A4
from .retouch import ANIMA, MODELS
from .version_routes import local, response


def signature(folder, name):
    path = folder_paths.get_full_path(folder, name)
    if path is None:
        raise FileNotFoundError(name)
    stat = Path(path).stat()
    return path, stat.st_size, stat.st_mtime_ns, stat.st_ino


def header(path):
    # safe_open checks offsets against the actual file size, including unfinished copies.
    with safe_open(path, framework="pt", device="cpu") as f:
        return {key: tuple(f.get_slice(key).get_shape()) for key in f.keys()}, f.metadata() or {}


@lru_cache(maxsize=8)
def model_index(stamp, anima):
    # Use the installed ComfyUI's aliases, including Diffusers, Kohya and both SDXL CLIPs.
    sd = {k: torch.empty(shape, device="meta", dtype=torch.float16)
          for k, shape in header(stamp[0])[0].items()}
    prefix = detection.unet_prefix_from_state_dict(sd)
    config = detection.model_config_from_unet(sd, prefix)
    if config is None:
        raise ValueError("无法识别底模")
    state = {"diffusion_model." + k[len(prefix):]: v for k, v in sd.items() if k.startswith(prefix)}
    model = SimpleNamespace(state_dict=lambda: state, model_config=config)
    keys = comfy.lora.model_lora_keys_unet(model, {})
    if not anima:
        clip = config.process_clip_state_dict(sd)
        comfy.lora.model_lora_keys_clip(SimpleNamespace(state_dict=lambda: clip), keys)
        state.update(clip)
    return {alias: (tuple(state[key].shape),
                    tuple(state[key[:-7] + ".bias"].shape) if key.endswith(".weight")
                    and key[:-7] + ".bias" in state else None)
            for alias, key in keys.items() if key in state}


PAIRS = ((".lora_down.weight", ".lora_up.weight"), (".lora_A.weight", ".lora_B.weight"),
         ("_lora.down.weight", "_lora.up.weight"), (".lora.down.weight", ".lora.up.weight"),
         (".lora_A", ".lora_B"), (".lora_linear_layer.down.weight", ".lora_linear_layer.up.weight"),
         (".lora_A.default.weight", ".lora_B.default.weight"))


def targets(sd):
    """Return the required model and bias shapes. Reject incomplete or unknown adapters."""
    todo = set(sd)
    needed = []
    for key, down in sd.items():
        for left, right in PAIRS:
            if not key.endswith(left):
                continue
            name = key[:-len(left)]
            up = sd.get(name + right, ())
            if (len(down) < 2 or len(up) < 2 or down[0] != up[1] or
                    min(*down, *up) <= 0 or prod(up[2:]) != 1):
                raise ValueError("缺少配对权重或维度不一致")
            todo.difference_update((key, name + right))
            alpha = name + ".alpha"
            if alpha in sd and prod(sd[alpha]) == 1:
                todo.discard(alpha)
            needed.append((name, 0, (up[0], prod(down[1:])), True))
            break
        else:
            for suffix, index in ((".diff_b", 1), (".diff", 0)):
                if key.endswith(suffix):
                    needed.append((key[:-len(suffix)], index, down, False))
                    todo.discard(key)
    if todo or not needed:
        raise ValueError("含未支持的权重格式或缺少配对权重")
    return needed


def check(sd, metadata, indexes):
    # A single small layer can coincidentally share its shape with another architecture.
    arch = (metadata.get("ss_base_model_version", "") or metadata.get("modelspec.architecture", "")).lower()
    if arch.startswith(("sd_v1", "sd_v2", "sd3", "stable-diffusion-v1", "stable-diffusion-v2",
                        "stable-diffusion-v3", "flux", "wan", "qwen-image")):
        return dict(models=[], reason="声明的底模不在当前工作流中 · " + arch[:50])
    family = "anima" if arch.startswith("anima") else "sdxl" if arch.startswith(("sdxl", "stable-diffusion-xl")) else None
    required = targets(sd)
    matches, best = [], 0
    for names, index in indexes:
        count = 0
        if family and (family == "anima") != any(name in BASES for name in names):
            continue
        for alias, slot, expected, flatten in required:
            actual = index.get(alias, (None, None))[slot]
            # A 2-D LoRA may represent a flattened convolution, e.g. 4 x 3 x 3 = 36.
            if actual and (actual == expected or
                           (flatten and len(actual) > 2 and
                            (actual[0], prod(actual[1:])) == expected)):
                count += 1
        best = max(best, count)
        if count == len(required):
            matches.extend(names)
    reason = ""
    if not matches:
        if best:
            reason = f"仅匹配 {best}/{len(required)} 组权重，未通过完整检查"
        elif any(k.startswith(("transformer.transformer_blocks.", "lora_unet_double_blocks_",
                               "transformer.single_transformer_blocks.")) for k in sd):
            reason = "FLUX 类权重，当前工作流没有匹配的底模"
        else:
            reason = "与本地可检查的底模均不匹配"
    return dict(models=matches, matched=best, total=len(required), reason=reason)


class Catalog:
    def __init__(self, models):
        self.models = models
        self.lock = Lock()
        self.files = {}
        self.bases = None
        self.indexes = []

    def scan(self):
        with self.lock:
            stamps, missing = {}, []
            for name, filename in self.models.items():
                try:
                    folder = "diffusion_models" if name in BASES else "checkpoints"
                    stamps[name] = signature(folder, filename)
                except OSError:
                    missing.append(name)
            if stamps != self.bases:
                indexes = []
                for name, stamp in stamps.items():
                    try:
                        index = model_index(stamp, name in BASES)
                    except Exception:
                        logging.exception("Atelier: cannot index %s", name)
                        missing.append(name)
                        continue
                    for names, known in indexes:
                        if (name in BASES) == (names[0] in BASES) and known == index:
                            names.append(name)
                            break
                    else:
                        indexes.append(([name], index))
                self.indexes = indexes
                self.bases = stamps if all(name not in stamps for name in missing) else None
                self.files.clear()

            items, cache = [], {}
            for name in folder_paths.get_filename_list("loras"):
                if not name.lower().endswith(".safetensors"):
                    info = dict(models=[], reason="仅自动检查 .safetensors 文件")
                else:
                    try:
                        stamp = signature("loras", name)
                        info = self.files.get(stamp)
                        if info is None:
                            try:
                                info = check(*header(stamp[0]), self.indexes)
                            except ValueError as error:
                                info = dict(models=[], reason=str(error)[:100])
                        cache[stamp] = info
                    except (OSError, SafetensorError, RuntimeError, OverflowError):
                        info = dict(models=[], reason="文件正在写入、已损坏或暂时无法读取")
                items.append(dict(name=name, **info))
            self.files = cache
            return dict(items=items, anima=ANIMA, missing=missing)


catalog = Catalog({name: filename for name, (filename, _) in MODELS.items()})
anima_catalog = Catalog(BASES)
REFERENCES = {filename: adapter for adapter, filename in SNAP_FILES.items()}
REFERENCES["lora84_010788.safetensors"] = A4


def anima_loras():
    result = anima_catalog.scan()
    for item in result["items"]:
        if item["name"] in REFERENCES and not item["models"]:
            item["reason"] = "专用参考权重，请在 #81 选择 " + REFERENCES[item["name"]]
    return result


@PromptServer.instance.routes.get("/character_atelier/loras")
async def lora_catalog(request):
    local(request)
    return await response(anima_loras if request.query.get("family") == "anima" else catalog.scan)
