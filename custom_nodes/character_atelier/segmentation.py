"""Interactive point and box selection for the in-canvas editor."""
import asyncio
import base64
from functools import lru_cache
import hashlib
import io
import json
import logging
import math
from pathlib import Path

from aiohttp import web
import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError
import torch

import folder_paths
from server import PromptServer
from .retouch import run_qwen, run_worker


@lru_cache(maxsize=1)
def predictor():
    from segment_anything import SamPredictor, sam_model_registry

    model = sam_model_registry["vit_b"]()
    directory = Path(folder_paths.models_dir) / "sams"
    for filename in ("sam_vit_b_01ec64-c1ea755cb13b.pth", "sam_vit_b_01ec64.pth"):
        path = directory / filename
        if not path.is_file():
            continue
        try:
            model.load_state_dict(torch.load(path, weights_only=True, map_location="cpu"))
            return SamPredictor(model.eval())
        except (OSError, RuntimeError, ValueError, EOFError):
            logging.warning("Character Atelier: cannot load %s", filename, exc_info=True)
    raise ValueError("未找到可用的 SAM ViT-B 权重。请检查 models/sams，或切换到手动画笔。")


def encode(sam, image, key):
    # Retain only the last crop's CPU features. Do not pin VRAM between clicks.
    if getattr(sam, "crop_key", None) == key and sam.is_image_set:
        return
    sam.crop_key = None
    if torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > 3 * 1024**3:
        try:
            sam.model.cuda()
            sam.set_image(image)
            sam.features = sam.features.cpu()
        except torch.cuda.OutOfMemoryError:
            sam.reset_image()
        finally:
            sam.model.cpu()
    else:
        sam.reset_image()
    if not sam.is_image_set:
        sam.set_image(image)
    sam.crop_key = key


@torch.inference_mode()
def segment(png, hints):
    # The browser sends a bounded crop only. No server-side filename is accepted.
    with Image.open(io.BytesIO(png), formats=["PNG"]) as im:
        w, h = im.size
        if max(w, h) > 1024 or not isinstance(hints, dict):
            raise ValueError("选区预览无效，请重试。")
        image = np.array(im.convert("RGB"))
    points, box = hints.get("points"), hints.get("box")
    if not isinstance(points, list) or len(points) > 32:
        raise ValueError("最多可使用 32 个标记点。")
    for point in points:
        if (not isinstance(point, list) or len(point) != 3 or
                not all(type(v) is int for v in point) or not 0 <= point[0] < w or
                not 0 <= point[1] < h or point[2] not in (0, 1)):
            raise ValueError("请在图内标记。")
    if box is not None:
        if (not isinstance(box, list) or len(box) != 4 or not all(type(v) is int for v in box)
                or not 0 <= box[0] < box[2] <= w or not 0 <= box[1] < box[3] <= h):
            raise ValueError("请在图内重新框选。")
    elif not any(p[2] for p in points):
        raise ValueError("先点选目标，或拖框定位。")

    sam = predictor()
    encode(sam, image, hashlib.sha256(png).digest())
    masks, scores, _ = sam.predict(
        point_coords=np.asarray([p[:2] for p in points]) if points else None,
        point_labels=np.asarray([p[2] for p in points]) if points else None,
        box=np.asarray(box) if box else None,
        multimask_output=True,
    )
    # Prefer candidates that respect every positive and negative click.
    for x, y, label in points:
        scores -= (masks[:, y, x] != label).astype(np.float32)
    ordered = masks[np.argsort(-scores)]
    # One compact RGB PNG carries the three alternatives in score order.
    ok, out = cv2.imencode(".png", np.moveaxis(ordered[::-1], 0, -1).astype(np.uint8) * 255)
    if not ok:
        raise RuntimeError("mask encoding failed")
    return out.tobytes()


_lock = asyncio.Lock()


@PromptServer.instance.routes.post("/character_atelier/segment")
async def select_region(request):
    if request.content_type != "image/png" or not 0 < (request.content_length or 0) <= 5_000_000:
        return web.Response(status=400, text="请使用有效的选区预览。")
    try:
        hints = json.loads(request.headers.get("X-Atelier-Hints", "{}"))
        png = await request.read()
        async with _lock:
            body = await asyncio.to_thread(segment, png, hints)
        return web.Response(body=body, content_type="image/png")
    except (UnidentifiedImageError, Image.DecompressionBombError, json.JSONDecodeError):
        return web.Response(status=400, text="无法读取预览，请重新选择。")
    except ValueError as error:
        return web.Response(status=400, text=str(error))
    except ImportError:
        return web.Response(status=503, text="智能选区需要 segment_anything。仍可使用手动画笔。")
    except Exception:
        logging.exception("Character Atelier segmentation failed")
        return web.Response(status=500, text="分割失败，请重新框选或使用手动画笔。")


CAPTION_LIMITS = {
    # default, min, max
    "edge": (768, 384, 1536),
    "visual": (640, 256, 2048),
    "words": (60, 10, 300),
    "tokens": (180, 32, 896),
    "temperature": (0.1, 0, 1.5),
    "top_p": (0.95, 0.05, 1),
    "repeat": (1.08, 0.8, 1.5),
    "seed": (178, 0, 2147483647),
    "threshold": (0.17, 0.01, 0.99),
    "tag_count": (60, 1, 150),
}


def caption_options(values):
    if not isinstance(values, dict):
        raise ValueError("反推参数格式有误。")
    opts = {}
    for name, (default, low, high) in CAPTION_LIMITS.items():
        value = values.get(name, default)
        if (type(value) not in (int, float) or not low <= value <= high
                or not math.isfinite(value) or (type(default) is int and type(value) is not int)):
            raise ValueError(f"{name} 超出范围，请填 {low} 到 {high} 之间的值。")
        opts[name] = value
    engine = values.get("engine", "qwen")
    if engine not in ("qwen", "torii", "pixai", "hybrid"):
        raise ValueError("没有这个本机反推模型。")
    focus, style = values.get("focus", "all"), values.get("style", "tags")
    if focus not in ("all", "outfit", "style", "pose", "detail", "adult", "custom"):
        raise ValueError("不支持的反推模式。")
    if style not in ("tags", "sentence", "booru"):
        raise ValueError("不支持的输出格式。")
    instruction = values.get("instruction", "")
    if not isinstance(instruction, str) or len(instruction) > 400:
        raise ValueError("补充要求最多 400 字。")
    if engine == "qwen" and focus == "custom" and not instruction.strip():
        raise ValueError("自定义模式需要填写反推要求。")
    length = values.get("format", "short")
    if length not in ("short", "long"):
        raise ValueError("请选择有效的描述长度。")
    return dict(opts, engine=engine, format=length, focus=focus, style=style, instruction=instruction.strip())


def describe(png, options):
    with Image.open(io.BytesIO(png), formats=["PNG"]) as im:
        if max(im.size) > options["edge"]:
            raise ValueError("反推图片尺寸超出限制。")
        im.load()
    payload = dict(image=base64.b64encode(png).decode("ascii"), **options)
    if options["engine"] in ("pixai", "hybrid"):
        root = Path(folder_paths.models_dir) / "pixai" / "pixai-tagger-v1.0"
        if not (root / "model.safetensors").is_file():
            raise ValueError("请检查 models/pixai/pixai-tagger-v1.0 中的权重。")
        # Sequential processes release VRAM before the VLM starts.
        tags = run_worker("pixai.py", dict(payload, directory=str(root)))
        if options["engine"] == "pixai":
            if not tags:
                raise ValueError("没有标签达到阈值。请适当降低阈值，或扩大框选范围。")
            return ", ".join(tags)
        payload["hints"] = tags
    return run_qwen(payload)


_vision_lock = asyncio.Lock()


@PromptServer.instance.routes.post("/character_atelier/describe")
@PromptServer.instance.routes.post("/character_atelier/describe/v2")
async def describe_region(request):
    if request.content_type != "image/png" or not 0 < (request.content_length or 0) <= 10_000_000:
        return web.Response(status=400, text="请先选择有效参考图。")
    if _vision_lock.locked():
        return web.Response(status=409, text="上一张图片仍在反推，请稍后重试。")
    try:
        raw = request.headers.get("X-Atelier-Options")
        if raw is None:
            values = dict(request.query, edge=1024)  # Previous editor versions.
        else:
            try:
                values = json.loads(base64.b64decode(raw, validate=True).decode("utf8"))
            except (ValueError, RecursionError):
                raise ValueError("无法读取反推参数。") from None
        options = caption_options(values)
        png = await request.read()
        async with _vision_lock:
            result = await asyncio.to_thread(describe, png, options)
        return web.json_response({"text": result})
    except ValueError as error:
        return web.Response(status=400, text=str(error))
    except Exception:
        logging.exception("Character Atelier image description failed")
        return web.Response(status=500, text="图片反推没有完成，请查看 ComfyUI 日志并检查本地模型。")
