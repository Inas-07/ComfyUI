import {drawCord} from "./cord.mjs";
import {necktie} from "./tie.mjs";
import {readPalette} from "./skin.mjs";
import {suggestSamples,formatPalette,validTones} from "./skin_match.mjs";

export const roles=["edit","skin","ref"];
export const standalone={AtelierRedMask:"edit",AtelierOrangeMask:"skin",AtelierGreenMask:"ref"};
export const scopeFor=type=>type==="AtelierLayerBrush"?"extraction_masks":standalone[type]?"single_"+standalone[type]:"masks";
export const palette=["#ff435c","#ffa822","#06bc91","#608dff"];
const canvas=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
const ctx=c=>c.getContext("2d",{willReadFrequently:true});

// v1 baked orange into red. Removing its duplicate footprint preserves the old union.
export function splitPixel(r,g,b,version){
  return [version!==2&&g&&r<=g?0:r,g,b];
}

export function stamp(layer,mask,x,y,op,color){
  const g=ctx(layer);
  if(op==="replace")g.clearRect(0,0,layer.width,layer.height);
  g.save();
  if(op==="remove"){
    g.globalCompositeOperation="destination-out";g.drawImage(mask,x,y);
  }else{
    const c=canvas(mask.width,mask.height),p=ctx(c);
    p.drawImage(mask,0,0);p.globalCompositeOperation="source-in";
    p.fillStyle=color;p.fillRect(0,0,c.width,c.height);
    g.drawImage(c,x,y);
  }
  g.restore();
}

// A miss must not consume an undo step or switch a remembered palette to manual.
// Read only the common rectangle, in strips to bound memory on large originals.
export function overlaps(layer,{mask,x,y}){
  const left=Math.max(0,x),top=Math.max(0,y),bottom=Math.min(layer.height,y+mask.height);
  const width=Math.min(layer.width,x+mask.width)-left;
  if(width<=0||top>=bottom)return false;
  const src=ctx(mask),dst=ctx(layer);
  for(let row=top;row<bottom;row+=128){
    const height=Math.min(128,bottom-row);
    const a=src.getImageData(left-x,row-y,width,height).data;
    const b=dst.getImageData(left,row,width,height).data;
    for(let i=3;i<a.length;i+=4)if(a[i]&&b[i])return true;
  }
  return false;
}

// A layer owns its raster, its initial snapshot and its own undo/redo journal.
// No selection operation gets a reference to either sibling's drawing context.
export class MaskLayer{
  constructor(w,h,index,title,hint){
    Object.assign(this,{w,h,index,title,hint,role:roles[index],color:palette[index]});
    this.mask=canvas(w,h);this.history=[];this.future=[];this.size=index===2?12:16;
    this.tools=["画笔","橡皮","矩形","椭圆","多边形","智能选区","磁力套索","移动"];
  }
  load(data,version){
    const g=ctx(this.mask);
    g.fillStyle=this.color;g.fillRect(0,0,this.w,this.h);
    const dst=g.getImageData(0,0,this.w,this.h);
    for(let i=0;i<data.length;i+=4){
      dst.data[i+3]=this.index===0?splitPixel(data[i],data[i+1],data[i+2],version)[0]:data[i+this.index];
    }
    g.putImageData(dst,0,0);
  }
  freeze(){
    this.initial=canvas(this.w,this.h);ctx(this.initial).drawImage(this.mask,0,0);
  }
  reset(){
    const g=ctx(this.mask);g.clearRect(0,0,this.w,this.h);
    if(this.initial)g.drawImage(this.initial,0,0);
  }
  brush(c,s,color){
    const g=ctx(c);g.save();
    if(s.kind==="橡皮")g.globalCompositeOperation="destination-out";
    g.lineCap=g.lineJoin="round";g.lineWidth=s.size;g.strokeStyle=color;
    g.beginPath();g.moveTo(...s.pts[0]);for(const p of s.pts)g.lineTo(...p);g.stroke();g.restore();
  }
  render(s){
    if(s.kind==="clear")ctx(this.mask).clearRect(0,0,this.w,this.h);
    else if(s.kind==="智能")stamp(this.mask,s.mask,s.x,s.y,s.op,this.color);
    else this.brush(this.mask,s,this.color);
  }
  replay(){this.reset();for(const s of this.history)this.render(s)}
  applySelection(s){
    if(s.op==="remove"&&!overlaps(this.mask,s)&&!(this.ink&&overlaps(this.ink,s)))return false;
    this.add(s);
    return true;
  }
  add(s){this.history.push(s);this.future=[];this.render(s)}
  undo(){if(this.history.length){this.future.push(this.history.pop());this.replay()}}
  redo(){if(this.future.length){const s=this.future.pop();this.history.push(s);this.render(s)}}
  draw(g){g.globalAlpha=.56;g.drawImage(this.mask,0,0);g.globalAlpha=1}
}

export class RedMask extends MaskLayer{
  constructor(w,h){
    super(w,h,0,"红色 · 局部重绘","普通修改、配饰、草图。生成时可参考绿色肤色。");
    this.ink=canvas(w,h);this.tools.splice(-1,0,"草图","领带","绳索");
  }
  freeze(){super.freeze();this.initialInk=canvas(this.w,this.h);ctx(this.initialInk).drawImage(this.ink,0,0)}
  reset(){
    super.reset();const g=ctx(this.ink);g.clearRect(0,0,this.w,this.h);
    if(this.initialInk)g.drawImage(this.initialInk,0,0);
  }
  render(s){
    if(s.kind==="领带"){necktie(s,this.mask,this.ink);return}
    if(s.kind==="绳索"){drawCord(this.mask,this.ink,s.pts,s.size,s.color);return}
    if(s.kind==="clear"||s.op==="replace")ctx(this.ink).clearRect(0,0,this.w,this.h);
    if(s.kind==="草图"||s.kind==="橡皮")this.brush(this.ink,s,s.color);
    if(s.op==="remove")stamp(this.ink,s.mask,s.x,s.y,"remove",this.color);
    super.render(s);
  }
  task(base){
    const last=this.history.findLastIndex(s=>s.kind==="clear"||s.op==="replace");
    if(last<0&&base)return base;
    const actions=this.history.slice(last+1);
    return actions.some(s=>s.kind==="领带")?"tie":actions.some(s=>s.kind==="绳索")?"wrap":"";
  }
  draw(g){super.draw(g);g.drawImage(this.ink,0,0)}
}

export class OrangeMask extends MaskLayer{
  constructor(w,h){
    super(w,h,1,"橙色 · 新皮肤","明确补画皮肤的位置。直接涂橙色，不用再涂红色。");
  }
}

export class GreenMask extends MaskLayer{
  constructor(w,h){
    super(w,h,2,"绿色 · 取色保护","在原图皮肤上取色，避开高光、衣物和轮廓线。");
    this.source="manual";this.tones="";this.allowOverlap=false;
  }
  freeze(){super.freeze();this.originalSource=this.source;this.originalTones=this.tones}
  reset(){super.reset();this.source=this.originalSource||"manual";this.tones=this.originalTones||""}
  render(s){
    if(s.kind==="memory"){this.source="saved";this.tones=s.tones;return}
    if(s.kind==="auto"){
      const g=ctx(this.mask);g.clearRect(0,0,this.w,this.h);g.fillStyle=this.color;
      for(const {x,y} of s.samples)g.fillRect(x,y,s.step,s.step);
      this.source="auto";this.tones=s.tones;return;
    }
    this.source="manual";this.tones="";super.render(s);
  }
  sample(pixels,red,orange){
    const g=ctx(canvas(this.w,this.h));
    if(!this.allowOverlap){
      for(const layer of [red,orange])if(layer)g.drawImage(layer.mask,0,0);
    }
    const result=suggestSamples(pixels,this.w,this.h,g.getImageData(0,0,this.w,this.h).data);
    if(!result)throw Error("未找到可靠的肤色。请在绿色层手动涂抹手部或脸部。");
    this.add({kind:"auto",samples:result.samples,step:result.step,tones:formatPalette(result.tones)});
  }
  measure(pixels){
    if(this.source==="saved"&&validTones(this.tones))return this.tones;
    const d=ctx(this.mask).getImageData(0,0,this.w,this.h).data;
    const selection=new Uint8Array(this.w*this.h);
    let found=false;
    for(let i=0;i<selection.length;i++){
      selection[i]=d[4*i+3];found ||= selection[i]>0;
    }
    return found?formatPalette(readPalette(pixels,selection)):"";
  }
}
