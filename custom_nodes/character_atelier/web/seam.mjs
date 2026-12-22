import {MaskLayer} from "./mask_layers.mjs";

const ctx=c=>c.getContext("2d",{willReadFrequently:true});

// Mirror B02's bridge_painted_edges for the blue preview without modifying
// either raw drawing layer. Read the original anchors, never a repaired pixel.
export function bridgePaintedEdges(red,orange,width,height){
  const tags=new Uint8Array(red.length);
  for(let i=0;i<tags.length;i++){
    const value=Math.max(red[i],orange[i]);
    tags[i]=!value?0:value<192?3:orange[i]?2:1;
  }
  const directions=[[1,0],[0,1],[1,1],[-1,1]];
  for(let i=0;i<tags.length;i++){
    if(tags[i]!==3)continue;
    const x=i%width,y=Math.floor(i/width);
    for(const [dx,dy] of directions){
      const at=k=>{
        const px=x+k*dx,py=y+k*dy;
        return px<0||px>=width||py<0||py>=height?0:tags[py*width+px];
      };
      let left=1,right=1;
      while(left<3&&at(-left)===3)left++;
      while(right<3&&at(right)===3)right++;
      const a=at(-left),b=at(right);
      if(left+right<=4&&((a===1&&b===2)||(a===2&&b===1))){
        if(orange[i])orange[i]=255;else red[i]=255;
        break;
      }
    }
  }
}

// Same 5x5 chamfer costs as cv2.DIST_L2 with maskSize=5 in B02.
// Only the red selection plus the chosen search radius needs to be scanned.
export function outerAlpha(width,height,allowed,skin,radius,fade){
  const stride=width+4,d=new Float32Array(stride*(height+4));
  d.fill(Infinity);
  for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i++)
    if(skin[i]>=128)d[(y+2)*stride+x+2]=0;
  for(const step of [1,-1]){
    const row=step*stride;
    for(let y=0;y<height;y++){
      let p=step>0?(y+2)*stride+2:(height+1-y)*stride+width+1;
      for(let x=0;x<width;x++,p+=step){
        if(!d[p])continue;
        d[p]=Math.min(d[p],1+Math.min(d[p-step],d[p-row]),
          1.4+Math.min(d[p-row-1],d[p-row+1]),
          2.1969+Math.min(d[p-row-2],d[p-row+2],d[p-2*row-1],d[p-2*row+1]));
      }
    }
  }
  const result=new Uint8ClampedArray(width*height);
  for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i++){
    if(!allowed[i]||skin[i])continue;
    const depth=d[(y+2)*stride+x+2];
    const u=fade?Math.min(1,Math.max(0,(radius+.5-depth)/Math.min(radius,fade))):+(depth<=radius);
    result[i]=allowed[i]*u*u*(3-2*u);
  }
  return result;
}

export class SeamMask extends MaskLayer{
  constructor(w,h,red,orange,green,original,options={}){
    super(w,h,3,"蓝色 · 衔接区","只修改衔接引导，不扩大重绘范围。");
    Object.assign(this,{role:"seam",red,orange,green,original});
    this.initialSettings={width:options.width??18,fade:options.fade??2,manual:!orange||!!options.mask};
    Object.assign(this,this.initialSettings);
    this.size=10;
  }
  // The first three masks keep their original packed RGB format. Store only
  // an explicit edit; an untouched dynamic band follows its source masks.
  serialize(){
    const value={width:this.width,fade:this.fade};
    if(this.manual)value.mask=this.mask.toDataURL().split(",")[1];
    return value;
  }
  refreshSources(){
    const {w,h,red,orange,green}=this;
    const [bx,by,bw,bh]=red.box||[0,0,0,0];
    const pad=this.width+3;
    const x=Math.max(0,Math.floor(bx-pad)),y=Math.max(0,Math.floor(by-pad));
    const width=Math.min(w,Math.ceil(bx+bw+pad))-x,height=Math.min(h,Math.ceil(by+bh+pad))-y;
    const rgba=this.original();
    const read=layer=>ctx(layer.mask).getImageData(x,y,width,height).data;
    const r=read(red),o=orange&&read(orange),g=green.allowOverlap?null:read(green);
    const allowed=new Uint8Array(width*height),skin=new Uint8Array(width*height);
    for(let j=0,i=0;j<height;j++)for(let k=0;k<width;k++,i++){
      const a=rgba[4*((y+j)*w+x+k)+3],p=4*i+3;
      if(!a||(g&&(!orange||a>=250)&&g[p]))continue;
      if(o)skin[i]=o[p];
      allowed[i]=r[p];
    }
    if(orange){
      bridgePaintedEdges(allowed,skin,width,height);
      for(let i=0;i<allowed.length;i++)if(skin[i])allowed[i]=0;
    }
    this.region={x,y,width,height,allowed,skin};
    if(this.manual){
      // Reproject from the journal so undoing a red/green change restores
      // temporarily excluded manual paint, without recomputing its base.
      if(this.initial)this.replay();
      this.clip();
    }else{
      this.derive();
      const last=this.history.at(-1);
      if(last?.kind==="derive"){
        last.snapshot=ctx(this.mask).getImageData(x,y,width,height);
        last.x=x;last.y=y;
      }else if(this.initial){
        const g=ctx(this.initial);g.clearRect(0,0,w,h);g.drawImage(this.mask,0,0);
      }
    }
  }
  clip(){
    const {x,y,width,height,allowed}=this.region;
    const g=ctx(this.mask),dst=g.getImageData(x,y,width,height);
    for(let i=0;i<allowed.length;i++){
      const p=4*i+3;
      dst.data[p]=this.orange?Math.min(allowed[i],dst.data[p]):dst.data[p]>=128&&allowed[i]?255:0;
    }
    g.clearRect(0,0,this.w,this.h);
    g.putImageData(dst,x,y);
  }
  derive(){
    const {x,y,width,height,allowed,skin}=this.region;
    const a=outerAlpha(width,height,allowed,skin,this.width,this.fade);
    const g=ctx(this.mask);
    g.clearRect(0,0,this.w,this.h);
    g.fillStyle=this.color;g.fillRect(x,y,width,height);
    const out=g.getImageData(x,y,width,height);
    for(let i=0;i<a.length;i++)out.data[i*4+3]=a[i];
    g.putImageData(out,x,y);
  }
  reset(){
    super.reset();Object.assign(this,this.initialSettings);
  }
  render(s){
    if(s.kind==="derive"){
      this.width=s.width;this.fade=s.fade;this.manual=false;
      if(!s.snapshot)this.refreshSources();
      else{
        const g=ctx(this.mask);g.clearRect(0,0,this.w,this.h);
        g.putImageData(s.snapshot,s.x,s.y);
      }
      return;
    }
    this.manual=true;
    super.render(s);
  }
}
