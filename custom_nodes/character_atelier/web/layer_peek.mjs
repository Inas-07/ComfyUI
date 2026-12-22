import {palette} from "./mask_layers.mjs";

// One bit per painted layer. Stripe widths stay constant in screen pixels,
// including when several masks coincide exactly.
const colors=palette.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
const members=Array.from({length:1<<colors.length},(_,bits)=>colors.map((_,i)=>i).filter(i=>bits&(1<<i)));

export function stripeLayer(bits,x,y){
  const ids=members[bits];
  if(ids.length<2)return ids[0];
  return ids[Math.floor((x+y)/6)%ids.length];
}

// The outline at a pixel also depends on its four neighbors. Repaint that
// extra ring after an edit, including pixels that have just become empty.
export function paintCoverage(bits,d,w,h,[left,top,right,bottom]){
  const x0=Math.max(0,left-1),x1=Math.min(w,right+1);
  const y0=Math.max(0,top-1),y1=Math.min(h,bottom+1);
  for(let y=y0;y<y1;y++)for(let x=x0,i=y*w+x0;x<x1;x++,i++){
    const v=bits[i],j=i*4;
    if(!v){d[j]=d[j+1]=d[j+2]=d[j+3]=0;continue}
    const multiple=(v&(v-1))!==0;
    const c=colors[stripeLayer(v,x,y)];
    d[j]=c[0];d[j+1]=c[1];d[j+2]=c[2];d[j+3]=multiple?217:152;
    if(multiple&&((y&&bits[i-w]!==v)||(y<h-1&&bits[i+w]!==v)||
        (x&&bits[i-1]!==v)||(x<w-1&&bits[i+1]!==v))){
      d[j]=d[j+1]=d[j+2]=((x+y)>>2)&1?248:29;d[j+3]=240;
    }
  }
  return [x0,y0,x1-x0,y1-y0];
}

function surface(w,h){
  const canvas=Object.assign(document.createElement("canvas"),{width:w,height:h});
  return canvas.getContext("2d",{willReadFrequently:true});
}

// Cache the projected masks only while the overlay is enabled. Moving the
// cursor reuses the result. Brush samples in the same frame share one update.
function liveOverlay(w,h,layers){
  const scratch=surface(w,h),screen=surface(w,h);
  const bits=new Uint8Array(w*h),out=screen.createImageData(w,h);
  scratch.imageSmoothingEnabled=false;
  let transform,hidden,rect=null,changed=0;

  function invalidate(layer,segment){
    if(!transform)return;
    let x0=0,y0=0,x1=w,y1=h;
    if(segment){
      const [[a,b],[c,d]]=segment.pts,r=segment.size/2+2;
      const {a:k,e:x,f:y}=transform;
      x0=Math.max(0,Math.floor(x+k*(Math.min(a,c)-r)));
      y0=Math.max(0,Math.floor(y+k*(Math.min(b,d)-r)));
      x1=Math.min(w,Math.ceil(x+k*(Math.max(a,c)+r)));
      y1=Math.min(h,Math.ceil(y+k*(Math.max(b,d)+r)));
      if(x0>=x1||y0>=y1)return;
    }
    changed|=1<<layer.index;
    rect=rect?[Math.min(rect[0],x0),Math.min(rect[1],y0),Math.max(rect[2],x1),Math.max(rect[3],y1)]:
      [x0,y0,x1,y1];
  }

  function update(){
    const [x,y,right,bottom]=rect,width=right-x,height=bottom-y;
    for(const layer of layers){
      const flag=1<<layer.index;
      if(!(changed&flag)||layer===hidden)continue;
      scratch.clearRect(x,y,width,height);
      scratch.save();
      scratch.beginPath();scratch.rect(x,y,width,height);scratch.clip();
      scratch.setTransform(transform);scratch.drawImage(layer.mask,0,0);
      scratch.restore();
      const rgba=scratch.getImageData(x,y,width,height).data;
      for(let row=y,j=3;row<bottom;row++){
        const end=row*w+right;
        for(let i=row*w+x;i<end;i++,j+=4)bits[i]=(bits[i]&~flag)|(rgba[j]?flag:0);
      }
    }
    const area=paintCoverage(bits,out.data,w,h,rect);
    screen.putImageData(out,0,0,...area);
    rect=null;changed=0;
  }

  function draw(g,omit){
    const t=g.getTransform();
    if(!transform||transform.a!==t.a||transform.e!==t.e||transform.f!==t.f||hidden!==omit){
      transform=t;hidden=omit;bits.fill(0);
      for(const layer of layers)invalidate(layer);
    }
    if(rect)update();
    g.save();g.resetTransform();g.drawImage(screen.canvas,0,0);g.restore();
  }
  return {w,h,invalidate,draw};
}

export function layerPeek({d,head,layers,loadLayers,refresh,element}){
  element(d,"style",`
.ca-native .am-inspect{display:flex;gap:9px;align-items:center;min-width:0;flex:1;margin:0 10px;font-size:13px;white-space:nowrap;color:#bfcede}
.ca-native .am-inspect b{padding:3px 8px;border:1px solid #4a596b;border-radius:5px;background:#252e3a;color:#e4eef9}
.ca-native .am-inspect span{overflow:hidden;text-overflow:ellipsis}
.ca-native.am-peeking .am-inspect b{color:#a0f6fb;border-color:#378e9a;background:#163b44}
.ca-native.am-peeking .am-inspect span{color:#fff;font-weight:bold}`);
  const banner=element(head,"div");banner.className="am-inspect";
  head.querySelector("strong").after(banner);
  element(banner,"b","Ctrl + 反引号");
  const idle=loadLayers?"切换 B02 蒙版（Esc 下方的键）":"切换叠加编辑（Esc 下方的键）";
  const hint=element(banner,"span",idle);
  let active=false,loading=false,views=[];
  const shortcut=e=>e.code==="Backquote"||e.key==="`";
  async function setActive(next){
    if(active===next)return;
    active=next;
    if(!active)views=[];
    d.classList.toggle("am-peeking",active);
    // E06 only needs a read-only snapshot, decoded on first use.
    if(active&&!layers){
      hint.textContent="正在读取 B02 蒙版…";
      if(loading)return;
      loading=true;
      try{layers=await loadLayers()}
      catch(error){
        if(!active||!d.open)return;
        active=false;
        d.classList.remove("am-peeking");
        hint.textContent=error instanceof SyntaxError||error instanceof DOMException?
          "B02 蒙版读取失败，请检查选区。":error.message;
        return;
      }finally{loading=false}
      if(!active||!d.open)return;
    }
    hint.textContent=!active?idle:loadLayers?"B02 蒙版 · 再按一次隐藏":"叠加编辑 · 只修改当前层 · 再按一次返回本层";
    if(d.open)refresh();
  }
  function toggle(e){
    if(!d.open||!shortcut(e)||!e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)setActive(!active);
  }
  window.addEventListener("keydown",toggle,true);
  d.addEventListener("close",()=>{
    window.removeEventListener("keydown",toggle,true);
    setActive(false);
  },{once:true});
  return {
    get active(){return active},
    invalidate(layer,segment){for(const view of views)view.invalidate(layer,segment)},
    draw(g,omit,side=0){
      if(!active||!layers)return;
      const {width,height}=g.canvas;
      // In paired comparisons each clipped half has a different translation.
      const view=views[side];
      if(!view||width!==view.w||height!==view.h)views[side]=liveOverlay(width,height,layers);
      views[side].draw(g,omit);
    }
  };
}
