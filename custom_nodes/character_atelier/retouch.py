"""Single-image ComfyUI nodes for local character retouching."""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image
import torch
import folder_paths
import nodes
import comfy.model_management as mm
from comfy.samplers import KSampler
from .skin import byte, tensor, mask8, measure, palette, guide, correct
from .transitions import brush_seam

ROOT = Path(__file__).parent
ART = ROOT / "web" / "presets"
EXAMPLES = {"胸针 · 蓝宝石": "badge", "左袖 · 布料破损": "arm", "右腿 · 去薄袜": "leg",
            "红绳 · 绕双臂": "wrap", "领带 · 缎面": "tie", "领带 · 柔光": "soft"}
FREE, NATIVE = "自己画选区", "使用右键蒙版"
SPLIT = "红蓝分区"
AUTO = "跟随示例"
PRESET = "自动（任务预设）"
KINDS = [PRESET, "补画皮肤", "去薄袜", "衣物破损"]
TASKS = json.loads((ROOT/"tasks.json").read_text(encoding="utf8"))
TASKS["soft"] = [*TASKS["tie"][:2], 100, .48]
DEFAULT_NEG = "low quality, blurry, watermark, text, photorealistic"
EXTRA = {"自定义": "", "垂直黑领带": TASKS["tie"][0], "黑色蝴蝶结": "black silk bow at the collar, two loops, natural folds",
         "白衬衫": "white button-up shirt, subtle cool gray folds, delicate outlines",
         "金属纽扣": "one silver button sewn onto white fabric, tiny highlight and contact shadow",
         "黑色蕾丝": "fine black floral lace trim, scalloped hem, delicate embroidery",
         "新皮肤": "natural skin, soft gradient shadows, original lighting and complexion",
         "红绳": "red twisted silk rope, braided cord, natural tension, overlapping turns, contact shadows",
         "破损白袖": TASKS["arm"][0], "去掉薄袜": "one bare leg, natural skin tone, subtle shading, clean contours",
         "蓝宝石胸针": TASKS["badge"][0]}
ANIMA = "Anima Base 1.0"
ILV5 = "PornMaster-Anime IL-V5"
MODELS = {
    "WAI Illustrious v17": ("waiIllustriousSDXL_v170.safetensors", "masterpiece, best quality, amazing quality, "),
    ANIMA: ("anima-base-v1.0.safetensors", "masterpiece, best quality, score_7, "),
    "NoobAI XL 1.1": ("NoobAI-XL-v1.1.safetensors", "masterpiece, best quality, newest, absurdres, highres, "),
    "Pony V6 XL": ("ponyDiffusionV6XL_v6StartWithThisOne.safetensors", "score_9, score_8_up, score_7_up, score_6_up, score_5_up, score_4_up, source_anime, "),
    "FabricatedXL 7": ("fabricatedXL_v70.safetensors", ""),
    ILV5: ("PornMaster-Anime-IL-V5-VAE.safetensors", "masterpiece, best quality, "),
}
QWEN = "Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q8_0.gguf"
TORII = "ToriiGate-0.5-Q8_0.gguf"


def multi(s=""):
    return ("STRING", {"default": s, "multiline": True, "dynamicPrompts": False})


def inp(**values):
    return {"required": {k: (v,) if isinstance(v, (str, list)) else v for k, v in values.items()}}


def picture(path, mode, shape=None):
    with Image.open(path) as im:
        if shape and (im.height, im.width) != shape:
            raise ValueError("笔迹与原图尺寸不同，请重新打开蒙版编辑器。")
        if im.width*im.height > 25000000:
            raise ValueError("请使用 2500 万像素以内的立绘。")
        return np.array(im.convert(mode))


def art(name, mode="RGB"):
    return picture(Path(folder_paths.get_input_directory())/("Atelier_"+name+".png"), mode)


def decode(data, mode, shape):
    if not data or len(data) > 16000000:
        raise ValueError("笔迹数据无效或过大。")
    return picture(io.BytesIO(base64.b64decode(data, validate=True)), mode, shape)


class Base:
    CATEGORY = "立绘 / 局部重绘"
    FUNCTION = "run"


class Brush(Base):
    @classmethod
    def INPUT_TYPES(cls):
        t = inp(原图="IMAGE", 透明遮罩="MASK", 方案=[*EXAMPLES, FREE, NATIVE, SPLIT], 笔迹=multi())
        t["optional"] = {"右键蒙版": ("MASK",)}
        t["hidden"] = {"graph": "PROMPT", "uid": "UNIQUE_ID"}
        return t

    # Append new ports so archived graphs retain their original slot numbers.
    RETURN_TYPES = ("MASK", "MASK", "MASK", "ATELIER_SKETCH", "STRING", "IMAGE", "MASK", "MASK")
    RETURN_NAMES = ("修改范围", "新皮肤", "取色保护", "草图", "任务", "选区预览", "衔接区", "红色选区")

    def run(self, 原图, 透明遮罩, 方案, 笔迹="", 右键蒙版=None, graph=None, uid=None):
        rgb = byte(原图)
        h, w = size = rgb.shape[:2]
        alpha = 255-mask8(透明遮罩, size)
        key = EXAMPLES.get(方案, "custom")
        ink = None
        seam_options = {}
        if key != "custom":
            if hashlib.sha256(rgb.tobytes()).hexdigest() != "dea6c3ccb1754e909209d0dc0af0ad68bc265c012eb4cfd7adfad35fa337ff5f":
                raise ValueError("示例选区仅匹配随附立绘。换图后点「分层编辑」保存，或选「使用右键蒙版」。")
            file = "tie" if key == "soft" else key
            m = picture(ART/(file+".png"), "RGB", size)
            ink = picture(ART/(file+"-ink.png"), "RGBA", size)
        elif 方案 == NATIVE:
            if 右键蒙版 is None:
                raise ValueError("请连接备用加载图像节点的 MASK。")
            m = np.zeros_like(rgb)
            m[..., 0] = mask8(右键蒙版, size)
        else:
            if not 笔迹:
                raise ValueError("请在选区节点打开编辑器，涂出需要修改的地方并应用。")
            payload = json.loads(笔迹)
            link = (graph or {}).get(str(uid), {}).get("inputs", {}).get("原图")
            source = graph.get(str(link[0]), {}).get("inputs", {}).get("image") if link else None
            if source and source != payload["id"]:
                raise ValueError("底图已更换，请重新画选区。")
            m = decode(payload["m"], "RGB", size)
            seam_options = payload.get("seam", {})
            if 方案 != SPLIT and payload["ink"]:
                ink = decode(payload["ink"], "RGBA", size)
            if 方案 != SPLIT and payload.get("base") in TASKS:
                key = "draw_"+payload["base"]
        red, skin, ref = cv2.split(m)
        split = 方案 == SPLIT
        if split:
            # A previous orange drawing must never grant permission in this mode.
            skin.fill(0)
        ref[alpha < (1 if split else 250)] = 0
        locked = (ref > 0) | (alpha == 0)
        red[locked] = 0
        skin[locked] = 0
        manual = None
        if seam_options.get("mask"):
            manual = decode(seam_options["mask"], "RGBA", size)[...,3]
        if split:
            # Assign each pixel to exactly one material, retaining the painted
            # opacity at the outer edge. No auto band when blue is empty.
            fabric = manual >= 128 if manual is not None else np.zeros(size, bool)
            skin = np.where(fabric, 0, red).astype(np.uint8)
            seam = (red-skin).astype(np.float32)/255
        else:
            seam = brush_seam(red, skin, seam_options, manual)
        edit = np.maximum(red, skin)
        if ink is not None:
            # A drawing in red must not replace the orange base or green reference.
            ink[(skin > 0) | (ref > 0), 3] = 0
        if np.count_nonzero(edit >= 128) < 4:
            if split:
                raise ValueError("请在可见区域画红色范围。绿色默认锁定，蓝色只能在红区内标出衣缘。")
            raise ValueError("请画出有效范围。绿色区域和透明背景会被锁定。")
        viz = rgb.copy()
        detail = (seam*255,[96,141,255]) if split else (skin,[255,162,15])
        for layer, color in [(edit, [255,55,79]), detail, (ref,[0,200,140])]:
            sel = layer > 60
            viz[sel] = .38*viz[sel]+.62*np.array(color)
        if ink is not None:
            blend(viz, ink[..., :3], ink[..., 3])
        return (tensor(edit), tensor(skin), tensor(ref), (ink, key), key, tensor(viz),
                torch.from_numpy(seam)[None], tensor(red))


def blend(target, src, mask):
    on = mask > 0
    t = mask[on, None].astype(float)/255
    target[on] = np.rint(target[on]*(1-t)+src[on]*t)


class Palette(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE", 取色保护="MASK", 来源=["本图绿色取色", "使用保存值"],
                   保存值=("STRING", {"default": ""}))

    RETURN_TYPES = ("STRING", "IMAGE")
    RETURN_NAMES = ("三色值", "暗部 / 中间色 / 亮部")

    def run(self, 原图, 取色保护, 来源, 保存值):
        rgb = byte(原图)
        ref = mask8(取色保护, rgb.shape)
        if 来源 == "使用保存值":
            colors = palette(保存值).astype(np.uint8)
        elif np.any(ref >= 128):
            colors = measure(rgb, ref)
        else:
            return {"ui": {"tones": [""]}, "result": ("", tensor(np.full((48, 216, 3), 128)))}
        text = " ".join("#"+v.tobytes().hex().upper() for v in colors)
        preview = np.tile(np.repeat(colors, 72, axis=0)[None], (48, 1, 1))
        return {"ui": {"tones": [text]}, "result": (text, tensor(preview))}


class SkinBase(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE", 新皮肤="MASK", 三色值="STRING", 类型=KINDS[1:])

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("皮肤底色",)

    def run(self, 原图, 新皮肤, 三色值, 类型):
        if not torch.any(新皮肤):
            return (原图,)
        src = byte(原图)
        return (tensor(guide(src, mask8(新皮肤, src.shape), 三色值, 类型 == "去薄袜",
                             join=类型 == "补画皮肤")),)


class SkinMatch(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(回贴前="IMAGE", 皮肤底色="IMAGE", 新皮肤="MASK", 三色值="STRING", 类型=KINDS[1:],
                   强度=("FLOAT", {"default": 1., "min": 0., "max": 1., "step": .05}))

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("校色后",)

    def run(self, 回贴前, 皮肤底色, 新皮肤, 三色值, 类型, 强度):
        if not 强度 or not torch.any(新皮肤):
            return (回贴前,)
        if 回贴前.shape != 皮肤底色.shape:
            raise ValueError("校色图和底色图大小需要一致。")
        rgb = byte(回贴前)
        return (tensor(correct(rgb, byte(皮肤底色), mask8(新皮肤, rgb.shape), 三色值, 类型 == "去薄袜", 强度,
                               join=类型 == "补画皮肤")),)


def recipe(task):
    return task.removeprefix("draw_")


def effective_settings(task, skin=PRESET, fade=PRESET, amount=0., seed=0):
    key = recipe(task)
    default_seed, default_amount = TASKS.get(key, ["", "", 381219, .53])[2:]
    kind = {"leg": "去薄袜", "arm": "衣物破损"}.get(key, "补画皮肤") if skin in (PRESET, AUTO) else skin
    if task == "custom":
        default_amount = {"去薄袜": .24, "衣物破损": .42}.get(kind, .53)
    erase = key in ("badge", "tie", "soft") if fade in (PRESET, AUTO) else fade == "是"
    return dict(kind=kind, erase=erase, amount=amount or default_amount, seed=seed or default_seed)


def sampling_presets():
    # Let the browser preview exactly the same defaults as the running server.
    return {"examples": EXAMPLES,
            "tasks": {key: effective_settings(key) for key in [*TASKS, "custom"]},
            "customAmounts": {k: effective_settings("custom", skin=k)["amount"] for k in KINDS[1:]}}


class Settings(Base):
    @classmethod
    def INPUT_TYPES(cls):
        # Accept the old strings in API prompts and archived workflows.
        return inp(任务="STRING", 模型=list(MODELS), 方式=["加强重绘", "贴合草图"],
                   肤色模式=[*KINDS, AUTO], 先淡化旧部件=[PRESET, "是", "否", AUTO],
                   修改幅度=("FLOAT", {"default": 0., "min": 0., "max": 1., "step": .01,
                                   "tooltip":"0 使用任务预设，非零直接指定重绘幅度。","atelierPresets":sampling_presets()}),
                   固定种子=("INT", {"default": 0, "min": 0, "max": 2**32-1,
                                    "tooltip":"0 使用任务的固定预设种子。"}))

    RETURN_TYPES = ("STRING", KINDS[1:], "BOOLEAN", "INT", "INT", "FLOAT", KSampler.SAMPLERS, KSampler.SCHEDULERS, "FLOAT")
    RETURN_NAMES = ("模型名", "皮肤类型", "淡化", "种子", "步数", "CFG", "采样器", "调度", "幅度")

    def run(self, 任务, 模型, 方式, 肤色模式, 先淡化旧部件, 修改幅度, 固定种子):
        resolved = effective_settings(任务, 肤色模式, 先淡化旧部件, 修改幅度, 固定种子)
        if 模型 == ANIMA:
            params = (24, 4., "euler", "simple")
        elif 方式 == "加强重绘":
            params = (25, 5.5, "euler_ancestral", "normal")
        else:
            params = (24, 5., "dpmpp_2m", "karras")
        return (模型, resolved["kind"], resolved["erase"], resolved["seed"], *params, resolved["amount"])


def translate(text, tags):
    if len(text) > 600:
        raise ValueError("请将局部描述控制在 600 字以内。")
    return run_qwen(dict(text=text, tags=tags))


def run_qwen(payload):
    torii = payload.get("engine") in ("torii", "hybrid")
    path = Path(folder_paths.models_dir)/"LLM"/(TORII if torii else QWEN)
    if not path.is_file():
        raise ValueError(f"请检查 models/LLM 下的 {path.name}。")
    vision = "image" in payload
    if vision:
        projection = path.with_name("ToriiGate-0.5-fp16.mmproj.gguf" if torii
                                    else "mmproj-" + QWEN.replace("Q8_0", "BF16"))
        if not projection.is_file():
            raise ValueError(f"请检查 models/LLM 下的 {projection.name}。")
        payload["projection"] = str(projection)
    free = torch.cuda.mem_get_info()[0] / 1024**3 if torch.cuda.is_available() else 0
    reserve = 3.6 if vision else 2.2
    payload.update(path=str(path), layers=max(0, min(22, int((free-reserve)*(5 if torii else 3)))))
    return run_worker("translate.py", payload)


def run_worker(script, payload):
    vision = "image" in payload
    # Keep llama's OpenMP libraries and transient model out of the ComfyUI process.
    with subprocess.Popen([sys.executable, "-s", "-B", "-X", "utf8", str(ROOT/script)],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          encoding="utf-8", errors="replace",
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as p:
        try:
            request = json.dumps(payload)
            for _ in range(480 if vision else 200):
                if not vision:
                    mm.throw_exception_if_processing_interrupted()
                try:
                    data, err = p.communicate(request, timeout=1)
                    if p.returncode:
                        raise RuntimeError("本机提示词转换未完成。"+err[-400:])
                    return json.loads(data.strip().splitlines()[-1])
                except subprocess.TimeoutExpired:
                    request = None
            raise RuntimeError("本机提示词转换超时。")
        finally:
            if p.poll() is None:
                p.kill()
                p.communicate()


def separate_exclusions(pos, neg):
    # Diffusion encoders can still draw 'a bow' in response to 'no bow'.
    keep, exclude = [], [t.strip() for t in neg.split(",") if t.strip()]
    for chunk in pos.split(","):
        parts = re.split(r"\b(?:no|without|excluding|avoid)\s+", chunk.strip(), maxsplit=1, flags=re.I)
        if parts[0].strip():
            keep.append(parts[0].strip())
        if len(parts) > 1 and parts[1].strip():
            exclude.append(parts[1].strip().rstrip("."))
    return ", ".join(keep), ", ".join(dict.fromkeys(exclude))


class Prompt(Base):
    local = False

    @classmethod
    def INPUT_TYPES(cls):
        return inp(任务="STRING", 模型名="STRING", 内容=[AUTO, *EXTRA],
                   分级=["不指定", "sensitive", "nsfw", "explicit"],
                   目标描述=multi(), 额外排除=multi(), 使用方式=["自动识别中英文", "完整英文直通"])

    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("正向", "负向")

    def run(self, 任务, 模型名, 内容, 分级, 目标描述, 额外排除, 使用方式):
        模型名 = 模型名 or next(iter(MODELS))
        txt, neg = 目标描述.strip(), 额外排除.strip()
        if 使用方式 == "完整英文直通":
            if not txt and not self.local:
                raise ValueError("英文直通模式请填写完整提示词。")
            return txt, neg
        key = recipe(任务)
        fallback = TASKS.get(key, ["", DEFAULT_NEG])
        if 任务 == "draw_tie":
            fallback = ["one straight black satin necktie hanging vertically from the collar, pointed tip, soft glints", TASKS["tie"][1]]
        elif 任务 == "draw_wrap":
            fallback = [EXTRA["红绳"], TASKS["wrap"][1]]
        if self.local and not txt and 内容 == "自定义":
            # C04b also supports edge shading alone or a negative-only region.
            pos, bad = "", ""
        elif not txt:
            pos = fallback[0] if 内容 == AUTO else EXTRA[内容]
            if not pos:
                raise ValueError("请在提示词节点填写中文目标，或选择内容预设。")
            bad = fallback[1] if 内容 == AUTO else {
                "破损白袖": TASKS["arm"][1], "去掉薄袜": TASKS["leg"][1],
                "垂直黑领带": TASKS["tie"][1], "蓝宝石胸针": TASKS["badge"][1],
                "红绳": "bow, tubing, chain, injury, text, watermark"}.get(内容, DEFAULT_NEG)
        elif re.search(r"[\u3400-\u9fff]", txt+neg):
            # Keep explicit exclusions in a separate instruction, even for single-line requests.
            cut = re.split(r"[，。；,;]\s*(?:不要有?|避免|排除|别有?)", txt, maxsplit=1)
            if len(cut) == 2:
                txt, neg = cut[0], "，".join(v for v in (cut[1], neg) if v)
            pos, bad = translate(txt + ("\n只在 NEG 排除 "+neg if neg else ""), 模型名 != ANIMA)
            pos, bad = separate_exclusions(pos, bad)
            if not pos:
                raise ValueError("请补充想看到的成品外观。")
            if re.search(r"[\u3400-\u9fff]", neg):
                neg = ""
        else:
            pos, bad = txt, "" if self.local else DEFAULT_NEG
        if not txt and re.search(r"[\u3400-\u9fff]", neg):
            _, exclusions = translate(pos + "\n只在 NEG 排除 "+neg, 模型名 != ANIMA)
            neg = exclusions
        if pos and 分级 != "不指定":
            rating = 分级
            if 模型名 == "Pony V6 XL":
                rating = "rating_questionable" if 分级 == "sensitive" else "rating_explicit"
            pos = re.sub(r"^(?:(?:rating_)?(?:nsfw|explicit|questionable|safe|sensitive|general)\s*,\s*)+", "", pos, flags=re.I)
            pos = rating+", "+pos
        if self.local:
            return pos, ", ".join(v for v in [bad, neg] if v)
        prefix = MODELS[模型名][1]
        return (prefix+"anime illustration, adult woman, "+pos+", detailed clean lineart, subtle cel shading, soft studio light",
                ", ".join(v for v in [bad, neg] if v))


class LocalPrompt(Prompt):
    """C04b text preview and generation share this exact resolver."""
    local = True

    @classmethod
    def INPUT_TYPES(cls):
        spec = super().INPUT_TYPES()
        spec["required"]["内容"] = ([*EXTRA, AUTO],)
        return spec


class Loader(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(模型名="STRING")

    RETURN_TYPES = ("MODEL", "CLIP", "VAE")

    def run(self, 模型名):
        filename = MODELS[模型名][0]
        if 模型名 == ILV5 and not folder_paths.get_full_path("checkpoints", filename):
            raise ValueError(f"未找到 {filename}。请检查 models/checkpoints 中的权重是否下载完成。")
        if 模型名 != ANIMA:
            return nodes.CheckpointLoaderSimple().load_checkpoint(filename)
        model = nodes.UNETLoader().load_unet(filename, "default")[0]
        clip = nodes.CLIPLoader().load_clip("qwen_3_06b_base.safetensors", "stable_diffusion", "default")[0]
        vae = nodes.VAELoader().load_vae("qwen_image_vae.safetensors")[0]
        return model, clip, vae


class ModelLoader(Loader):
    """Keep the picker and the model actually loaded in sync, including API runs."""
    @classmethod
    def INPUT_TYPES(cls):
        return inp(模型=list(MODELS))

    RETURN_TYPES = (*Loader.RETURN_TYPES, list(MODELS))
    RETURN_NAMES = ("MODEL", "CLIP", "VAE", "所选模型")

    def run(self, 模型):
        return (*super().run(模型), 模型)


def rect(edit, task):
    if task in ("tie", "soft"):
        return 1024, 288, 448, 448, 896, 896
    if task == "wrap":
        return 877, 464, 616, 504, 1232, 1008
    if task == "badge":
        return 1259, 338, 304, 304, 768, 768
    h, w = edit.shape
    x, y, a, b = cv2.boundingRect((edit >= 128).astype(np.uint8))
    d = max(a, b)
    if not d:
        raise ValueError("请在原图上选择要修改的区域。")
    if d > 2.2*min(a, b):
        rw, rh = [min(limit, round(max(n+184, .36*d))) for n, limit in ((a,w), (b,h))]
    else:
        s = d+max(128, min(448, round(d*.63)))
        rw, rh = min(w, s), min(h, s)
    x = max(0, min(w-rw, int(x+(a-rw)/2)))
    y = max(0, min(h-rh, int(y+(b-rh)/2)))
    scale = min(1344, 896*np.sqrt(max(rw, rh)/min(rw, rh)))/max(rw, rh)
    return x, y, rw, rh, max(64, round(rw*scale/16)*16), max(64, round(rh*scale/16)*16)


class Prepare(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE", 透明遮罩="MASK", 修改范围="MASK", 新皮肤="MASK", 皮肤底色="IMAGE",
                   草图="ATELIER_SKETCH", 淡化="BOOLEAN", 类型=KINDS[1:],
                   扩边=("INT", {"default": 0, "min": 0, "max": 48}),
                   羽化=("FLOAT", {"default": 1., "min": 0., "max": 12., "step": .5}))

    RETURN_TYPES = ("IMAGE", "MASK", "ATELIER_RECT", "MASK")
    RETURN_NAMES = ("局部引导图", "采样遮罩", "回贴位置", "回贴范围")

    def run(self, 原图, 透明遮罩, 修改范围, 新皮肤, 皮肤底色, 草图, 淡化, 类型, 扩边, 羽化):
        ink, key = 草图
        rgb, edit = byte(原图), byte(修改范围)
        alpha = 255-mask8(透明遮罩, rgb.shape)
        edit = np.rint(edit.astype(float)*alpha/255).astype(np.uint8)
        x, y, w, h, W, H = rect(edit, key)
        box = np.s_[y:y+h, x:x+w]
        hard = edit[box]
        skin = byte(新皮肤)[box]
        gate = np.zeros_like(edit)
        soft = cv2.GaussianBlur(hard, (0, 0), 羽化) if 羽化 else hard.copy()
        if 类型 == "去薄袜":
            soft[skin > 0] = 255
        gate[box] = np.rint(soft.astype(float)*hard/255)
        # The supplied tie example includes an old-tip repair outside the new tie.
        # Use its original guide and the verified cord guide only for unedited presets.
        if key in ("tie", "soft") and 淡化:
            patch = art("FoldGuide")
            noise = art("FoldMask", "L")
            gate[box] = np.minimum(hard, cv2.resize(art("FoldGate", "L"), (w, h), interpolation=cv2.INTER_AREA))
        elif key == "wrap" and not 淡化:
            patch, noise = art("WrapGuide"), art("WrapNoise", "L")
        else:
            src = rgb[box].copy()
            blend(src, np.full_like(src, 221), 255-alpha[box])
            if 淡化:
                fill = cv2.inpaint(src, (hard > 5).astype(np.uint8), 5, cv2.INPAINT_TELEA)
                blend(src, fill, hard)
            if skin.any():
                blend(src, byte(皮肤底色)[box], skin)
            if ink is not None:
                layer = ink[box]
                blend(src, layer[..., :3], np.minimum(layer[..., 3], hard))
            patch = cv2.resize(src, (W, H), interpolation=cv2.INTER_LINEAR)
            noise = cv2.GaussianBlur(cv2.resize(hard, (W, H)), (0, 0), 3)
        if 扩边:
            noise = cv2.dilate(noise, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*扩边+1,)*2))
        return tensor(patch), tensor(noise), (x,y,w,h,key,淡化), tensor(gate)


class Restore(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE", 局部="IMAGE", 回贴位置="ATELIER_RECT")

    RETURN_TYPES = ("IMAGE",)

    def run(self, 原图, 局部, 回贴位置):
        x,y,w,h,_,_ = 回贴位置
        rgb = byte(原图)
        rgb[y:y+h, x:x+w] = cv2.resize(byte(局部), (w,h), interpolation=cv2.INTER_AREA)
        return (tensor(rgb),)


class Composite(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE", 透明遮罩="MASK", 校色后="IMAGE", 回贴范围="MASK", 修改范围="MASK", 回贴位置="ATELIER_RECT")

    RETURN_TYPES = ("IMAGE", "IMAGE")
    RETURN_NAMES = ("透明成品", "RGB")

    def run(self, 原图, 透明遮罩, 校色后, 回贴范围, 修改范围, 回贴位置):
        rgb = byte(原图)
        alpha = 255-mask8(透明遮罩, rgb.shape)
        edit = mask8(修改范围, rgb.shape)
        edit[alpha == 0] = 0
        if 回贴位置[4] in ("tie", "soft") and 回贴位置[5]:
            clean = art("CleanBase")
            rgb[edit > 0] = clean[edit > 0]
        blend(rgb, byte(校色后), np.minimum(byte(回贴范围), edit))
        return tensor(np.dstack((rgb, alpha))), tensor(rgb)


class Save(nodes.SaveImage):
    CATEGORY = Base.CATEGORY

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # Every queued job produces its own files even if upstream tensors are cached.
        return float("nan")

    @classmethod
    def INPUT_TYPES(cls):
        t = super().INPUT_TYPES()
        t["required"]["写入工作流"] = ("BOOLEAN", {"default": False})
        return t

    def save_images(self, images, filename_prefix="Character_Atelier/01_detail", 写入工作流=False,
                    prompt=None, extra_pnginfo=None):
        from .version_routes import record_result
        result = super().save_images(images, filename_prefix, prompt if 写入工作流 else None,
                                     extra_pnginfo if 写入工作流 else None)
        return record_result(result)


NODES = [(Brush, "多层选区与草图"), (Palette, "远处取色与色卡"), (SkinBase, "新皮肤打底"),
         (SkinMatch, "新皮肤校色"), (Settings, "模型与修改幅度"), (Prompt, "中文转提示词"),
         (LocalPrompt, "局部提示词预览"),
         (Loader, "载入立绘模型"), (ModelLoader, "选择并载入 SDXL / Anima"),
         (Prepare, "裁切与淡化旧部件"), (Restore, "还原局部尺寸"),
         (Composite, "锁定原图与透明度"), (Save, "成品对比与续修")]
NODE_CLASS_MAPPINGS = {"Atelier"+c.__name__: c for c, _ in NODES}
NODE_DISPLAY_NAME_MAPPINGS = {"Atelier"+c.__name__: "立绘 · "+n for c, n in NODES}
