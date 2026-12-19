"""Directional garment edits. Each method shares the same crop, alpha and seed plan."""
import hashlib
import json
import math

import cv2
import numpy as np
import torch
import nodes

from .edges import detect
from .retouch import Base, Brush, Loader, ILV5, ROOT, FREE, blend, byte, inp, mask8, multi, tensor
from .seed_batch import BatchDecode, BatchSampler, SeedList

EXAMPLE = "白袖示例"
PROMPT, SKETCH, LINE, SOFT, WARP = METHODS = (
    "提示词", "蒙版与草图", "Lineart Anime", "SoftEdge HED", "局部变形"
)
COMPARE = "五种对照"
NAMES = dict(zip(METHODS, ["prompt", "sketch", "lineart", "softedge", "warp"]))
CONTROL = {LINE: "noob-sdxl-controlnet-lineart_anime.fp16.safetensors",
           SOFT: "noob-sdxl-controlnet-softedge_hed.fp16.safetensors"}


def bounded(value, low, high, step):
    return ("FLOAT", {"default": value, "min": low, "max": high, "step": step})


def move_list(values, w, h):
    if not isinstance(values, list) or len(values) > 160:
        raise ValueError("单次最多 160 次局部推移，请分次编辑。")
    for v in values:
        if not isinstance(v, list) or len(v) != 5 or not all(type(t) in (float, int) and math.isfinite(t) for t in v):
            raise ValueError("无效的局部推移记录。")
        a, b, c, d, r = v
        if not (0 <= a <= w and 0 <= c <= w and 0 <= b <= h and 0 <= d <= h and 1 <= r <= 512):
            raise ValueError("推移坐标超出本图。")
    return values


def warp(rgb, moves, factor=1.0):
    # A compact, smooth radial displacement. Work in source pixels and resample
    # each local patch from the previous pass so overlapping drags compose.
    out = rgb.copy()
    h, w = rgb.shape[:2]
    for ax, ay, bx, by, rad in moves:
        x, y = max(0, math.floor(bx-rad)), max(0, math.floor(by-rad))
        r, b = min(w, math.ceil(bx+rad)), min(h, math.ceil(by+rad))
        yy, xx = np.mgrid[y:b,x:r].astype(np.float32)
        falloff = np.maximum(0, 1-((xx-bx)**2+(yy-by)**2)/(rad**2))**2
        field = falloff * factor
        out[y:b,x:r] = cv2.remap(out, xx+(ax-bx)*field, yy+(ay-by)*field,
                                 cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return out


class FoldCanvas(Base):
    @classmethod
    def INPUT_TYPES(cls):
        t = inp(原图="IMAGE", 透明遮罩="MASK", 方案=[EXAMPLE, FREE], 笔迹=multi())
        t["hidden"] = {"graph": "PROMPT", "uid": "UNIQUE_ID"}
        return t

    RETURN_TYPES = ("MASK", "ATELIER_FOLD", "IMAGE")
    RETURN_NAMES = ("修改范围", "草图与推移", "选区预览")

    def run(self, 原图, 透明遮罩, 方案, 笔迹="", graph=None, uid=None):
        h, w = 原图.shape[1:3]
        if 方案 == EXAMPLE:
            demo = json.loads((ROOT/"web"/"fold_example.json").read_text(encoding="utf8"))
            rgb = byte(原图)
            if hashlib.sha256(rgb.tobytes()).hexdigest() != "dea6c3ccb1754e909209d0dc0af0ad68bc265c012eb4cfd7adfad35fa337ff5f":
                raise ValueError("白袖示例只匹配原始立绘。请在 02 画选区并点应用。")
            m = np.zeros((h,w), np.uint8)
            cv2.fillPoly(m, [np.array(demo["mask"], np.int32)], 255)
            ink = np.zeros((h,w,4), np.uint8)
            for path in demo["lines"]:
                cv2.polylines(ink,[np.array(path,np.int32)],False,(111,107,134,255),2,cv2.LINE_AA)
            ink[ink[:,:,3]>0,:3] = [111,107,134]
            viz = rgb.copy()
            viz[m>0] = .55*viz[m>0]+.45*np.array([255,55,79])
            blend(viz,ink[:,:,:3],ink[:,:,3])
            return tensor(m), (ink, demo["moves"]), tensor(viz)
        edit, _, _, (ink,_), _, preview, *_ = Brush().run(原图,透明遮罩,FREE,笔迹,graph=graph,uid=uid)
        moves = move_list(json.loads(笔迹).get("moves",[]),w,h)
        return edit, (ink, moves), preview


class FabricModel(Loader):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(模型=["WAI Illustrious v17", "NoobAI XL 1.1", ILV5])

    RETURN_TYPES = (*Loader.RETURN_TYPES,"STRING")
    RETURN_NAMES = ("MODEL","CLIP","VAE","模型名")

    def run(self, 模型):
        return (*super().run(模型), 模型)


class FoldGuide(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE", 透明遮罩="MASK", 修改范围="MASK", 草图与推移="ATELIER_FOLD",
                   方法=[*METHODS, COMPARE], 局部分辨率=("INT",{"default":768,"min":512,"max":1216,"step":64}),
                   淡化旧褶=bounded(.45,0.,1.,.05), 草图浓度=bounded(.6,0.,1.,.05),
                   变形强度=bounded(1.,0.,1.5,.05), 内羽化=bounded(3.,0.,32.,.5))

    RETURN_TYPES = ("IMAGE","MASK","IMAGE","STRING","ATELIER_REGION")
    RETURN_NAMES = ("初始局部","采样遮罩","引导预览","方法名","回贴范围")
    OUTPUT_IS_LIST = (True,True,True,True,False)

    def run(self, 原图, 透明遮罩, 修改范围, 草图与推移, 方法, 局部分辨率, 淡化旧褶, 草图浓度, 变形强度, 内羽化):
        rgb=byte(原图)
        h,w=rgb.shape[:2]
        ink,moves=草图与推移
        alpha=255-mask8(透明遮罩,rgb.shape)
        edit=np.minimum(byte(修改范围),alpha)
        x,y,a,b=cv2.boundingRect((edit>=128).astype(np.uint8))
        if min(a,b)<2:
            raise ValueError("请先用红色画出有效衣料范围。")
        span=max(a,b)
        side=min(max(w,h),span+max(112,min(384,round(span*.8))))
        left=max(0,min(w-side,x+(a-side)//2))
        top=max(0,min(h-side,y+(b-side)//2))
        region=np.s_[top:top+side,left:left+side]
        source=rgb[region].copy()
        mask=edit[region]
        rh,rw=mask.shape
        ratios=局部分辨率/max(rh,rw)
        dims=tuple(max(64,round(v*ratios/64)*64) for v in (rw,rh))
        def resize(img):
            return cv2.resize(img,dims,interpolation=cv2.INTER_LINEAR)
        weights=mask.astype(np.float32)/255
        if 内羽化:
            distance=cv2.distanceTransform((mask>0).astype(np.uint8),cv2.DIST_L2,5)
            weights*=np.clip(distance/内羽化,0,1)
        blend(source,np.full_like(source,222),255-alpha[region])
        original=resize(source)
        # Smooth away the old creases only inside the mask. Never inpaint the
        # untouched background or use a different mask for another method.
        base=source.copy()
        smooth=cv2.GaussianBlur(source,(0,0),max(2,span*.05))
        blend(base,smooth,np.rint(淡化旧褶*mask).astype(np.uint8))
        base=resize(base)
        initial=base.copy()
        lines=np.zeros(base.shape[:2],np.uint8)
        if ink is not None:
            local=ink[region]
            lines=resize(np.minimum(mask,local[:,:,3]))
            blend(initial,resize(local[:,:,:3]),np.rint(lines*草图浓度).astype(np.uint8))
        methods=list(METHODS) if 方法==COMPARE else [方法]
        if SKETCH in methods and not lines.any():
            raise ValueError("草图方式需要在 02 的红色范围内画普通草图线。")
        if WARP in methods and not moves:
            raise ValueError("局部变形需要在 02 选择「推移」并拖动布料。")
        noise=cv2.GaussianBlur(resize(mask),(0,0),2)
        gate=resize(mask).astype(np.float32)/255
        patches,previews=[],[]
        for mode in methods:
            patch=base
            hint=None
            if mode==SKETCH:
                patch=initial
            elif mode==WARP:
                warped=warp(rgb,moves,变形强度)[region]
                moved=source.copy()
                blend(moved,warped,mask)
                patch=resize(moved)
            elif mode in CONTROL:
                # New strokes replace old edges within the ROI; without strokes,
                # retain the detected edges as a structure-preserving guide.
                edge=detect(original,mode==LINE)
                if lines.any():
                    sigma=.85 if mode==LINE else 3.0
                    imposed=cv2.GaussianBlur(lines.astype(np.float32)/255,(0,0),sigma)
                    if mode==SOFT:
                        imposed*=.82
                    edge=edge*(1-gate)+imposed*gate
                hint=np.repeat(np.clip(edge*255,0,255).astype(np.uint8)[:,:,None],3,axis=2)
            patches.append(tensor(patch))
            previews.append(tensor(patch if hint is None else hint))
        return patches,[tensor(noise)]*len(methods),previews,methods,(left,top,weights,len(methods))


class FoldControl(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(正向="CONDITIONING",负向="CONDITIONING",引导图="IMAGE",方法名="STRING",
                   线稿强度=bounded(.74,0.,2.,.05),柔边强度=bounded(.8,0.,2.,.05),
                   结束比例=bounded(.92,0.,1.,.01))

    RETURN_TYPES=("CONDITIONING","CONDITIONING")
    RETURN_NAMES=("正向","负向")

    def run(self, 正向,负向,引导图,方法名,线稿强度,柔边强度,结束比例):
        if 方法名 not in CONTROL:
            return 正向,负向
        strength=线稿强度 if 方法名==LINE else 柔边强度
        if not strength or not 结束比例:
            return 正向,负向
        control=nodes.ControlNetLoader().load_controlnet(CONTROL[方法名])[0]
        return nodes.ControlNetApplyAdvanced().apply_controlnet(正向,负向,control,引导图,strength,0.,结束比例)


class FoldComposite(Base):
    @classmethod
    def INPUT_TYPES(cls):
        return inp(原图="IMAGE",透明遮罩="MASK",局部="IMAGE",回贴范围="ATELIER_REGION",方法名="STRING")

    RETURN_TYPES=("IMAGE","IMAGE")
    RETURN_NAMES=("透明成品","局部对照")

    def run(self,原图,透明遮罩,局部,回贴范围,方法名):
        src=byte(原图)
        alpha=255-mask8(透明遮罩,src.shape)
        x,y,weight,method_count=回贴范围
        h,w=weight.shape
        original=src[y:y+h,x:x+w]
        if len(局部)*src.shape[0]*src.shape[1]*method_count>220_000_000:
            raise ValueError("这批成品总像素过多，请减少种子总数或单独运行一种方法。")
        full=torch.empty((len(局部),*src.shape[:2],4),dtype=torch.float32,device="cpu")
        previews=[]
        for i,local in enumerate(局部):
            modified=cv2.resize(byte(local[None]),(w,h),interpolation=cv2.INTER_AREA)
            result=original.copy()
            blend(result,modified,np.rint(weight*255).astype(np.uint8))
            rgb=src.copy()
            rgb[y:y+h,x:x+w]=result
            full[i]=tensor(np.dstack((rgb,alpha)))[0]
            j=np.hstack((original,result))
            scale=384/max(w,h)
            previews.append(tensor(cv2.resize(j,(max(2,round(2*w*scale)),max(1,round(h*scale))),
                                                 interpolation=cv2.INTER_LINEAR)))
        return full,torch.cat(previews)


class Exchange(nodes.SaveImage):
    CATEGORY = SeedList.CATEGORY
    FUNCTION = "save_images"
    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # Every queued job produces its own files even if upstream tensors are cached.
        return float("nan")


    @classmethod
    def INPUT_TYPES(cls):
        t=super().INPUT_TYPES()
        t["required"]["filename_prefix"]=("STRING",{"default":"Character_Atelier/Exchange"})
        t["optional"]={"批量计划":("ATELIER_SEEDS",),"方法名":("STRING",{"forceInput":True})}
        return t

    def save_images(self,images,filename_prefix,批量计划=None,方法名=None,prompt=None,extra_pnginfo=None):
        if 批量计划 and len(批量计划)!=len(images):
            raise ValueError("图片数量与种子计划不一致。")
        saved=[]
        for i,image in enumerate(images):
            suffix="_"+NAMES.get(方法名,"image")
            if 批量计划:
                suffix+=f"_{批量计划[i]}"
            info=super().save_images(image[None],filename_prefix+suffix)["ui"]["images"][0]
            saved.append(info)
        from .version_routes import record_result
        result = {"images": saved}
        if 批量计划:
            result["atelier_seeds"] = [", ".join(map(str, 批量计划))]
        return record_result({"ui": result})


NODES = [(SeedList,"多种子计划"),(BatchSampler,"种子批量采样"),(BatchDecode,"逐张解码"),
         (Exchange,"保存与跨工作流传图"),
         (FoldCanvas,"衣物选区与推移"),(FabricModel,"褶皱绘图模型"),(FoldGuide,"衣物局部引导"),
         (FoldControl,"线稿与柔边控制"),(FoldComposite,"锁定原画批量回贴")]
