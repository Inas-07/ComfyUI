"""Family-specific stage nodes. Keep the original skinGen and clothGen contracts unchanged."""
import importlib
import inspect
import logging
from pathlib import Path

import cv2
import folder_paths
import nodes
import numpy as np
import torch

from .il_canny import ILCannyGuide
from .retouch import ANIMA, ILV5, MODELS, SPLIT, Brush, Loader, inp, multi
from .skin import byte, mask8, tensor
from .transitions import projection

CATEGORY = "立绘 / 分步重绘"
GREEN, LOCAL = "原图绿色选区", "原图局部"
S1 = "S1 · NoobAI Style 448"
A1, A2 = "A1 · SnapRef v3", "A2 · SnapRef v2s"
A3, A4 = "A3 · Anima IP-Adapter", "A4 · 双图风格迁移"
SNAP_FILES = {A1: "snapref_v3.safetensors", A2: "snapref_v2s_pre1.safetensors"}
BASES = {ANIMA: MODELS[ANIMA][0], "B1 · Anima Aesthetic 1.1": "anima-aesthetic-v1.1.safetensors",
         "B2 · Anima Turbo 1.2b": "anima-turbo-v1.2b.safetensors"}
VISION = "CLIP-ViT-bigG-14-laion2B-39B-b160k.safetensors"
SIGLIP = "ip_adapter-Character_Reference-10.safetensors"


def extension(key):
    cls = nodes.NODE_CLASS_MAPPINGS.get(key)
    if cls is None:
        raise RuntimeError(f"未加载节点 {key}，请检查插件和启动日志，或关闭对应引导。")
    return cls


class AdapterBrush(Brush):
    RETURN_TYPES = (*Brush.RETURN_TYPES, "MASK")
    RETURN_NAMES = (*Brush.RETURN_NAMES, "受保护绿色")

    @classmethod
    def INPUT_TYPES(cls):
        spec = inp(原图="IMAGE", 透明遮罩="MASK", 方案=[SPLIT], 笔迹=multi(),
                   保护绿色=("BOOLEAN", {"default": False, "tooltip": "默认按红蓝分区重绘绿区内的重叠部分。开启后保留绿色原像素，不影响图像参考取样。"}))
        spec["hidden"] = {"graph": "PROMPT", "uid": "UNIQUE_ID"}
        return spec

    def run(self, 原图, 透明遮罩, 方案, 笔迹, 保护绿色, graph=None, uid=None):
        result = super().run(原图, 透明遮罩, 方案, 笔迹, graph=graph, uid=uid, protect_green=保护绿色)
        # Never repeat noisy, redrawable tokens in the legacy self-attention reference.
        return (*result, result[2] * (result[0] == 0))


class ILSkinBrush(AdapterBrush):
    """Reference selection never cuts holes in the red/blue sampling geometry."""
    RETURN_NAMES = (*Brush.RETURN_NAMES[:2], "绿色参考", *Brush.RETURN_NAMES[3:], "红区外绿色")

    @classmethod
    def INPUT_TYPES(cls):
        spec = super().INPUT_TYPES()
        del spec["required"]["保护绿色"]
        return spec

    def run(self, 原图, 透明遮罩, 方案, 笔迹, graph=None, uid=None):
        return super().run(原图, 透明遮罩, 方案, 笔迹, False, graph, uid)


def green_reference(original, green):
    """Only pixels painted green contribute color. Fill holes and square padding by nearest sample."""
    rgb = byte(original)
    selected = mask8(green, rgb.shape) > 0
    if not selected.any():
        return None
    # Ignore isolated brush antialiasing specks when computing the crop.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(selected.astype(np.uint8))
    keep = np.flatnonzero(stats[1:, 4] >= max(1, stats[1:, 4].max() * .001)) + 1
    area = np.isin(labels, keep)
    x, y, w, h = cv2.boundingRect(area.astype(np.uint8))
    patch = rgb[y:y+h, x:x+w]
    mask = area[y:y+h, x:x+w]
    _, nearest = cv2.distanceTransformWithLabels((~mask).astype(np.uint8), cv2.DIST_L2, 5,
                                                 labelType=cv2.DIST_LABEL_PIXEL)
    filled = patch[mask][nearest - 1]
    dy, dx = max(w-h, 0), max(h-w, 0)
    square = cv2.copyMakeBorder(filled, dy//2, dy-dy//2, dx//2, dx-dx//2, cv2.BORDER_REPLICATE)
    return tensor(cv2.resize(square, (448, 448), interpolation=cv2.INTER_AREA if max(w,h)>448 else cv2.INTER_CUBIC))


class ILReference:
    CATEGORY, FUNCTION = CATEGORY, "run"
    adapters = [S1]
    weight = .55
    RETURN_TYPES = ("ATELIER_REFERENCE", "IMAGE", "MASK")
    RETURN_NAMES = ("参考设置", "参考图", "采样遮罩")

    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE", 绿色参考="MASK", 局部原图="IMAGE", 局部采样="MASK",
                   保护范围="MASK", 回贴位置="ATELIER_RECT",
                   启用=("BOOLEAN", {"default": True}), 适配器=cls.adapters,
                   来源=([GREEN, LOCAL], {"tooltip": "绿色取自本轮 01。没有绿色时跳过引导。衣物可用 03 的局部原图。"}),
                   强度=("FLOAT", {"default": cls.weight, "min": 0., "max": 1.5, "step": .05,
                                 "tooltip": "0 关闭参考。A4 使用此值混合局部迁移结果，最高 1。"}))

    def run(self, 原图, 绿色参考, 局部原图, 局部采样, 保护范围, 回贴位置, 启用, 适配器, 来源, 强度):
        lock = projection(byte(保护范围).astype(np.float32)/255, 回贴位置, tuple(局部采样.shape[1:]))
        mask = 局部采样 * torch.from_numpy(lock == 0).to(局部采样)
        return self.reference(原图, 绿色参考, 局部原图, mask, 启用, 适配器, 来源, 强度)

    @staticmethod
    def reference(原图, 绿色参考, 局部原图, mask, 启用, 适配器, 来源, 强度):
        ref = green_reference(原图, 绿色参考) if 来源 == GREEN else 局部原图
        active = 启用 and 强度 > 0 and ref is not None
        if ref is None:
            if 启用:
                logging.warning("原图无有效绿色选区，跳过图像参考。")
            ref = torch.zeros((1, 448, 448, 3))
        return (适配器 if active else None, ref, 强度, mask), ref, mask


class ILSkinReference(ILReference):
    @classmethod
    def INPUT_TYPES(cls):
        spec = super().INPUT_TYPES()
        del spec["required"]["保护范围"], spec["required"]["回贴位置"]
        return spec

    def run(self, 原图, 绿色参考, 局部原图, 局部采样, 启用, 适配器, 来源, 强度):
        return self.reference(原图, 绿色参考, 局部原图, 局部采样, 启用, 适配器, 来源, 强度)


class AnimaReference(ILReference):
    adapters = [A1, A2, A3, A4]
    weight = 1.


def style448(model, ref, weight, mask):
    import comfy.clip_vision
    cls = extension("IPAdapterAdvancedSizeAware")
    ip = importlib.import_module(cls.__module__)
    utils = importlib.import_module(".utils", ip.__package__)
    vision = comfy.clip_vision.load(folder_paths.get_full_path_or_raise("clip_vision", VISION))
    if vision is None:
        raise ValueError(f"无法载入 {VISION}")
    emb = vision.model.vision_model.embeddings
    pe = emb.position_embedding.weight
    # The extension's size node calls get_device() on offloaded CPU parameters.
    resized = ip.interpolate_embeddings(448, emb.patch_embedding.kernel_size[0], pe.float()[None])
    emb.position_embedding = torch.nn.Embedding.from_pretrained(resized[0].to(pe))
    vision.image_size = 448
    adapter = utils.ipadapter_model_loader(folder_paths.get_full_path_or_raise("ipadapter", "FurStyleIPAdapterV1.safetensors"))
    return cls().apply_ipadapter(model, adapter, weight=weight, image=ref, clip_vision=vision,
                                 attn_mask=mask, end_at=.9)[0]


def legacy_qkv(compute):
    # ComfyUI 0.22 passes transformer_options only to compute_attention.
    def call(x, context=None, rope_emb=None, transformer_options=None):
        return compute(x, context, rope_emb=rope_emb)
    return call


def snapref(model, clip, vae, ref, name, weight):
    dm = model.get_model_object("diffusion_model")
    for block in dm.blocks:
        attn = block.self_attn
        if "transformer_options" not in inspect.signature(attn.compute_qkv).parameters:
            attn.compute_qkv = legacy_qkv(attn.compute_qkv)
    return extension("SnapRef")().apply(model, clip, vae, ref, SNAP_FILES[name], "style", False, 1.,
                                         weight_1=weight)[0]


class ILModel:
    CATEGORY, FUNCTION = CATEGORY, "run"
    RETURN_TYPES = ("MODEL", "CLIP", "VAE", "STRING")
    RETURN_NAMES = ("模型", "CLIP", "VAE", "提示词预设")

    @classmethod
    def INPUT_TYPES(cls):
        return inp(参考设置="ATELIER_REFERENCE", 底模=["WAI Illustrious v17", "NoobAI XL 1.1", ILV5])

    def run(self, 参考设置, 底模):
        name, ref, weight, mask = 参考设置
        model, clip, vae = Loader().run(底模)
        if name == S1:
            model = style448(model, ref, weight, mask)
        elif name is not None:
            raise ValueError("IL 底模请连接 IL 图像参考。")
        return model, clip, vae, 底模


class AnimaModel(ILModel):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(参考设置="ATELIER_REFERENCE", 底模=list(BASES))

    def run(self, 参考设置, 底模):
        name, ref, weight, _ = 参考设置
        # Some third-party adapters patch blocks in place. Do not reuse a patched
        # diffusion model when switching references, changing family or turning off.
        model = nodes.UNETLoader().load_unet(BASES[底模], "default")[0]
        clip = nodes.CLIPLoader().load_clip("qwen_3_06b_base.safetensors", "stable_diffusion", "default")[0]
        vae = nodes.VAELoader().load_vae("qwen_image_vae.safetensors")[0]
        if name in SNAP_FILES:
            model = snapref(model, clip, vae, ref, name, weight)
        elif name == A3:
            encoder = Path(folder_paths.models_dir)/"siglip2"/"siglip2-base-patch16-512"
            if not all((encoder/p).is_file() for p in ("model.safetensors", "config.json")):
                raise FileNotFoundError(f"缺少 A3 的 SigLIP2 编码器 {encoder}")
            ip = extension("AnimaIPAdapterLoader")().load(SIGLIP, False)[0]
            model = extension("AnimaIPAdapterApply")().apply(model, ip, ref, weight)[0]
        elif name not in (None, A4):
            raise ValueError("Anima 底模请连接 Anima 图像参考。")
        return model, clip, vae, ANIMA


class AnimaGuide:
    CATEGORY, FUNCTION = CATEGORY, "run"
    RETURN_TYPES = ("MODEL",)
    RETURN_NAMES = ("引导模型",)

    @classmethod
    def INPUT_TYPES(cls):
        ratio = {"min": 0., "max": 1., "step": .01}
        return inp(模型="MODEL", 局部原图="IMAGE", 采样遮罩="MASK", 控制图="IMAGE",
                   强度=("FLOAT", {**ratio, "default": .85, "max": 2.}),
                   开始=("FLOAT", {**ratio, "default": 0.}), 结束=("FLOAT", {**ratio, "default": .88}))

    def run(self, 模型, 局部原图, 采样遮罩, 控制图, 强度, 开始, 结束):
        if not 强度 or 开始 >= 结束:
            return (模型,)
        package = extension("SkinLabControls").__module__
        kawai = importlib.import_module(".kawai.nodes", package)
        # Retain the editable contour as visible context only in the inpaint
        # condition. The latent mask and final paste remain strictly independent.
        edge = 控制图[..., 0].clamp(0, 1)
        hint = 局部原图 * (1 - .55 * edge[..., None])
        holes = ((采样遮罩 >= .35) & (edge < .5)).float()
        return kawai.AnimaLLLiteApply_sdscripts().apply(
            模型, "anima_kawai_inpaint_lllite.safetensors", hint, 强度, 开始, 结束, mask=holes)


class AnimaTransfer:
    CATEGORY, FUNCTION = CATEGORY, "run"
    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("局部结果",)

    @classmethod
    def INPUT_TYPES(cls):
        spec = inp(解码图="IMAGE", 参考设置="ATELIER_REFERENCE")
        spec["hidden"] = {"graph": "PROMPT", "uid": "UNIQUE_ID"}
        return spec

    def run(self, 解码图, 参考设置, graph=None, uid=None):
        name, ref, weight, _ = 参考设置
        if name != A4:
            return (解码图,)
        from .anima_transfer import transfer
        decode = graph[str(uid)]["inputs"]["解码图"][0]
        sampler = graph[str(graph[str(decode)]["inputs"]["samples"][0])]
        if sampler["class_type"] != "KSampler":
            raise ValueError("A4 需要 06 KSampler 直接连接到 VAE 解码。")
        result = transfer(解码图, ref, sampler["inputs"]["seed"], sampler["inputs"]["steps"])
        return (torch.lerp(解码图, result.to(解码图), min(weight, 1.)),)


NODES = [(AdapterBrush, "分步重绘 · 绿色保护"), (ILReference, "IL · 图像参考"),
         (ILSkinBrush, "IL 皮肤 · 红蓝分区与绿色取样"), (ILSkinReference, "IL 皮肤 · IP-Adapter 参考"),
         (ILCannyGuide, "IL 皮肤 · Canny 轮廓引导"),
         (AnimaReference, "Anima · 图像参考"), (ILModel, "IL · 底模与参考"),
         (AnimaModel, "Anima · 底模与参考"), (AnimaGuide, "Anima · 局部补全与轮廓"),
         (AnimaTransfer, "Anima · A4 迁移或直通")]
