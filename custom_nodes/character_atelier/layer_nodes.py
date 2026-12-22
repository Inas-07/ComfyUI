"""Image layering with the Molotov mask editor and versioned RGBA output."""
import json

import numpy as np

from .matting import MODES, extract, proof
from .retouch import Base, FREE, NATIVE, Save, byte, decode, inp, mask8, multi, tensor


class LayerBrush(Base):
    CATEGORY = "立绘 / 图像分层"
    RETURN_TYPES = ("MASK", "MASK")
    RETURN_NAMES = ("提取范围", "加厚区域")

    @classmethod
    def INPUT_TYPES(cls):
        spec = inp(原图="IMAGE", 透明遮罩="MASK", 方案=[FREE, NATIVE], 笔迹=multi())
        spec["optional"] = {"右键蒙版": ("MASK",)}
        spec["hidden"] = {"graph": "PROMPT", "uid": "UNIQUE_ID"}
        return spec

    def run(self, 原图, 透明遮罩, 方案, 笔迹="", 右键蒙版=None, graph=None, uid=None):
        shape = tuple(原图.shape[1:3])
        if 方案 == NATIVE:
            if 右键蒙版 is None:
                raise ValueError("请将单独加载的同尺寸右键蒙版连接到 B02，或使用自己画选区。")
            selected = mask8(右键蒙版, shape)
            solid = np.zeros_like(selected)
        else:
            if not 笔迹:
                raise ValueError("请打开 B02，画出红色提取范围并点「应用到节点」。")
            record = json.loads(笔迹)
            link = (graph or {}).get(str(uid), {}).get("inputs", {}).get("原图")
            image = graph.get(str(link[0]), {}).get("inputs", {}).get("image") if link else None
            if image and record.get("id") != image:
                raise ValueError("已换图，请重新打开 B02 确认选区。")
            red, orange, green = decode(record.get("m"), "RGB", shape).transpose(2, 0, 1)
            selected = np.where(green > 0, 0, red)
            solid = orange.copy()
        selected[mask8(透明遮罩, shape) == 255] = 0
        solid[selected == 0] = 0
        if not selected.any():
            raise ValueError("红色没有选中可见像素。绿色会排除重叠部分，橙色只能在红区内加厚。")
        return tensor(selected), tensor(solid)


class ExtractLayer(Base):
    CATEGORY = LayerBrush.CATEGORY
    RETURN_TYPES = ("IMAGE", "MASK", "IMAGE")
    RETURN_NAMES = ("独立图层 RGBA", "不透明度", "局部对照")
    DESCRIPTION = "单图估算为近似值。参考底图须同尺寸、完全对齐。输出蒙版白色表示不透明。"

    @classmethod
    def INPUT_TYPES(cls):
        def amount(default, tooltip):
            return ("FLOAT", {"default": default, "min": 0., "max": 1., "step": .01, "tooltip": tooltip})
        spec = inp(原图="IMAGE", 透明遮罩="MASK", 提取范围="MASK", 加厚区域="MASK",
                   提取方式=MODES,
                   布料本色=("STRING", {"default": "#FAF6F2", "tooltip": "布料不透明时的颜色，使用 #RRGGBB。"}),
                   基础不透明度=amount(.32, "薄纱平坦处的估值。参考底图模式仅在颜色难以区分时作为先验。"),
                   细节增强=amount(.9, "单图估算中增加褶皱、刺绣和边线的不透明度。"),
                   去底色=amount(.9, "单图估算中去掉透入的背景色。设为 0 保留原像素颜色。"),
                   内羽化=("FLOAT", {"default": 0., "min": 0., "max": 12., "step": .25,
                                  "tooltip": "按原图像素向选区内部柔化，已有抗锯齿时可设为 0。"}))
        spec["optional"] = {"参考底图": ("IMAGE", {"tooltip": "反解时连接不含目标图层的同尺寸不透明 RGB 底图。"}),
                            "指定不透明度": ("MASK", {"tooltip": "可选。反解时替代自动估算，白色表示完全不透明。"})}
        return spec

    def run(self, 原图, 透明遮罩, 提取范围, 加厚区域, 提取方式, 布料本色, 基础不透明度, 细节增强, 去底色,
            内羽化, 参考底图=None, 指定不透明度=None):
        rgb = byte(原图)[..., :3]
        alpha = 255 - mask8(透明遮罩, rgb.shape)
        plate = None if 参考底图 is None else byte(参考底图)[..., :3]
        matte = None
        if 指定不透明度 is not None:
            if tuple(指定不透明度.shape[1:]) != rgb.shape[:2]:
                raise ValueError("指定不透明度与原图尺寸不一致。")
            matte = byte(指定不透明度)
        layer, box = extract(rgb, alpha, mask8(提取范围, rgb.shape), mask8(加厚区域, rgb.shape),
                             提取方式, 布料本色, 基础不透明度, 细节增强, 去底色, 内羽化, plate, matte)
        rgba = tensor(layer)
        return rgba, rgba[..., 3], tensor(proof(rgb, alpha, layer, box))


class LayerSave(Save):
    CATEGORY = LayerBrush.CATEGORY
    DESCRIPTION = "保存原尺寸的独立 RGBA PNG。可从本批成品发起续修，或恢复原图、选区和参数。"

    @classmethod
    def INPUT_TYPES(cls):
        spec = super().INPUT_TYPES()
        spec["required"]["filename_prefix"][1]["default"] = "Character_Atelier/Layers/fabric"
        return spec


NODES = [(LayerBrush, "B02 · 提取选区"), (ExtractLayer, "半透明图层提取"), (LayerSave, "图层保存与续修")]
