"""Single-image fabric matte and optional aligned-plate inversion, in sRGB values."""
import re

import cv2
import numpy as np


ESTIMATE = "单图估算"
PLATE = "参考底图反解"
KEEP = "保留原图 Alpha"
MODES = [ESTIMATE, PLATE, KEEP]


def _color(text):
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", text.strip()):
        raise ValueError("请用 #RRGGBB 填写布料本色，例如 #FAF6F2。")
    return np.frombuffer(bytes.fromhex(text.strip()[1:]), np.uint8).astype(np.float32) / 255


def _smooth(image, weight, radius):
    # Normalized box filters keep nearby objects and transparent black out of
    # the local mean. Three passes approximate a Gaussian at bounded cost.
    def blur(a):
        for _ in range(3):
            a = cv2.blur(a, (2 * radius + 1,) * 2, borderType=cv2.BORDER_REPLICATE)
        return a

    return blur(image * weight[..., None]) / np.maximum(blur(weight)[..., None], 1e-6)


def _estimate(c, weight, color, base, detail, cleanup, pin):
    radius = int(np.clip(round(min(weight.shape) / 24), 2, 32))
    low = _smooth(c, weight, radius)
    residual = c - low
    # Both luminance contrast and local change in hue are useful cues for
    # embroidery. A uniform piece of fabric retains the specified base alpha.
    contrast = np.abs(residual).max(axis=2)
    chroma = np.ptp(residual, axis=2)
    signal = np.maximum(contrast / .16, chroma / .095)
    strength = 1 - np.exp(-signal * signal)
    a = base + (1 - base) * detail * strength
    a += (1 - a) * pin

    # Assume the smooth component is a shaded fabric of the chosen color
    # mixed with a smooth unknown background. This is a prior, not a plate.
    light = low @ np.array([.2126, .7152, .0722], np.float32)
    white = max(.01, float(np.percentile(light[weight > 0], 95)))
    shade = np.clip(light / white, .4, 1.05)
    cloth = color * shade[..., None]
    guess = np.clip((low - base * cloth) / max(1 - base, .01), 0, 1)
    foreground = guess + (c - guess) / np.maximum(a[..., None], .08)
    return c + cleanup * (np.clip(foreground, 0, 1) - c), a


def _invert(c, b, color, base, pin, matte):
    delta = c - b
    if matte is None:
        # Project onto the line joining the plate and the material color.
        # Where the two coincide, color observations give no opacity evidence.
        direction = color - b
        power = (direction * direction).sum(axis=2)
        prior = np.maximum(.0025 - power, 0)
        a = ((delta * direction).sum(axis=2) + prior * base) / (power + prior)
        # Smallest alpha admitting an in-gamut straight RGB in all channels.
        limit = np.where(delta >= 0, delta / np.maximum(1 - b, 1e-7),
                         -delta / np.maximum(b, 1e-7)).max(axis=2)
        a = np.clip(np.maximum(a, limit), 0, 1)
    else:
        a = matte.copy()
    a += (1 - a) * pin
    f = b + delta / np.maximum(a[..., None], 1 / 255)
    return np.clip(f, 0, 1), a


def extract(rgb, alpha, selection, solid, mode, tint, base, detail, cleanup,
            feather, plate=None, matte=None):
    """uint8 HxWx3 source, uint8 HxW coverages, straight RGBA result and bounds."""
    if mode not in MODES:
        raise ValueError("未知提取方式。")
    if mode == PLATE and (plate is None or plate.shape != rgb.shape):
        raise ValueError("参考底图反解需要连接同尺寸、像素对齐的无布底图。")
    if matte is not None and mode != PLATE:
        raise ValueError("指定不透明度仅用于参考底图反解，请切换模式或断开该输入。")
    x, y, w, h = cv2.boundingRect(np.minimum(selection, alpha))
    if not w:
        raise ValueError("没有可提取的像素。请在 B02 用红色选中可见区域，并检查绿色保护。")
    if w * h > 25000000:
        raise ValueError("请使用 2500 万像素以内的图片。")
    roi = np.s_[y:y+h, x:x+w]
    gate = selection[roi].astype(np.float32) / 255
    if feather > 0:
        # Feather strictly inward. No alpha is allowed through protected holes.
        soft = cv2.GaussianBlur(gate, (0, 0), feather, borderType=cv2.BORDER_CONSTANT)
        gate = np.minimum(gate, soft)
    src = alpha[roi].astype(np.float32) / 255
    c = rgb[roi].astype(np.float32) / 255
    pin = solid[roi].astype(np.float32) / 255
    if mode == KEEP:
        f, a = c, src
    elif mode == PLATE:
        if np.any((gate > 0) & (src > 0) & (src < 1)):
            raise ValueError("参考底图反解假设合成图选区完全不透明。请排除半透明边缘或使用保留原图 Alpha。")
        known = None if matte is None else matte[roi].astype(np.float32) / 255
        f, a = _invert(c, plate[roi].astype(np.float32) / 255, _color(tint), base, pin, known)
        a *= src
    else:
        f, a = _estimate(c, gate * src, _color(tint), base, detail, cleanup, pin)
        a *= src
    out = np.zeros((*alpha.shape, 4), np.uint8)
    layer = out[roi]
    layer[..., 3] = np.rint(255 * gate * a)
    layer[..., :3] = np.rint(255 * np.clip(f, 0, 1))
    layer[layer[..., 3] == 0] = 0
    return out, (x, y, w, h)


def proof(rgb, alpha, layer, bounds):
    """Local contact sheet. Resize premultiplied values only for this preview."""
    x, y, w, h = bounds
    pad = max(6, round(max(w, h) * .06))
    crop = np.s_[max(0, y-pad):y+h+pad, max(0, x-pad):x+w+pad]
    height, width = alpha[crop].shape
    scale = min(4, 512 / max(height, width))
    size = max(1, round(width * scale)), max(1, round(height * scale))
    def panel(color, a, bg):
        a = a.astype(np.float32)[..., None] / 255
        image = np.rint(color * a + np.array(bg, np.float32) * (1 - a)).astype(np.uint8)
        return cv2.resize(image, size, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    pixels, opacity = layer[crop][..., :3], layer[crop][..., 3]
    original = panel(rgb[crop], alpha[crop], [105, 110, 119])
    matte = panel(255, opacity, [0, 0, 0])
    dark = panel(pixels, opacity, [29, 39, 56])
    light = panel(pixels, opacity, [247, 247, 245])
    return np.vstack((np.hstack((original, matte)), np.hstack((dark, light))))
