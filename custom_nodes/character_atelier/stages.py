"""Separate skin and clothing passes. Store manual lines in original image coordinates."""
import json

import cv2
import numpy as np
import torch
from nodes import PreviewImage

from .retouch import Composite, ModelLoader, PartitionCrop, blend, inp, multi
from .skin import byte, mask8, tensor
from .transitions import partition_edges, projection

BLUE = "仅红蓝交叠"
RED = "整个有效红区"
CANNY = "Canny SDXL"
EXPANDED = "按选区外扩"
FULL_CROP = "整个局部框"
MAX_EXPANSION = 512
FEATHER, DIRECT, LEGACY = "选区羽化", "直接回贴", "旧版混合"
INWARD, OUTWARD, BOTH = "向内", "向外", "双向"


class StageModel(ModelLoader):
    # Connect to AtelierPrompt without a legacy settings node.
    RETURN_TYPES = ("MODEL", "CLIP", "VAE", "STRING")


def canny_guide(rgb, noise, skin, cloth):
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    natural = cv2.Canny(gray, 60, 140).astype(np.float32) / 255
    return partition_edges(natural, noise, skin, cloth, gray)


# Each generator receives local pixels and the same projected region masks.
# Its output is one [0,1] channel. Manual edits are stored per generator.
EDGE_GENERATORS = {CANNY: canny_guide}


def apply_strokes(edges, rect, strokes):
    if not strokes:
        return edges
    if not isinstance(strokes, list) or len(strokes) > 4096:
        raise ValueError("手绘线条过多或格式无效。")
    x, y, w, h = rect[:4]
    sy, sx = edges.shape[0]/h, edges.shape[1]/w
    result = np.rint(edges*255).astype(np.uint8)
    for stroke in strokes:
        points = np.asarray(stroke["points"], dtype=np.float64)
        width = float(stroke["width"])
        if (points.ndim != 2 or points.shape[1] != 2 or not 0 < len(points) <= 50000
                or not np.isfinite(points).all() or np.abs(points).max()>100000
                or not .25 <= width <= 128):
            raise ValueError("边缘笔迹无效，请重置后重画。")
        pts = np.rint(((points-[x,y])*[sx,sy]-.5)*16).astype(np.int32)
        color = 0 if stroke["erase"] else 255
        thickness = min(256, max(1, round(width*(sx+sy)/2)))
        if len(pts) == 1:
            pts = np.repeat(pts, 2, axis=0)
        cv2.polylines(result, [pts], False, color, thickness, cv2.LINE_AA, shift=4)
    return result.astype(np.float32)/255


class SkinStage:
    CATEGORY = "立绘 / 分步重绘"
    FUNCTION = "run"
    RETURN_TYPES = ("IMAGE","MASK","ATELIER_RECT","MASK","MASK","IMAGE","IMAGE")
    RETURN_NAMES = ("局部原图","采样遮罩","回贴位置","回贴范围","有效范围","控制图","分区预览")
    clothing = False

    @classmethod
    def INPUT_TYPES(cls):
        settings = inp(原图="IMAGE", 透明遮罩="MASK", 修改范围="MASK", 新皮肤="MASK", 衔接区="MASK")
        required = settings["required"]
        if cls.clothing:
            required["衣物范围"] = ([BLUE, RED], {"tooltip":"重画整件衣物时选整个有效红区。蓝色仍提供轮廓。"})
        required.update(边缘算法=(list(EDGE_GENERATORS),),
                        周边留白=("INT", {"default":28 if cls.clothing else 144,"min":0,"max":512,
                                       "tooltip":"裁切时在选区周围保留的原图像素。0 自动裁切。局部框也是 19 回贴的最大范围。"}),
                        羽化=("FLOAT", {"default":.5,"min":0.,"max":12.,"step":.5,
                                      "tooltip":"仅用于 19 的旧版混合。新羽化的方向和宽度在 19 设置。"}))
        if not cls.clothing:
            required.update(皮肤内羽化=("INT",{"default":10,"min":0,"max":24,
                                          "tooltip":"仅用于 19 的旧版混合。平滑交界向内过渡，遇到线条自动缩窄。0 关闭。"}),
                            采样扩边=("INT",{"default":8,"min":0,"max":32,
                                        "tooltip":"扩大模型生成范围，单位为局部图像素。回贴外扩请在 19 单独设置。"}))
        required["手绘边缘"] = multi()
        settings["hidden"] = {"graph":"PROMPT","uid":"UNIQUE_ID"}
        return settings

    def run(self, 原图, 透明遮罩, 修改范围, 新皮肤, 衔接区, 边缘算法, 周边留白, 羽化,
            手绘边缘="", 衣物范围=BLUE, 皮肤内羽化=0, 采样扩边=0, graph=None, uid=None):
        rgb = byte(原图)
        valid, skin, cloth = [mask8(m, rgb.shape) for m in (修改范围, 新皮肤, 衔接区)]
        whole = self.clothing and 衣物范围 == RED
        if self.clothing:
            target = valid if whole else cloth
            error = "蓝区为空。请在红区内画蓝色，或将衣物范围改为「整个有效红区」。"
        else:
            target = skin
            error = "没有可补画的皮肤。请在有效红区内保留一块未被蓝色覆盖的区域。"
        target = np.minimum(target, valid)
        if not (target >= 128).any():
            raise ValueError(error)
        patch, noise, rect, gate = PartitionCrop().run(
            原图, 透明遮罩, 修改范围, 周边留白, 羽化, 新皮肤, 皮肤内羽化)
        size = tuple(patch.shape[1:3])
        local_skin, local_blue = (projection(m.astype(np.float32)/255, rect, size) for m in (skin,cloth))
        base = EDGE_GENERATORS[边缘算法](byte(patch), byte(noise).astype(np.float32)/255, local_skin, local_blue)
        if 手绘边缘:
            data = json.loads(手绘边缘)
            link = (graph or {}).get(str(uid),{}).get("inputs",{}).get("原图")
            name = graph.get(str(link[0]),{}).get("inputs",{}).get("image") if link else None
            if (name and name != data.get("id")) or data.get("size") != list(rgb.shape[:2][::-1]):
                raise ValueError("边缘笔迹与底图不符，请在边缘编辑器中重新应用或清空。")
            base = apply_strokes(base, rect, data["maps"].get(边缘算法, []))
        if self.clothing:
            sample = projection(target.astype(np.float32)/255, rect, size)
        elif 采样扩边:
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*采样扩边+1,)*2)
            sample = cv2.dilate(local_skin, kernel)
        else:
            sample = local_skin
        preview = rgb.copy()
        zones = [(valid,[96,141,255])] if whole else [(skin,[255,65,87]),(cloth,[96,141,255])]
        for m,color in zones:
            sel = m >= 128
            preview[sel] = .38*rgb[sel]+.62*np.array(color)
        hint = torch.from_numpy(np.repeat(base[...,None],3,axis=2))[None]
        result = (patch,torch.from_numpy(sample)[None],rect,gate,tensor(target),hint,tensor(preview))
        return result


class ClothStage(SkinStage):
    clothing = True


def direct_selection(selected, scope, radius):
    if scope == FULL_CROP:
        return np.ones(selected.shape, dtype=bool)
    if scope != EXPANDED:
        raise ValueError("请选择有效的直贴范围。")
    if type(radius) is not int or not 0 <= radius <= MAX_EXPANSION:
        raise ValueError(f"外扩像素须为 0 到 {MAX_EXPANSION} 的整数。")
    if not radius:
        return selected
    distance = cv2.distanceTransform((~selected).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    return distance <= radius


def feather_selection(selected, direction, width):
    """One smooth transition across the final stage contour, in original pixels."""
    if direction not in (INWARD, OUTWARD, BOTH):
        raise ValueError("请选择向内、向外或双向羽化。")
    if type(width) is not int or not 1 <= width <= MAX_EXPANSION:
        raise ValueError(f"羽化宽度须为 1 到 {MAX_EXPANSION} 的整数。")
    if not selected.any() or selected.all():
        return selected.astype(np.float32) * 255

    # Pixel centres adjacent to the boundary are half a pixel from it. Smooth
    # the distance field to reduce stair steps along diagonals before fading.
    def distance(region):
        return cv2.distanceTransform(region.astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)

    signed = np.where(selected, distance(selected) - .5, .5 - distance(~selected))
    smooth = cv2.GaussianBlur(signed, (0, 0), .65, borderType=cv2.BORDER_REPLICATE)
    inner = 0 if direction == OUTWARD else width
    outer = 0 if direction == INWARD else width
    t = np.clip((smooth + outer) / (inner + outer), 0, 1)
    t[signed <= -outer] = 0
    t[signed >= inner] = 1
    return 255 * t * t * (3 - 2*t)


class StageComposite(Composite):
    """Composite the decoded crop without changing the upstream sampler."""
    CATEGORY = SkinStage.CATEGORY
    DESCRIPTION = "按最终选区羽化或直贴。所有模式都在局部框内合成，保留原图透明度及受保护绿色。"

    @classmethod
    def INPUT_TYPES(cls):
        spec = super().INPUT_TYPES()
        spec["required"]["受保护绿色"] = ("MASK",)
        # Older API graphs omit the mode and pass only the three legacy controls.
        spec["optional"] = dict(
            回贴模式=([FEATHER, DIRECT, LEGACY], {
                "tooltip": "选区羽化按本阶段实际边界平滑过渡。直接回贴保留生成像素。旧版混合可复现原占比设置。"}),
            直贴范围=([EXPANDED, FULL_CROP], {
                "tooltip": "按选区外扩只增加指定宽度。整个局部框覆盖周边留白，忽略外扩像素。"}),
            外扩像素=("INT", {"default": 5, "min": 0, "max": MAX_EXPANSION, "step": 1,
                              "tooltip": "仅用于按选区外扩。0 只贴当前选区。正值按原图像素向外增加，可能覆盖相邻分区。"}),
            羽化方向=([INWARD, OUTWARD, BOTH], {
                "tooltip": "向内只在选区内过渡。向外完整保留区内生成结果，在区外过渡。双向在边界两侧过渡。"}),
            羽化宽度=("INT", {"default": 5, "min": 1, "max": MAX_EXPANSION, "step": 1,
                              "tooltip": "从最终选区边缘算起的原图像素数。双向时内外各用此宽度。宽度过大可能淡化细小选区。"}),
            羽化占比=("FLOAT", {"default": 1., "min": 0., "max": 1., "step": .05, "display": "slider",
                              "tooltip": "仅用于旧版混合。0 直贴，1 使用 03 旧羽化结果，中间值按比例混合。"}))
        return spec

    def run(self, 原图, 透明遮罩, 校色后, 回贴范围, 修改范围, 回贴位置, 受保护绿色,
            羽化占比=1., 直贴范围=EXPANDED, 外扩像素=5, 回贴模式=LEGACY, 羽化方向=INWARD, 羽化宽度=5,
            *, 绿色参考=None, 保护绿色=False):
        if 回贴模式 not in (FEATHER, DIRECT, LEGACY):
            raise ValueError("请选择有效的回贴模式。")
        rgb = byte(原图)
        alpha = 255 - mask8(透明遮罩, rgb.shape)
        x, y, w, h = 回贴位置[:4]
        if (校色后.shape != 原图.shape or min(x, y) < 0 or min(w, h) < 1
                or x+w > rgb.shape[1] or y+h > rgb.shape[0]):
            raise ValueError("局部还原图或回贴位置与原图不匹配。")
        box = np.s_[y:y+h, x:x+w]
        target = mask8(修改范围, rgb.shape)[box]
        protected = (mask8(受保护绿色, rgb.shape)[box] > 0) | (alpha[box] == 0)
        if 回贴模式 == FEATHER:
            # B03's legacy gate follows the union of red and blue. Using it
            # here would cut off the transition across their shared boundary.
            weight = feather_selection((target > 0) & ~protected, 羽化方向, 羽化宽度)
        elif 回贴模式 == DIRECT:
            weight = direct_selection(target > 0, 直贴范围, 外扩像素) * 255.
        else:
            if not 0 <= 羽化占比 <= 1:
                raise ValueError("请检查羽化占比。")
            weight = np.minimum(mask8(回贴范围, rgb.shape)[box], target)
            if 羽化占比 < 1:
                direct = direct_selection(target > 0, 直贴范围, 外扩像素)
                weight = weight.astype(float) * 羽化占比 + direct * (255. * (1 - 羽化占比))
        # The optional IL skin lock is applied *after* calculating the unaltered
        # feather. It cannot move the edge or change a neighbouring non-green pixel.
        if 保护绿色:
            protected |= mask8(绿色参考, rgb.shape)[box] > 0
        weight[protected] = 0
        blend(rgb[box], byte(校色后[:, y:y+h, x:x+w]), weight)
        return tensor(np.dstack((rgb, alpha))), tensor(rgb)


class ILSkinComposite(StageComposite):
    @classmethod
    def INPUT_TYPES(cls):
        spec = super().INPUT_TYPES()
        spec["required"]["绿色参考"] = ("MASK",)
        spec["optional"]["保护绿色"] = ("BOOLEAN", {"default": False,
            "tooltip": "只在回贴时保留绿色原像素。不改变 IP-Adapter 取样、轮廓或生成。红区外绿色始终保留。"})
        return spec


class EdgePreview(PreviewImage):
    """Keep crop metadata on the output even when Comfy skips cached inputs."""
    FUNCTION = "preview"

    @classmethod
    def INPUT_TYPES(cls):
        return inp(images="IMAGE", rect="ATELIER_RECT")

    def preview(self, images, rect):
        data = self.save_images(images)
        data["ui"]["atelier_rect"] = list(rect[:4])
        return data


NODES = [(StageModel,"分步重绘 · 选择底模"), (SkinStage,"skinGen · 皮肤选区与轮廓"),
         (StageComposite,"分步回贴 · 选区羽化与直贴"),
         (ILSkinComposite,"IL 皮肤 · 回贴与绿色保护"),
         (ClothStage,"clothGen · 衣料选区与轮廓"), (EdgePreview,"边缘图与预览坐标")]
