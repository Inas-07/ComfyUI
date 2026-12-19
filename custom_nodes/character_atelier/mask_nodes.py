"""Standalone single-mask components backed by the same editor as AtelierBrush."""
import json

import numpy as np
from .retouch import Base, FREE, byte, decode, mask8, multi, tensor
from .skin import measure, palette
from .red_skin import RedFinish, RedGuide


class MaskLayer(Base):
    CATEGORY = "立绘 / 蒙版与肤色"
    RETURN_TYPES = ("MASK", "IMAGE")
    RETURN_NAMES = ("蒙版", "预览")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"原图": ("IMAGE",), "方案": ([FREE],), "笔迹": multi()},
                "optional": {"透明遮罩": ("MASK",)},
                "hidden": {"graph": "PROMPT", "uid": "UNIQUE_ID"}}

    def run(self, 原图, 方案, 笔迹="", 透明遮罩=None, graph=None, uid=None):
        rgb = byte(原图)
        size = rgb.shape[:2]
        record = json.loads(笔迹) if 笔迹 else {}
        if record:
            graph = graph or {}
            link = graph.get(str(uid), {}).get("inputs", {}).get("原图")
            image = graph.get(str(link[0]), {}).get("inputs", {}).get("image") if link else None
            if image and record["id"] != image:
                raise ValueError("底图已更换，需重新选区。")
            m = decode(record["m"], "RGB", size)[:, :, self.index].copy()
        else:
            m = np.zeros(size, np.uint8)
        if 透明遮罩 is not None:
            m[mask8(透明遮罩, size) > (5 if self.index == 2 else 254)] = 0
        t = m[..., None].astype(np.float32) * (.58 / 255)
        viz = np.rint(rgb * (1-t) + np.asarray(self.color) * t).astype(np.uint8)
        return tensor(m), tensor(viz), *self.extra(rgb, m, record)

    def extra(self, rgb, mask, record):
        return ()


class RedMask(MaskLayer):
    index, color = 0, (255, 55, 79)
    RETURN_TYPES = ("MASK", "IMAGE", "ATELIER_SKETCH")
    RETURN_NAMES = ("蒙版", "预览", "草图")

    def extra(self, rgb, mask, record):
        ink = decode(record["ink"], "RGBA", rgb.shape[:2]) if record.get("ink") else None
        return ((ink, "custom"),)


class OrangeMask(MaskLayer):
    index, color = 1, (255, 162, 15)


class GreenMask(MaskLayer):
    index, color = 2, (0, 200, 140)
    RETURN_TYPES = ("MASK", "IMAGE", "STRING")
    RETURN_NAMES = ("蒙版", "预览", "三色值")

    def extra(self, rgb, mask, record):
        mode = record.get("skinMatch", {})
        if mode.get("source") == "saved":
            palette(mode["tones"])
            return (mode["tones"],)
        if not (mask >= 128).any():
            return ("",)
        return (" ".join("#"+c.tobytes().hex().upper() for c in measure(rgb, mask)),)


MASK_NODES = [(RedMask, "独立蒙版 · 红色重绘"), (OrangeMask, "独立蒙版 · 橙色新皮肤"),
              (GreenMask, "独立蒙版 · 绿色取色保护"), (RedGuide, "红区肤色 · 采样引导"),
              (RedFinish, "红区肤色 · 生成后校色")]
