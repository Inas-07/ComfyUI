"""Reusable region geometry and masked appearance guidance for ordinary ComfyUI graphs."""
import cv2
import numpy as np
import torch

OUTER, INNER, BOTH, DIRECT = "主体外侧", "主体内侧", "边界两侧", "直接使用允许范围"
PLAIN, SHADOW, HEM, PIPING = "仅局部提示词", "接触阴影", "折边", "滚边"


def masks(*items):
    arrays = []
    for item in items:
        if item is None:
            arrays.append(None)
            continue
        value = item.detach().cpu().float().numpy()
        if value.ndim == 2:
            value = value[None]
        if value.ndim != 3 or value.shape[0] == 0:
            raise ValueError("蒙版应为 [批次, 高, 宽]。")
        arrays.append(np.clip(value, 0, 1))
    shape = arrays[0].shape[1:]
    count = max(len(v) for v in arrays if v is not None)
    for value in arrays:
        if value is not None and (value.shape[1:] != shape or len(value) not in (1, count)):
            raise ValueError("各蒙版必须同尺寸。单张蒙版可复用到整个批次。")
    return [np.broadcast_to(v, (count, *shape)) if v is not None else None for v in arrays]


def distance(binary):
    return cv2.distanceTransform(binary.astype(np.uint8), cv2.DIST_L2, 5)


def band(subject, allowed, side, width, fade, protected=None, limit=None):
    gate = allowed.copy()
    if protected is not None:
        gate[protected > 0] = 0
    if limit is not None:
        gate *= limit
    if side == DIRECT:
        return gate
    inside = subject >= .5
    if not inside.any() or inside.all() or not gate.any():
        return np.zeros_like(gate)
    if side == OUTER:
        gate[subject > 0] = 0
        depth = distance(~inside)
    elif side == INNER:
        gate *= subject
        depth = distance(inside)
    elif side == BOTH:
        depth = distance(inside) + distance(~inside)
    else:
        raise ValueError("无法识别衔接位置。")
    # Feather inward, never expanding into disallowed or protected pixels.
    if not fade:
        return gate * (depth <= width)
    v = np.clip((width+.5-depth)/min(width, fade), 0, 1)
    return gate * v*v*(3-2*v)


def brush_seam(red, orange, options, manual=None):
    """Return B02's outer band, or a hand-painted refinement of it.

    Both inputs already exclude the locked reference and transparent background.
    A refinement can extend beyond the automatic distance but never grants edits.
    """
    permitted = red.astype(np.float32)/255
    if manual is not None:
        if manual.shape != orange.shape:
            raise ValueError("衔接区与原图尺寸不一致，请在 B02 重新计算。")
        permitted[orange > 0] = 0
        return np.minimum(permitted, manual.astype(np.float32)/255)
    if not red.any() or not orange.any():
        return np.zeros_like(permitted)
    width = int(options.get("width", 18))
    fade = float(options.get("fade", 2.))
    if not (1 <= width <= 512 and 0 <= fade <= 64):
        raise ValueError("衔接宽度应为 1–512，羽化应为 0–64。")
    return band(orange.astype(np.float32)/255, permitted, OUTER, width, fade)


class BoundaryBand:
    CATEGORY = "立绘 / 区域衔接"
    FUNCTION = "run"
    RETURN_TYPES = ("MASK",)
    RETURN_NAMES = ("衔接区",)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{
            "主体":("MASK",), "允许范围":("MASK",),
            "位置":([OUTER, INNER, BOTH, DIRECT],),
            "宽度":("INT",{"default":16,"min":1,"max":512}),
            "羽化":("FLOAT",{"default":2.,"min":0.,"max":64.,"step":.5})},
            "optional":{"保护区":("MASK",),"限定区":("MASK",)}}

    def run(self, 主体, 允许范围, 位置, 宽度, 羽化, 保护区=None, 限定区=None):
        subjects, allowed, protected, limit = masks(主体, 允许范围, 保护区, 限定区)
        result = [band(s, allowed[i], 位置, 宽度, 羽化,
                       None if protected is None else protected[i],
                       None if limit is None else limit[i]) for i,s in enumerate(subjects)]
        return (torch.from_numpy(np.stack(result)),)


def projection(array, rect, target):
    if rect is not None:
        x,y,w,h = rect[:4]
        if x<0 or y<0 or w<1 or h<1 or x+w>array.shape[1] or y+h>array.shape[0]:
            raise ValueError("回贴位置超出衔接蒙版，请接入与原图同尺寸的蒙版。")
        array = array[y:y+h, x:x+w]
    elif array.shape != target:
        raise ValueError("蒙版与引导图尺寸不一致。局部重绘请接入回贴位置。")
    if array.shape == target:
        return array
    return cv2.resize(array, target[::-1], interpolation=cv2.INTER_LINEAR)


def profile(shape, style, size):
    # Signed distance yields continuous contours even on curved boundaries.
    # The guide modulates the existing material instead of painting a fixed color.
    inside = shape >= .5
    if not inside.any() or inside.all():
        return np.zeros_like(shape)
    signed = distance(~inside) - distance(inside)
    signed -= np.sign(signed)*.5
    u = np.abs(cv2.GaussianBlur(signed, (0,0), max(.75, size*.22)))/size
    def stripe(center, spread):
        return np.exp(-.5*((u-center)/spread)**2)
    shadow = -.32 * stripe(0, .24)
    if style == SHADOW:
        return -.24 * np.exp(-u)
    if style == HEM:
        return shadow + .09*stripe(.49,.21) - .18*stripe(1,.14) + .055*stripe(1.25,.24)
    if style == PIPING:
        return shadow + .14*stripe(.34,.16) - .22*stripe(.85,.21)
    return np.zeros_like(shape)


class RegionGuide:
    CATEGORY = BoundaryBand.CATEGORY
    FUNCTION = "run"
    RETURN_TYPES = ("IMAGE","CONDITIONING","MASK","CONDITIONING")
    RETURN_NAMES = ("引导图","正向","对齐选区","负向")

    @classmethod
    def INPUT_TYPES(cls):
        from .retouch import LocalPrompt
        prompt = LocalPrompt.INPUT_TYPES()["required"]
        return {"required":{
            "图像":("IMAGE",), "区域":("MASK",), "正向":("CONDITIONING",), "clip":("CLIP",),
            "局部描述":("STRING",{"default":"","multiline":True,"dynamicPrompts":False}),
            "描述强度":("FLOAT",{"default":1.,"min":0.,"max":5.,"step":.05}),
            "边缘形态":([PLAIN, SHADOW, HEM, PIPING],),
            "细节宽度":("FLOAT",{"default":5.,"min":1.,"max":48.,"step":.5}),
            "形态强度":("FLOAT",{"default":.65,"min":0.,"max":1.,"step":.05})},
            "optional":{"参考轮廓":("MASK",), "回贴位置":("ATELIER_RECT",),
                        "启用衔接":("BOOLEAN",{"default":True}),
                        "负向":("CONDITIONING",),
                        "任务":("STRING",{"forceInput":True}),
                        "模型名":("STRING",{"forceInput":True}),
                        **{k:prompt[k] for k in ("内容","分级","额外排除","使用方式")}}}

    @staticmethod
    def prompts(*args):
        from .retouch import LocalPrompt
        return LocalPrompt().run(*args)

    def run(self, 图像, 区域, 正向, clip, 局部描述, 描述强度, 边缘形态, 细节宽度, 形态强度,
            参考轮廓=None, 回贴位置=None, 启用衔接=True, 负向=None, 任务="custom", 模型名="",
            内容="自定义", 分级="不指定", 额外排除="", 使用方式="自动识别中英文"):
        target = tuple(图像.shape[1:3])
        if not 启用衔接:
            return 图像, 正向, torch.zeros(图像.shape[:3], dtype=torch.float32), 负向
        regions, outlines = masks(区域, 参考轮廓)
        if len(regions) not in (1,len(图像)):
            raise ValueError("区域蒙版数量与图像批次不匹配。")
        projected = np.stack([projection(m, 回贴位置, target) for m in regions])
        aligned = torch.from_numpy(projected)
        if not projected.any():
            return 图像, 正向, aligned, 负向
        output = 图像
        if 边缘形态 != PLAIN and 形态强度:
            if outlines is None:
                outlines = regions
            delta = np.stack([projection(profile(m, 边缘形态, 细节宽度), 回贴位置, target) for m in outlines])
            gain = torch.from_numpy(delta*projected*形态强度).to(图像)[...,None]
            output = 图像.clone()
            output[...,:3] = (图像[...,:3]*(1+gain)).clamp(0,1)
        if 描述强度 and (局部描述.strip() or 额外排除.strip() or 内容!="自定义"):
            import nodes
            pos, neg = self.prompts(任务, 模型名, 内容, 分级, 局部描述, 额外排除, 使用方式)

            def masked(condition, text):
                if not text or condition is None:
                    return condition
                encoded = nodes.CLIPTextEncode().encode(clip, text)[0]
                local = nodes.ConditioningSetMask().append(encoded, aligned, "default", 描述强度)[0]
                return condition + local
            正向 = masked(正向, pos)
            负向 = masked(负向, neg)
        return output, 正向, aligned, 负向


def reference_attention(region, repeats):
    """Give the skin sampler more context from visible, unedited reference tokens."""
    indices = {}

    def attend(q, k, v, options):
        if q.ndim != 3 or k.shape != q.shape or v.shape != q.shape:
            return q, k, v
        tokens = q.shape[1]
        key = (tokens, q.device)
        if key not in indices:
            # Only patch spatial self-attention with a known crop aspect ratio.
            height = round(np.sqrt(tokens * region.shape[0] / region.shape[1]))
            if height < 1 or tokens % height:
                return q, k, v
            grid = cv2.resize(region, (tokens//height, height), interpolation=cv2.INTER_AREA)
            ids = np.flatnonzero(grid >= .85)
            # Limit additional keys even if the user paints most of the crop.
            ids = np.tile(ids, repeats)
            if len(ids) > tokens//2:
                ids = ids[np.linspace(0, len(ids)-1, tokens//2, dtype=int)]
            indices[key] = torch.as_tensor(ids, device=q.device, dtype=torch.long)
        ids = indices[key]
        if not ids.numel():
            return q, k, v
        def enrich(x):
            return torch.cat((x, x.index_select(1, ids)), dim=1)
        return q, enrich(k), enrich(v)
    return attend


class SkinReference:
    CATEGORY = BoundaryBand.CATEGORY
    FUNCTION = "run"
    RETURN_TYPES = ("MODEL","MASK")
    RETURN_NAMES = ("皮肤模型","皮肤采样区")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{"模型":("MODEL",), "绿色参考":("MASK",), "局部皮肤":("MASK",),
                            "回贴位置":("ATELIER_RECT",),
                            "参考次数":("INT",{"default":5,"min":0,"max":12,
                                            "tooltip":"在第一遍模型自注意力中重复参考绿区特征。0 关闭。只参考裁切框内的绿色。"})}}

    def run(self, 模型, 绿色参考, 局部皮肤, 回贴位置, 参考次数):
        from .skin import byte
        ref = projection(byte(绿色参考).astype(np.float32)/255, 回贴位置, tuple(局部皮肤.shape[1:]))
        if not ref.any():
            return 模型, 局部皮肤
        allowed = 局部皮肤 * torch.from_numpy(ref == 0).to(局部皮肤)
        if not 参考次数:
            return 模型, allowed
        model = 模型.clone()
        model.set_model_attn1_patch(reference_attention(ref, 参考次数))
        return model, allowed


NODES = [(BoundaryBand, "边界选区 · 内外侧与保护"), (RegionGuide, "局部引导 · 材质与边缘"),
         (SkinReference, "红蓝分区 · 绿区特征参考")]
