import {palette} from "./mask_layers.mjs";

// One bit per painted layer. Stripe widths stay constant in screen pixels,
// including when the same two or three masks coincide exactly.
const colors=palette.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
const members=Array.from({length:8},(_,bits)=>[0,1,2].filter(i=>bits&(1<<i)));
const names=["红色重绘","橙色新皮肤","绿色保护"];

export function stripeLayer(bits,x,y){
  const ids=members[bits];
  if(ids.length<2)return ids[0];
  return ids[Math.floor((x+y)/6)%ids.length];
}

export function describeCoverage(bits,alpha){
  const ids=members[bits];
  if(!ids.length)return "此处没有蒙版";
  const text=ids.map(i=>names[i]).join(" ＋ ");
  if(alpha===0)return text+"　·　透明背景受保护";
  // Match Brush.run: green only protects sufficiently opaque source pixels.
  const valid=alpha<250?bits&3:bits;
  if(bits!==valid&&!valid)return text+"　·　此处透明度过高，不参与取色";
  return ids.length>1?text+"　→　"+names[members[valid].at(-1)]+"优先":text;
}

function overlayFor(g,layers){
  const {width:w,height:h}=g.canvas;
  const screen=Object.assign(document.createElement("canvas"),{width:w,height:h});
  const ctx=screen.getContext("2d",{willReadFrequently:true});
  const transform=g.getTransform(),bits=new Uint8Array(w*h);
  ctx.imageSmoothingEnabled=false;
  ctx.setTransform(transform);
  for(const layer of layers){
    // Project the mask only. Sketch ink, tools and pending selections stay hidden.
    ctx.drawImage(layer.mask,0,0);
    const rgba=ctx.getImageData(0,0,w,h).data;
    for(let i=0;i<bits.length;i++)if(rgba[4*i+3])bits[i]|=1<<layer.index;
    ctx.resetTransform();ctx.clearRect(0,0,w,h);ctx.setTransform(transform);
  }
  const out=ctx.createImageData(w,h),d=out.data;
  for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
    const v=bits[i];
    if(!v)continue;
    const multiple=(v&(v-1))!==0;
    const c=colors[stripeLayer(v,x,y)];
    const j=i*4;
    d[j]=c[0];d[j+1]=c[1];d[j+2]=c[2];d[j+3]=multiple?217:152;
    // Mark thin overlaps even if there isn't room for an entire stripe cycle.
    if(multiple&&((y&&bits[i-w]!==v)||(y<h-1&&bits[i+w]!==v)||
        (x&&bits[i-1]!==v)||(x<w-1&&bits[i+1]!==v))){
      d[j]=d[j+1]=d[j+2]=((x+y)>>2)&1?248:29;d[j+3]=240;
    }
  }
  ctx.putImageData(out,0,0);
  return {screen,transform};
}

export function layerPeek({d,head,layers,current,original,element,restoreTip}){
  const banner=element(head,"div");banner.className="am-inspect";
  head.querySelector("strong").after(banner);
  const label=element(banner,"b"),detail=element(banner,"span");
  const idle=()=>{
    label.textContent="按住 Ctrl + 反引号";
    detail.textContent="查看全部蒙版（Esc 下方的键）";
  };
  idle();
  let active=false,held=false,pointer=null,view=null,pressed=null;
  function position(){
    if(!view||!pointer)return null;
    const {cv}=current().ui,r=cv.getBoundingClientRect(),t=view.transform;
    if(pointer[0]<r.left||pointer[0]>=r.right||pointer[1]<r.top||pointer[1]>=r.bottom)return null;
    return [((pointer[0]-r.left)*cv.width/r.width-t.e)/t.a,((pointer[1]-r.top)*cv.height/r.height-t.f)/t.d];
  }
  function inspect(){
    const [x,y]=(position()||[-1,-1]).map(Math.floor);
    const {w,h}=current();
    if(x<0||y<0||x>=w||y>=h){
      detail.textContent="移到图上查看覆盖图层和优先级";return;
    }
    let bits=0;
    for(const layer of layers){
      const g=layer.mask.getContext("2d",{willReadFrequently:true});
      if(g.getImageData(x,y,1,1).data[3])bits|=1<<layer.index;
    }
    detail.textContent=describeCoverage(bits,original()[(y*w+x)*4+3]);
  }
  function show(){
    if(active||!held||pressed!==null||!d.open)return;
    active=true;d.classList.add("am-peeking");
    label.textContent="只读 · 斜纹表示重叠";
    current().refresh();
  }
  function release(){
    held=false;
    if(!active)return;
    restoreTip(position());
    active=false;view=null;d.classList.remove("am-peeking");idle();
    if(d.open)current().refresh();
  }
  const clean=new AbortController(),opts={capture:true,signal:clean.signal};
  function block(e){e.preventDefault();e.stopImmediatePropagation()}
  const shortcut=e=>e.code==="Backquote"||e.key==="`";
  window.addEventListener("keydown",e=>{
    if(!d.open)return;
    if(shortcut(e)&&e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&!e.isComposing){
      block(e);
      if(!e.repeat){held=true;show()}
    }else if(active){
      block(e);
      if(e.key==="Escape")release();
    }
  },opts);
  window.addEventListener("keyup",e=>{
    if(held&&(shortcut(e)||e.key==="Control"||!e.ctrlKey))release();
  },opts);
  // Let an existing stroke finish before freezing the view. Never let a
  // pointer-down in the preview begin a stroke after the shortcut is released.
  d.addEventListener("pointerdown",e=>{
    if(active){block(e);return}
    if(e.isPrimary)pressed=e.pointerId;
  },opts);
  function pointerEnd(e){
    if(pressed!==e.pointerId)return;
    pressed=null;
    if(held)requestAnimationFrame(show);
  }
  for(const type of ["pointerup","pointercancel","lostpointercapture"])
    window.addEventListener(type,pointerEnd,opts);
  d.addEventListener("pointermove",e=>{
    pointer=[e.clientX,e.clientY];
    if(active){block(e);inspect()}
  },opts);
  d.addEventListener("pointerleave",e=>{
    if(e.target===d){pointer=null;if(active)inspect()}
    if(active)block(e);
  },opts);
  for(const type of ["click","dblclick","contextmenu","wheel","beforeinput","cancel"])
    d.addEventListener(type,e=>{if(active)block(e)},opts);
  const reset=()=>{pressed=null;pointer=null;release()};
  window.addEventListener("blur",reset,opts);
  document.addEventListener("visibilitychange",reset,opts);
  d.addEventListener("close",()=>{clean.abort();reset()},{once:true});
  return {
    get active(){return active},
    draw(g){
      view=overlayFor(g,layers);
      g.save();g.resetTransform();g.drawImage(view.screen,0,0);g.restore();
      inspect();
    }
  };
}
