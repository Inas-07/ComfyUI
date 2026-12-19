"""Optional palette guidance on denoised previews and conservative RGB correction."""
import torch
import torch.nn.functional as F

from .skin import palette

OFF, DURING, AFTER, BOTH = "关闭", "仅采样引导", "仅生成后校色", "采样引导 + 轻校色"
MODES = [BOTH, DURING, AFTER, OFF]


def confidence(rgb, tones):
    """Soft color test, not a semantic segmentation. Inputs are sRGB in [0,1]."""
    r,g,b = rgb.unbind(-1)
    u,v = r-g, g-b
    y = .25*r+.625*g+.125*b
    def ramp(x,a,b):
        return ((x-a)/(b-a)).clamp(0,1)
    # Reject neutral cloth, cool highlights, saturated reds and dark outlines.
    warm = ramp(u,.018,.058)*ramp(u+v,.015,.055)*ramp(v,-.075,-.02)
    warm *= (1-ramp(u,.30,.43))*(1-ramp(v-u*.86,.015,.085))
    warm *= ramp(y,.12,.26)*(1-ramp(y,.94,1.0))
    # Compare against actual swatch chroma at the nearest of three shades.
    a,c = tones[:,0]-tones[:,1],tones[:,1]-tones[:,2]
    deviation = ((u[...,None]-a).square()+(v[...,None]-c).square()).amin(-1).sqrt()
    return warm*(1-ramp(deviation,.07,.21))


def correction(rgb, tones):
    """Shift chroma toward the ramp while retaining local shading."""
    weights=rgb.new_tensor([.25,.625,.125])
    y=rgb@weights
    levels=tones@weights
    chroma=tones-levels[:,None]
    t=((y-levels[0])/(levels[1]-levels[0]).clamp_min(.04)).clamp(0,1)
    u=((y-levels[1])/(levels[2]-levels[1]).clamp_min(.04)).clamp(0,1)
    target=chroma[0]+t[...,None]*(chroma[1]-chroma[0])+u[...,None]*(chroma[2]-chroma[1])
    # Bound brightness movement more tightly than chroma to protect folds/shadows.
    shift=(levels[1]-y).clamp(-.13,.13)*.21
    return (target-(rgb-y[...,None])+shift[...,None]).clamp(-.085,.085)


def region(edit,orange):
    return torch.where(orange>0,0.,edit.float()).clamp(0,1)


def hook_for(fmt, red, tones, strength):
    # ComfyUI's linear latent preview estimates a color at each latent position.
    # Project a small change back into the same latent channels. No second sampler.
    factors=torch.as_tensor(fmt.latent_rgb_factors,dtype=torch.float32,device="cpu")
    bias=getattr(fmt,"latent_rgb_factors_bias",None)
    bias=torch.zeros(3) if bias is None else torch.tensor(bias,dtype=torch.float32)
    inverse=torch.linalg.pinv(factors)
    def adjust(args):
        raw=args["denoised"]
        if raw.ndim not in (4,5) or raw.shape[1]!=factors.shape[0] or (raw.ndim==5 and raw.shape[2]!=1):
            return raw
        x=raw if raw.ndim==4 else raw[:,:,0]
        dev=x.device
        m=F.interpolate(red[:,None].to(dev),size=x.shape[-2:],mode="area")
        # Only intact red cells are eligible; exclude mixed cells along protected edges.
        gate=((m-.85)/.15).clamp(0,1)
        smooth=F.avg_pool2d(x.float(),3,1,1,count_include_pad=False).movedim(1,-1)
        rgb=((smooth@factors.to(dev)+bias.to(dev)+1)*.5).clamp(0,1)
        sw=tones.to(dev)
        weight=confidence(rgb,sw)[:,None]*gate
        delta=(correction(rgb,sw)@inverse.to(dev)).movedim(-1,1)
        # Fade out at high noise, where temporary colors give unreliable cues.
        sigma=args["sigma"].to(dev).float().reshape(-1,1,1,1)
        delta=delta.clamp(-.21,.21)*weight*(strength*.42)/(1+sigma.square())
        return raw+(delta if raw.ndim==4 else delta.unsqueeze(2)).to(raw.dtype)
    return adjust


class RedGuide:
    CATEGORY="立绘 / 蒙版与肤色"
    FUNCTION="run"
    RETURN_TYPES=("MODEL","ATELIER_RED_TONE","STRING")
    RETURN_NAMES=("模型","红区参数","引导状态")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{"模型":("MODEL",),"修改范围":("MASK",),"新皮肤":("MASK",),
                            "回贴位置":("ATELIER_RECT",),"三色值":("STRING",{"forceInput":True}),
                            "模式":(MODES,),"采样强度":("FLOAT",{"default":.4,"min":0.,"max":1.,"step":.05}),
                            "校色强度":("FLOAT",{"default":.45,"min":0.,"max":1.,"step":.05})}}

    def run(self,模型,修改范围,新皮肤,回贴位置,三色值,模式,采样强度,校色强度):
        x,y,w,h=回贴位置[:4]
        red=region(修改范围,新皮肤).detach().cpu()
        local=red[:,y:y+h,x:x+w]
        if 模式==OFF or not 三色值 or not local.any():
            why="已关闭" if 模式==OFF else "缺少绿色参考或记忆肤色" if not 三色值 else "没有单独的红区"
            return 模型,(red,None,0.),"红区未引导 · "+why
        tones=torch.tensor(palette(三色值),dtype=torch.float32)/255
        post=校色强度 if 模式 in (AFTER,BOTH) else 0.
        model=模型
        status=[]
        if 模式 in (DURING,BOTH) and 采样强度>0:
            fmt=模型.get_model_object("latent_format")
            if getattr(fmt,"latent_rgb_factors",None) is not None and not getattr(fmt,"latent_rgb_factors_reshape",None):
                model=模型.clone()
                model.set_model_sampler_post_cfg_function(hook_for(fmt,local,tones,采样强度))
                status.append(f"采样引导 {采样强度:.2f}")
            else:
                status.append("该底模无可用的颜色预览，跳过采样引导")
        if post:
            status.append(f"生成后校色 {post:.2f}")
        return model,(red,tones,post)," · ".join(status) or "强度为 0"


class RedFinish:
    CATEGORY=RedGuide.CATEGORY
    FUNCTION="run"
    RETURN_TYPES=("IMAGE","MASK")
    RETURN_NAMES=("校色结果","红区校色权重")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required":{"待处理":("IMAGE",),"红区参数":("ATELIER_RED_TONE",)}}

    def run(self,待处理,红区参数):
        blank=torch.zeros(待处理.shape[:3],dtype=torch.float32,device="cpu")
        if 红区参数 is None or not 红区参数[2]:
            return 待处理,blank
        red,tones,amount=红区参数
        if tuple(red.shape)!=tuple(blank.shape):
            raise ValueError("红区与回贴图尺寸不匹配。")
        # Work on selected pixels only, leaving the original tensor untouched.
        rgb=待处理.detach().cpu().float()
        inside=red>0
        scores=blank.clone()
        scores[inside]=confidence(rgb[inside],tones)
        local=F.avg_pool2d(scores[:,None],3,1,1,count_include_pad=False)[:,0]
        weight=red*scores*((local-.12)/.48).clamp(0,1)*amount
        selected=weight>0
        if not selected.any():
            return 待处理,blank
        out=rgb.clone()
        out[selected]=(rgb[selected]+correction(rgb[selected],tones)*weight[selected][:,None]).clamp(0,1)
        return out.to(待处理),weight
