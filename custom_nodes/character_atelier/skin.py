"""Reusable sRGB skin operations. All computations run on a single local still."""
import re
import cv2
import numpy as np
import torch


def byte(t):
    if t.shape[0] != 1:
        raise ValueError("立绘节点每次处理一张图片。")
    return np.clip(np.rint(t[0].detach().cpu().numpy() * 255), 0, 255).astype(np.uint8)


def tensor(a):
    return torch.from_numpy(np.ascontiguousarray(a, dtype=np.float32)).unsqueeze(0) / 255


def mask8(t, shape):
    a = byte(t)
    if a.shape == shape[:2]:
        return a
    if a.shape == (64, 64) and not a.any():
        return np.zeros(shape[:2], np.uint8)
    raise ValueError("选区尺寸与立绘不同，请重新画选区。")


def luma(c):
    return c[..., 0] * .25 + c[..., 1] * .625 + c[..., 2] * .125


def quant(a, p=.5):
    return np.sort(a, axis=0)[int(p*(len(a)-1)+.5)]


def measure(rgb, mask):
    c = rgb[mask >= 128].astype(float)
    y = luma(c)
    c = c[(y > 8) & (y < 253)]
    if len(c) < 12:
        raise ValueError("请在手或脸的皮肤内部画几笔绿色，避开高光和边线。")
    d = c - quant(c)
    dev = np.hypot(d[:, 0]-d[:, 1], d[:, 2]-d[:, 1])
    y = luma(c)
    good = c[(dev <= np.clip(quant(dev)*3.5, 15, 44)) & (abs(y-quant(y)) < 66)]
    if len(good) < max(12, .52*len(c)):
        raise ValueError("取色区混入太多杂色，请用重取功能重新选择皮肤内部。")
    s = good[np.argsort(luma(good), kind="stable")]
    return np.array([quant(s[int(a*len(s)):int(np.ceil(b*len(s)))])
                     for a, b in [(.02, .20), (.38, .62), (.80, .98)]], dtype=np.uint8)


def palette(text):
    parts = text.replace("#", "").split()
    if len(parts) != 3 or any(not re.fullmatch("[0-9a-fA-F]{6}", x) for x in parts):
        raise ValueError("新皮肤需要取色。用绿色涂手或脸，或填入三组 #RRGGBB 并选用已保存肤色。")
    return np.frombuffer(bytes.fromhex("".join(parts)), np.uint8).reshape(3, 3).astype(float)


class Tone:
    def __init__(self, text):
        p = palette(text)
        y = luma(p)
        self.mid = y[1]
        self.dark = min(y[0], self.mid-12)
        self.bright = max(y[2], self.mid+8)
        self.c = p-y[:, None]

    def rgb(self, y):
        y = np.asarray(y)[..., None]
        t = np.clip((y-self.dark)/(self.mid-self.dark), 0, 1)
        u = np.clip((y-self.mid)/(self.bright-self.mid), 0, 1)
        c = self.c[0] + t*(self.c[1]-self.c[0]) + u*(self.c[2]-self.c[1])
        c += np.clip((self.dark-y)/54, 0, 1)*[8., -3., -1.]
        return y + c*(1-np.clip((y-self.bright)/(255-min(self.bright, 254)), 0, 1))


def _skin_samples(pixels, tone):
    """Compare chroma against all shades, allowing for changing illumination."""
    light = luma(pixels)
    r, g, b = pixels.transpose(2, 0, 1)
    u, v = r-g, g-b
    dev = np.full(light.shape, np.inf, dtype=np.float32)
    for red, green, blue in tone.c.astype(np.float32):
        np.minimum(dev, (u-(red-green))**2+(v-(green-blue))**2, out=dev)
    return light, u, v, dev


def _contact(rgb, mask, tone):
    """Find a continuous patch of nearby skin outside the orange mask."""
    if not mask.any():
        return None
    x, y, w, h = cv2.boundingRect(mask)
    x0, y0 = max(0, x-32), max(0, y-32)
    box = np.s_[y0:y+h+32, x0:x+w+32]
    inside = mask[box] > 0
    pixels = rgb[box].astype(np.float32)
    # Avoid propagating a white shirt, dark ink or a saturated accessory.
    light, u, v, dev = _skin_samples(pixels, tone)
    sample = (~inside & (light > max(24, tone.dark-48)) & (light < 253) &
              (u >= 5) & (u+v >= 6) & (v > -12) & (v < u*.95+8) & (dev < 20**2))
    # Require a real contact arc, not a single stray pixel or a remote swatch.
    valid = sample & (cv2.boxFilter(sample.astype(np.float32), -1, (5,5)) >= .44)
    band = cv2.dilate(valid.astype(np.uint8), np.ones((5,5),np.uint8)) > 0
    if not np.any(inside & band):
        return None
    # A second, isolated island may be close enough to borrow colors across
    # intervening material. Only extend light on islands that touch skin.
    count, islands, stats, _ = cv2.connectedComponentsWithStats(inside.astype(np.uint8))
    contacts = np.bincount(islands[inside & band], minlength=count)
    connected = contacts >= np.maximum(18, .18*stats[:,2:4].max(axis=1))
    if not connected.any():
        return None
    near, labels = cv2.distanceTransformWithLabels(
        (~valid).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    # Estimate the garment side separately. The contact itself casts no shadow.
    fabric = ~inside & (near > 4)
    away = cv2.distanceTransform((~fabric).astype(np.uint8), cv2.DIST_L2, 5)
    near[inside & ~connected[islands]] = 100
    return box, inside, valid, near, labels, away


def _extend_light(rgb, mask, tone):
    contact = _contact(rgb, mask, tone)
    if contact is None:
        return None
    box, inside, valid, near, labels, away = contact
    pixels = rgb[box].astype(np.float32)
    # Average only observed skin. Smooth more as the extrapolation travels
    # farther, so individual highlights cannot turn into long streaks.
    def blur(a, radius):
        return cv2.GaussianBlur(a, (0,0), radius)
    colors = blur(pixels*valid[...,None], 1.65) / np.maximum(
        blur(valid.astype(np.float32), 1.65)[...,None], 1e-6)
    lookup = np.zeros((int(labels.max())+1,3), np.float32)
    lookup[labels[valid]] = colors[valid]
    adjacent = lookup[labels]
    light = luma(adjacent)
    broad = np.clip((near-1)/22, 0, 1)
    smooth = blur(light, 2.2)*(1-broad) + blur(light, 10)*broad
    falloff = 17*(1-np.exp(-near/42)) + 14*np.exp(-away/5)
    guided = tone.rgb(smooth-falloff)
    # Use the actual adjacent RGB at the join, including colored lighting.
    weight = np.exp(-np.maximum(near-1,0)/4)[...,None]
    guided += (adjacent-guided)*weight
    strength = np.clip((88-near)/38, 0, 1)
    return box, inside, guided, strength


def _existing_skin(pixels, tone, opaque):
    """Grow reliable patches into their shadows and highlights, independent of brush position."""
    y, u, v, dev = _skin_samples(pixels, tone)
    # Near-neutral violet cloth can have the same R-G as a skin highlight.
    # Bound the second color difference using the selected palette as well.
    tolerance = max(-10, min(0, (tone.c[:, 1]-tone.c[:, 2]).min())-2)
    warm = opaque & (v >= tolerance) & (v < u*.95+8) & (u >= 3) & (u+v >= 4)
    seeds = warm & (y > max(20, tone.dark-55)) & (y < 250) & (u >= 7) & (u+v >= 7) & (dev < 21**2)
    dense = seeds & (cv2.boxFilter(seeds.astype(np.float32), -1, (5, 5)) >= .48)
    candidate = warm & (y > max(12, tone.dark-96)) & (dev < 36**2)
    candidate &= (y > tone.dark-32) | (u >= 15)
    clean = cv2.morphologyEx(candidate.astype(np.uint8), cv2.MORPH_OPEN,
                             cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
    count, labels = cv2.connectedComponents(clean)
    supported = np.bincount(labels[dense], minlength=count) >= 8
    supported[0] = False
    known = supported[labels]
    # Recover true corners removed by the cross-shaped opening. Four missing
    # corner pixels would otherwise trigger an artificial internal transition.
    neighbors = cv2.boxFilter(known.astype(np.uint8), -1, (3, 3), normalize=False,
                              borderType=cv2.BORDER_CONSTANT)
    known |= candidate & (neighbors >= 3)
    # Restore enclosed highlights and narrow warm shadows between skin patches.
    enclosed = cv2.morphologyEx(known.astype(np.uint8), cv2.MORPH_CLOSE,
                                cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    highlight = (y > tone.mid) & (v >= tolerance) & (dev < 26**2)
    shadow = (y > 35) & (u >= 16) & (v >= tolerance) & (u < 105) & (v < u*.8)
    return known | ((enclosed > 0) & opaque & (highlight | shadow))


def _spread_light(pixels, samples):
    """Interpolate from observed RGB at progressively coarser spatial scales."""
    # Pull weighted samples up the pyramid. Push the coarse estimate into
    # missing pixels only, so a single edge highlight cannot form a long streak.
    values = np.dstack((pixels * samples[..., None], samples.astype(np.float32)))
    pyramid = [cv2.GaussianBlur(values, (0, 0), 1.25)]
    while max(pyramid[-1].shape[:2]) > 1:
        pyramid.append(cv2.pyrDown(pyramid[-1]))
    fill = None
    for level in reversed(pyramid):
        mass = level[..., 3:]
        local = level[..., :3] / np.maximum(mass, 1e-12)
        if fill is not None:
            h, w = local.shape[:2]
            coarse = cv2.pyrUp(fill, dstsize=(w, h))
            weight = np.clip(mass * 4, 0, 1)
            local = coarse + (local-coarse) * weight
        fill = local
    return fill


def smart_guide(rgb, mask, text, transparent=None):
    """Retain original skin, extending lighting only into missing parts of each selection."""
    tone = Tone(text)
    existing = np.zeros_like(mask)
    if not mask.any():
        return rgb, existing
    x, y, w, h = cv2.boundingRect(mask)
    box = np.s_[max(0,y-12):y+h+12, max(0,x-12):x+w+12]
    pixels = rgb[box].astype(np.float32)
    area = mask[box]
    opaque = True if transparent is None else transparent[box] <= 5
    known = _existing_skin(pixels, tone, opaque)
    existing[box] = np.where(known, area, 0)
    # A detached patch with no nearby reference keeps the three-tone fallback.
    guide(rgb, mask, text, False)
    dst = rgb[box]
    active = area > 0
    dst[active & known] = pixels[active & known]
    count, islands, stats, _ = cv2.connectedComponentsWithStats(active.astype(np.uint8))
    for label in range(1, count):
        left, top, width, height, size = stats[label]
        if size < 4:
            continue
        roi = np.s_[max(0,top-8):top+height+8, max(0,left-8):left+width+8]
        inside = islands[roi] == label
        missing = inside & ~known[roi]
        if not missing.any():
            continue
        # Only borrow from continuous skin touching this island. The outer
        # ring supplies context but never grants generation or paste access.
        outside = islands[roi] == 0
        ring = cv2.dilate(inside.astype(np.uint8), np.ones((5,5), np.uint8)) > 0
        # Discard the antialiased rim of the old garment as a light source.
        depth = cv2.distanceTransform((~missing).astype(np.uint8), cv2.DIST_L2, 5)
        samples = known[roi] & ((inside & (depth > 2)) | (outside & ring))
        if np.count_nonzero(samples) < 8:
            continue
        near = cv2.distanceTransform((~samples).astype(np.uint8), cv2.DIST_L2, 5)
        fabric = outside & ~known[roi]
        away = cv2.distanceTransform((~fabric).astype(np.uint8), cv2.DIST_L2, 5)
        transition = inside & (depth < 4)
        local = _spread_light(pixels[roi], samples)[transition]
        distance = np.maximum(near[transition]-1, 0)
        # Gradually soften the extrapolated lighting toward the selected ramp.
        fade = 1-np.exp(-distance/40)
        light = luma(local)
        shade = 12*np.exp(-away[transition]/5) * (1-np.exp(-distance/5))
        target = tone.rgb(light + (tone.mid-10-light)*fade - shade)
        weight = (1-np.exp(-distance/7))[:, None]
        fill = local + (target-local)*weight
        t = np.clip((depth[transition]-1)/3, 0, 1)
        fill += (pixels[roi][transition]-fill)*(t*t*(3-2*t))[:,None]
        dst[roi][transition] = np.clip(np.rint(fill), 0, 255)
    return rgb, existing


def _overlap_mix(overlap, active):
    """Fade to ordinary orange only at a shared internal edge, in source pixels."""
    x, y, w, h = cv2.boundingRect(overlap)
    if not w or not h:
        return None
    # Include the immediate neighbors to see the orange side of the edge.
    box = np.s_[max(0, y-1):y+h+1, max(0, x-1):x+w+1]
    coverage = overlap[box].astype(np.float32)/255
    inside = coverage > 0
    adjacent = cv2.dilate(inside.astype(np.uint8), np.ones((3, 3), np.uint8))
    edge = (adjacent > 0) & ~inside & (active[box] > 0)
    if edge.any():
        distance = cv2.distanceTransform((~edge).astype(np.uint8), cv2.DIST_L2, 5)
        t = np.clip((distance-.5)/8, 0, 1)
        coverage *= t*t*(3-2*t)
    return box, coverage


def guide(rgb, mask, text, sheer, join=False, overlap=None):
    # Work only within the target. Remote samples must never enlarge the crop.
    if not mask.any():
        return rgb
    tone = Tone(text)
    mix = _overlap_mix(overlap, mask) if overlap is not None else None
    if mix is not None:
        sample_box, coverage = mix
        original = rgb[sample_box].copy()
    extension = _extend_light(rgb, mask, tone) if join and not sheer else None
    x, y, w, h = cv2.boundingRect(mask)
    dst, m = rgb[y:y+h, x:x+w], mask[y:y+h, x:x+w]
    if w > h:
        dst, m = dst.transpose(1, 0, 2), m.T
    length, width = m.shape
    light = luma(dst).astype(np.float32)
    if sheer:
        k = 2*int(np.clip(round(length/405), 1, 5))+1
        weights = (m > 0).astype(np.float32)
        for kernel in [(k, 1), (1, k)]*2:
            def avg(a):
                return cv2.boxFilter(a, -1, kernel, normalize=False, borderType=cv2.BORDER_CONSTANT)
            light = avg(light*weights)/np.maximum(avg(weights), 1)
    else:
        # Distance to the fabric edge, with stronger shadow from the upper lip.
        r = int(np.clip(round(width*.065), 2, 12))
        p = np.pad(m >= 96, r)
        edge = np.zeros(m.shape)
        for i in range(1, r+1):
            for dx, dy in [(0, -i), (-i, 0), (i, 0), (0, i)]:
                a, b = (dx, dy) if w > h else (dy, dx)
                outside = ~p[r+a:r+a+length, r+b:r+b+width]
                edge[outside] = np.maximum(edge[outside], (1-i/(r+1))*(1 if dy < 0 else .6))
    rows = np.flatnonzero((m > 50).any(axis=1))
    if not len(rows):
        raise ValueError("请涂实橙色新皮肤区域。")
    stats = []
    for j in rows:
        ix = np.flatnonzero(m[j] > 50)
        z = light[j, ix]
        stats.append([ix[0], ix[-1], quant(z, .1), quant(z, .85), len(ix)])
    s = np.array(stats)
    base = quant(s[:, 3], .22)
    span = max(35, quant(s[:, 3], .9)-base)
    extent = np.clip(round(length*.065), 6, 110)
    for j, row in zip(rows, s):
        l, b = map(int, row[:2])
        col = np.arange(l, b+1)
        col = col[m[j, col] > 0]
        if sheer:
            weight = np.maximum(0, extent+1-abs(rows-j))*np.sqrt(s[:, 4])
            left, right, low, high, _ = np.average(s, axis=0, weights=weight)
            lift = np.clip((high-base)/span, 0, 1)
            gain = np.clip(42/max(12, high-low), .63, 1.42)
            u = np.clip(.5+(col-(left+right)/2)/max(b-l+1, right-left+1), 0, 1)
            vol = (1-(2*u-1)**2)*np.clip(1-(high-low)/60, 0, 1)
            v = tone.mid-21+lift*(tone.bright-tone.mid+10)+(light[j, col]-high)*gain+vol*19
            v = np.maximum(tone.mid-112, v)
        else:
            v = tone.mid+5-26*(2*(col-l+.5)/(b-l+1)-1)**2-38*edge[j, col]
        dst[j, col] = np.clip(np.rint(tone.rgb(v)), 0, 255)
    if extension is not None:
        box, inside, guided, strength = extension
        region = rgb[box]
        values = region[inside] + (guided[inside]-region[inside])*strength[inside,None]
        region[inside] = np.clip(np.rint(values), 0, 255)
    if mix is not None:
        # Preserve real structure in the sampler input without locking the edit mask.
        region = rgb[sample_box]
        selected = coverage > 0
        delta = original[selected].astype(np.float32) - region[selected]
        region[selected] = np.rint(region[selected] + delta*coverage[selected, None])
    return rgb


def _match_overlap(img, original, overlap, tone, strength, active, corrected, color, lighting):
    """Transfer local light and chroma, leaving the generated fine detail in place."""
    mix = _overlap_mix(overlap, active)
    if mix is None:
        return
    box, coverage = mix
    src = original[box].astype(np.float32)
    raw = img[box].astype(np.float32)
    # Ignore stray source ink and transparent/white samples. Do not require the
    # new fill to already match the palette: it may be much darker or grayer.
    source_y = luma(src)
    valid = (source_y > max(8, tone.dark-72)) & (source_y < 253)
    light = luma(raw)
    # Keep dark linework and specular whites, including at the mask boundary.
    detail = np.clip((light-32)/48, 0, 1) * np.clip((250-light)/20, 0, 1)
    weight = coverage * valid * detail
    if not weight.any():
        return

    # Normalized convolution prevents neighboring cloth and unselected colors
    # from bleeding in. Filtering the difference avoids copying old outlines.
    def smooth(a):
        return cv2.GaussianBlur(a, (0, 0), 4.5, borderType=cv2.BORDER_CONSTANT)

    support = smooth(weight)
    delta = smooth((src-raw)*weight[..., None]) / np.maximum(support[..., None], 1e-6)
    region = (coverage > 0) & active[box]
    raw = raw[region]
    # Independent chroma and luminance gains leave new shading intact at lighting=0.
    change = delta[region]
    brightness = luma(change)[:, None]
    change = color * (change - brightness) + lighting * brightness
    target = raw + change * (strength * detail[region, None])
    # Roll off bright corrections together across RGB to retain highlight hue.
    knee = np.maximum(raw.max(axis=1), 246.)
    excess = np.maximum(target.max(axis=1) - knee, 0.)
    target -= (excess**2 / np.maximum(255-knee+excess, 1e-6))[:, None]
    indices = overlap[active] > 0
    # A removed original line is a gap in the samples, not a hole in the fill.
    # Bridge it with nearby reference colors, fading out where support runs out.
    confidence = np.where(valid[region], 1., np.clip(support[region]/.2, 0, 1))
    blend = (coverage[region] * confidence)[:, None]
    corrected[indices] += (np.clip(target, 0, 255) - corrected[indices])*blend


def correct(img, ref, mask, text, sheer, strength, join=False, original=None, overlap=None,
            overlap_color=1., overlap_light=.5):
    active = mask > 0
    if not active.any() or not strength:
        return img
    tone = Tone(text)
    c = img[active].astype(float)
    y, base = luma(c), luma(ref[active])
    f = np.ones_like(y)
    if not sheer:
        # Above the lightest swatch the ramp fades to white. Use the swatch
        # direction for classification so a neutral highlight cannot pass as skin.
        expected = tone.rgb(np.minimum(y, tone.bright))
        u, v = expected[:, 0]-expected[:, 1], expected[:, 2]-expected[:, 1]
        length = np.maximum(np.hypot(u, v), 1)
        chroma = ((c[:, 0]-c[:, 1])*u+(c[:, 2]-c[:, 1])*v)/length
        # Fade in over 5–12 RGB levels of skin-like chroma, including at joins.
        skin = np.clip((chroma-5)/7, 0, 1)
        f = skin * np.clip((chroma/length-.14)*2.4, 0, 1)
        f *= np.clip((y-tone.mid+113)/42, 0, 1)
    # Do not tint neutral fabric, white threads or ink in a tear.
    d = (base-y)[(mask[active] >= 150) & (f > .65)]
    y += np.clip(quant(d), -36, 36) if len(d) else 0
    mapped = tone.rgb(.57*base+.43*y if sheer else y)
    c += (mapped-c)*f[:, None]*(.96 if sheer else .94)*strength
    if join and not sheer:
        contact = _contact(ref, mask, tone)
        if contact is not None:
            box, inside, _, near, _, away = contact
            # Suppress a generated seam next to intact skin. Farther in, keep
            # the generated detail and only steer its low-frequency color.
            edge = np.exp(-np.maximum(near[inside]-1,0)/4.5)
            gate = np.clip((88-near[inside])/38, 0, 1)*np.clip(away[inside]/4, 0, 1)
            guide_rgb = ref[active].astype(np.float32)
            weight = np.zeros(inside.shape,np.float32)
            weight[inside] = f
            residual = np.zeros((*inside.shape,3),np.float32)
            residual[inside] = (guide_rgb-c)*f[:,None]
            mean = cv2.GaussianBlur(residual, (0,0), 6) / np.maximum(
                cv2.GaussianBlur(weight, (0,0), 6)[...,None], .01)
            c += mean[inside]*(strength*.78*gate*f)[:,None]
            c += (guide_rgb-c)*(strength*edge*gate*skin)[:,None]
    if original is not None and overlap is not None:
        _match_overlap(img, original, overlap, tone, strength, active, c, overlap_color, overlap_light)
    img[active] = np.clip(np.rint(c), 0, 255)
    return img
