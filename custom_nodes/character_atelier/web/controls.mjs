import {drawCord} from "./cord.mjs";
import {necktie} from "./tie.mjs";
import {readPalette} from "./skin.mjs";
import {formatPalette,validTones,suggestSamples,skinPanel,memoryKey} from "./skin_match.mjs";
import {smartPicker,paintSelection,preview,png} from "./selection.mjs";
import {captionControls,encodeOptions} from "./caption.mjs";
import {maskStore,restoreMask} from "./mask_store.mjs";
import {displacement,warpEditor,sleeveDemo} from "./warp.mjs";
import {exchangeControls,seedControls} from "./exchange.mjs";

const widget=(n,k)=>n?.widgets?.find(w=>w.name===k);
const value=(n,k)=>widget(n,k)?.value;
function set(n,k,v) {
  const w=widget(n,k);
  if(!w)return;
  w.value=v;
  w.callback?.(v);
  n.graph?.change();
  n.setDirtyCanvas(true,true);
}
const find=(node,name)=>node.graph?._nodes.find(n=>n.type==="Atelier"+name);
function syncPalette(brush,record){
  const config=record.skinMatch;
  if(!config)return;
  const n=find(brush,"Palette");
  if(!n)return;
  const saved=config.source==="saved"&&validTones(config.tones);
  if(saved)set(n,"保存值",config.tones);
  set(n,"来源",saved?"使用保存值":"本图绿色取色");
  n.caTone="";
}
function selectedModel(node){
  const field=(n,key)=>{
    const slot=n?.inputs?.findIndex(i=>i.name===key);
    return slot>=0?n.getInputNode(slot):null;
  };
  const settings=field(node,"模型名")||find(node,"Settings");
  const loader=field(settings,"模型");
  return value(loader,"模型")||value(settings,"模型")||"WAI Illustrious v17";
}
const source=n=>n.getInputNode(n.inputs.findIndex(i=>i.name==="原图"));
const fileURL=(api,file,type="input",subfolder="")=>api.apiURL("/view?"+new URLSearchParams({filename:file,type,subfolder}));
const presets={"胸针 · 蓝宝石":"badge","左袖 · 布料破损":"arm","右腿 · 去薄袜":"leg","红绳 · 绕双臂":"wrap","领带 · 缎面":"tie","领带 · 柔光":"soft"};
const asCanvas=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
const ctx=c=>c.getContext("2d",{willReadFrequently:true});
const image=async url=>{const i=new Image();i.src=url;await i.decode();return i};
const element=(p,tag,text)=>{const v=document.createElement(tag);if(text)v.textContent=text;p.append(v);return v};
function button(p,label,fn,cls=""){
  const b=element(p,"button",label);b.className=cls;
  b.onclick=async()=>{try{await fn(b)}catch(e){alert(e.message)}};
  return b
}
function panel(title){
  const d=element(document.body,"dialog");d.className="ca-native";
  element(d,"style",`.ca-native{color:#e9ebf5;background:#191c25;padding:16px;border:1px solid #434959;border-radius:15px;width:min(94vw,1580px);max-width:96vw;font:14px/1.6 'Microsoft YaHei',sans-serif;box-sizing:border-box;margin:auto}
.ca-native::backdrop{background:#080912ac}.ca-native header,.ca-native footer,.ca-native nav{display:flex;flex-wrap:wrap;align-items:center;gap:7px}.ca-native strong{margin-right:auto;font-size:17px}
.ca-native nav{margin:10px 0}.ca-native button,.ca-native select{font:inherit;color:#eeefff;border:1px solid #444957;padding:6px 11px;background:#2a2d38;border-radius:7px;cursor:pointer}.ca-native button:hover,.ca-native .active{background:#564691;border-color:#9d8be4}.ca-native .primary{background:#226453;border-color:#53a88b}.ca-native canvas{width:100%;height:62vh;border-radius:8px;display:block;background:repeating-conic-gradient(#363b49 0 25%,#2d313e 0 50%) 0/24px 24px;touch-action:none}.ca-native footer{margin-top:10px;color:#c3c7dc}.ca-native textarea{padding:10px;width:100%;min-height:100px;color:#eee;background:#222632;border:1px solid #454d64;font:inherit;box-sizing:border-box}.ca-native input{max-width:110px}.ca-native span{margin-right:auto}`);
  const head=element(d,"header");element(head,"strong",title);
  button(head,"关闭",()=>d.close());
  const bar=element(d,"nav"),cv=element(d,"canvas"),foot=element(d,"footer"),msg=element(foot,"span");
  d.onclose=()=>d.remove();d.showModal();
  d.addEventListener("keydown",e=>e.stopPropagation());
  return {d,head,bar,cv,foot,msg}
}
function viewport(ui,width,height,draw,focus) {
  const {cv,bar,viewBar=bar}=ui,g=cv.getContext("2d");
  let x=0,y=0,k=1,drag,space=false;
  let frame=0;
  const refresh=()=>{
    if(frame){cancelAnimationFrame(frame);frame=0}
    g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,cv.width,cv.height);
    if(!width||!height)return;
    if(ui.keepVisible){
      const constrain=(v,s,limit)=>Math.min(limit-Math.min(42,s/2),Math.max(Math.min(42,s/2)-s,v));
      x=constrain(x,width*k,cv.width);y=constrain(y,height*k,cv.height);
    }
    g.save();g.translate(x,y);g.scale(k,k);draw(g,k,x,y);g.restore()};
  const fit=(box=[0,0,width,height])=>{
    const [a,b,w,h]=box;
    if(!w||!h||!cv.width||!cv.height)return;
    k=Math.min(32,.96*Math.min(cv.width/w,cv.height/h));
    x=cv.width/2-(a+w/2)*k;y=cv.height/2-(b+h/2)*k;refresh()
  };
  const zoom=(m,a=cv.width/2,b=cv.height/2)=>{const t=Math.min(32,Math.max(.01,k*m))/k;
    x=a-(a-x)*t;y=b-(b-y)*t;k*=t;refresh()};
  button(viewBar,"全图",()=>fit());
  const local=button(viewBar,ui.focusLabel||"局部",()=>fit(focus()));
  button(viewBar,"−",()=>zoom(.8));button(viewBar,"＋",()=>zoom(1.25));
  button(viewBar,"1:1",()=>zoom(1/k));
  ui.view={local,fit,get scale(){return k},setSize(w,h){width=w;height=h;drag=null;fit()}};
  // Pointer capture can put the cursor outside the element. Keep subpixel precision
  // until the tool converts canvas coordinates to source pixels.
  const screen=e=>{
    const r=cv.getBoundingClientRect();
    return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];
  };
  const pos=([a,b])=>[(a-x)/k,(b-y)/k];
  let sized=false;
  const resize=new ResizeObserver(()=>{
    if(!cv.clientWidth||!cv.clientHeight)return;
    const dx=cv.clientWidth-cv.width,dy=cv.clientHeight-cv.height;
    cv.width=cv.clientWidth;cv.height=cv.clientHeight;
    if(sized&&ui.preserveView){x+=dx/2;y+=dy/2;refresh()}
    else fit(ui.initialView?.()??focus());
    sized=true;
  });
  const redraw=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;refresh()})};
  resize.observe(cv);ui.d.addEventListener("close",()=>{resize.disconnect();cancelAnimationFrame(frame)});
  cv.onwheel=e=>{e.preventDefault();if(!drag&&e.deltaY)zoom(e.deltaY<0?1.18:1/1.18,...screen(e))};
  ui.d.addEventListener("keydown",e=>{
    if(e.code==="Space"&&!["TEXTAREA","SELECT"].includes(e.target.tagName)&&
        !(e.target.tagName==="INPUT"&&e.target.type!=="range")){
      e.preventDefault();space=true
    }
  });
  ui.d.onkeyup=e=>{if(e.code==="Space")space=false};
  const resetSpace=()=>{space=false};
  window.addEventListener("blur",resetSpace);
  ui.d.addEventListener("close",()=>window.removeEventListener("blur",resetSpace));
  cv.onpointerdown=e=>{
    if(drag||!e.isPrimary)return;
    e.stopPropagation();
    const p=screen(e);
    if(e.button===1)e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:p[0],y:p[1],pan:e.button===1||space||ui.pan};
    if(!drag.pan)ui.start?.(pos(p),e);
    else {ui.leave?.();cv.style.cursor="grabbing"}
    refresh()
  };
  cv.onpointermove=e=>{
    if(!drag){
      if(!space&&ui.hover?.(pos(screen(e)),e))redraw();
      return;
    }
    if(e.pointerId!==drag.id)return;
    e.stopPropagation();
    const p=screen(e);
    if(drag.pan){x+=p[0]-drag.x;y+=p[1]-drag.y;drag.x=p[0];drag.y=p[1]}
    else ui.move?.(pos(p),e);
    redraw()
  };
  cv.onpointerleave=()=>{if(!drag&&ui.leave?.())redraw()};
  cv.onlostpointercapture=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!drag.pan)ui.end?.();
    else cv.style.cursor=ui.pan?"grab":ui.cursor||"";
    drag=null;refresh()
  };
  return refresh
}
function bounds(layer){
  const {width:w,height:h}=layer,d=ctx(layer).getImageData(0,0,w,h).data;
  let l=w,r=-1,t=h,b=-1;
  for(let i=0;i<w*h;i++)if(d[i*4+3]>100){const x=i%w,y=Math.floor(i/w);l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}
  if(r<0)return;
  const border=Math.max(35,Math.max(b-t,r-l)*.15);
  return [l-border,t-border,r-l+2*border,b-t+2*border]
}
function pack(layers,w,h) {
  const c=asCanvas(w,h),g=ctx(c),m=g.createImageData(w,h);
  layers.forEach((v,n)=>{
    const d=ctx(v).getImageData(0,0,w,h).data;
    for(let i=0;i<w*h;i++)m.data[4*i+n]=d[4*i+3]
  });
  for(let i=3;i<m.data.length;i+=4)m.data[i]=255;
  g.putImageData(m,0,0);return c.toDataURL().split(",")[1]
}
async function paint(node,api,auto=false){
  const folds=node.type==="AtelierFoldCanvas";
  const id=value(source(node),"image");
  if(!id)throw Error("请连接到加载图像节点并选好原图。");
  const img=await image(fileURL(api,id)),w=img.width,h=img.height;
  if(w*h>25000000)throw Error("请使用 2500 万像素以内的立绘。");
  let base=presets[value(node,"方案")],mode="修改",overlay=true,stroke,stack=[];
  let store=null;
  try{store=await maskStore(api,id,folds)}catch(e){console.warn(e.message)}
  const data=value(node,"笔迹"),blank=()=>asCanvas(w,h);
  const layers=[blank(),blank(),blank(),blank()], [area,skin,ref,ink]=layers;
  const palette=["#ff374f","#ffa822","#06aa86"];
  const saved=layers.map(blank);
  let src,sk,savedMoves=[],moves=[],savedMatch;
  const warp=folds?warpEditor(img):null;
  if(folds&&value(node,"方案")==="白袖示例"&&id==="Atelier_character.png"){
    savedMoves=await sleeveDemo(img,saved[0],saved[3]);
  }else if(base&&id==="Atelier_character.png"){
    const file=base==="soft"?"tie":base;
    src=new URL("./presets/"+file+".png",import.meta.url).href;
    sk=new URL("./presets/"+file+"-ink.png",import.meta.url).href
  }else if(!base&&data&&value(node,"方案")==="自己画选区"&&JSON.parse(data).id===id&&
      (!store||!JSON.parse(data).key||JSON.parse(data).key===store.key)){
    const prev=JSON.parse(data);base=prev.base;savedMoves=prev.moves||[];savedMatch=prev.skinMatch;
    src="data:image/png;base64,"+prev.m;
    if(prev.ink)sk="data:image/png;base64,"+prev.ink
  }else base="";
  if(src){
    const c=ctx(blank());c.drawImage(await image(src),0,0);const m=c.getImageData(0,0,w,h).data;
    for(let n=0;n<3;n++){
      const g=ctx(saved[n]);g.fillStyle=palette[n];g.fillRect(0,0,w,h);const l=g.getImageData(0,0,w,h);
      for(let i=0;i<w*h;i++)l.data[4*i+3]=m[4*i+n];
      g.putImageData(l,0,0)
    }
    if(sk)ctx(saved[3]).drawImage(await image(sk),0,0)
  }
  const toneNode=folds?null:find(node,"Palette");
  const initialTone=value(toneNode,"保存值")||"";
  const initialSource=folds?"off":value(toneNode,"来源")==="使用保存值"?"saved":
    savedMatch?.source==="auto"?"auto":bounds(saved[2])?"manual":"idle";
  let sourceMode=initialSource,tone=initialTone,skinUI,tipRef=false,manualTones="",sampleError="",hasSkin=false;
  let pixels;
  function imagePixels(){
    if(!pixels){
      const c=ctx(blank());c.drawImage(img,0,0);
      pixels=c.getImageData(0,0,w,h).data;
    }
    return pixels;
  }
  const clearRef=()=>ctx(ref).clearRect(0,0,w,h);
  function pen(s){
    const {kind,pts,size,color}=s;
    if(kind==="自动取色"){clearRef();sourceMode="auto";return}
    if(kind==="使用记忆肤色"){sourceMode="saved";tone=s.tones;return}
    if(kind==="清除参考"){clearRef();sourceMode="idle";return}
    if(kind==="取肤色"){
      if(sourceMode==="auto")clearRef();
      sourceMode="manual";
    }
    if(!folds&&sourceMode==="idle"&&(kind==="新皮肤"||(s.target==="skin"&&s.op!=="remove")))sourceMode="auto";
    if(kind==="推移"){moves.push(displacement(s,w,h));return}
    if(kind==="重置推移"){moves=[];return}
    if(kind==="清除草图"){ctx(ink).clearRect(0,0,w,h);return}
    if(kind==="清空"||s.op==="replace")moves=[];
    if(kind==="智能"){paintSelection(s,layers,palette);return}
    if(kind==="清空"){
      layers.forEach(c=>ctx(c).clearRect(0,0,w,h));
      if(sourceMode!=="saved")sourceMode="idle";
      return;
    }
    if(kind==="领带"){necktie(s,area,ink);return}
    if(kind==="绳索"){drawCord(area,ink,pts,size,color);return}
    for(const n of ({"橡皮":[0,1,2,3],"修改":[0],"新皮肤":[0,1],"取肤色":[2],"草图":folds?[3]:[0,3]})[kind]){
      const g=ctx(layers[n]);g.save();if(kind==="橡皮")g.globalCompositeOperation="destination-out";
      g.lineJoin=g.lineCap="round";g.lineWidth=size;g.strokeStyle=palette[n]||color;
      g.beginPath();g.moveTo(...pts[0]);for(const p of pts)g.lineTo(...p);g.stroke();g.restore()
    }
  }
  const replay=()=>{
    sourceMode=initialSource;tone=initialTone;
    moves=savedMoves.slice();
    layers.forEach((v,i)=>{ctx(v).clearRect(0,0,w,h);ctx(v).drawImage(saved[i],0,0)});
    stack.forEach(pen);
    if(mode==="推移")warp.rebuild(moves);
    if(folds)return;
    hasSkin=!!bounds(skin);sampleError="";manualTones="";
    if(sourceMode==="auto"){
      clearRef();
      const pick=suggestSamples(imagePixels(),w,h,ctx(area).getImageData(0,0,w,h).data);
      if(pick){
        const g=ctx(ref);g.fillStyle=palette[2];
        for(const {x,y} of pick.samples)g.fillRect(x,y,pick.step,pick.step);
        manualTones=formatPalette(pick.tones);
      }else sampleError="没有可靠样本，请右键在原图脸部或手部取色，或使用记忆肤色。";
    }else if(sourceMode==="manual"){
      const r=ctx(ref).getImageData(0,0,w,h).data,m=new Uint8Array(w*h);
      for(let i=0;i<m.length;i++)m[i]=r[4*i+3];
      try{manualTones=formatPalette(readPalette(imagePixels(),m))}
      catch(e){sampleError=e.message}
    }else if(sourceMode==="saved"&&!validTones(tone)){
      sampleError="已保存的肤色无效，请重新取色。";
    }
  };
  replay();
  const ui=panel(folds?"衣物编辑 · 红色选区　草图引导　推移原褶":"画选区 · 红色修改　橙色新皮肤　绿色取色并锁定"),{bar,foot,msg,d}=ui;
  const persistence=element(ui.head,"small");
  persistence.style.color="#85d9ce";
  ui.head.querySelector("button").before(persistence);
  persistence.textContent=store?"按原图自动保存":"存储不可用 · 请另存工作流";
  let smart,tip=null;
  const showTip=()=>mode==="修改"||mode==="橡皮"||mode==="肤色匹配"||mode==="推移"||(folds&&mode==="草图");
  function brushPreview(g,k){
    if(!tip||!showTip())return;
    const erase=mode==="橡皮",diameter=stroke?.size??Number(size.value);
    g.save();g.globalAlpha=1;
    // Use the stroke's image-space diameter and constant screen-space outlines.
    // Keep the underlying edge visible and never bake the cursor into the mask.
    const [x,y]=tip;
    g.beginPath();g.arc(x,y,diameter/2,0,Math.PI*2);
    if(stroke){g.fillStyle=erase?"rgba(45,219,247,.10)":"rgba(255,193,50,.10)";g.fill()}
    g.lineWidth=3.2/k;g.strokeStyle="#101323";g.stroke();
    g.lineWidth=1.6/k;g.strokeStyle=mode==="肤色匹配"?(tipRef?"#4ff4ad":"#ffab32"):erase?"#78faff":"#ffef8a";g.stroke();
    g.beginPath();g.moveTo(x-4/k,y);g.lineTo(x+4/k,y);
    if(!erase){g.moveTo(x,y-4/k);g.lineTo(x,y+4/k)}
    g.lineWidth=3.2/k;g.strokeStyle="#101323";g.stroke();
    g.lineWidth=1.5/k;g.strokeStyle="white";g.stroke();g.restore();
  }
  ui.preserveView=true;
  ui.initialView=()=>smart?.active?[0,0,w,h]:null;
  const refresh=viewport(ui,w,h,(g,k)=>{
    if(mode==="推移"&&overlay){
      warp.draw(g,stroke,k);g.globalAlpha=.09;g.drawImage(area,0,0);brushPreview(g,k);return
    }
    g.drawImage(img,0,0);if(!overlay){brushPreview(g,k);return}
    for(const layer of layers){
      if(smart?.replace&&layer!==ref)continue;
      g.globalAlpha=layer===ink?1:(folds&&mode==="草图"?.16:.57);g.drawImage(layer,0,0)
    }
    smart?.draw(g,k);
    brushPreview(g,k);
  },()=>{
    const focus=smart?.focus;
    if(!focus)return bounds(area);
    if(Array.isArray(focus))return focus;
    const box=bounds(focus.mask);
    if(box){box[0]+=focus.x;box[1]+=focus.y}
    return box;
  });
  const tools={};
  const modes=folds?["智能选区","磁力套索","修改","草图","推移","橡皮","移动"]:
    ["智能选区","磁力套索","修改","肤色匹配","草图","领带","绳索","橡皮","移动"];
  for(const name of modes){
    tools[name]=button(bar,name,()=>{
      if(smart.active&&name===mode)return;
      if(smart.active&&smart.marked)smart.take();
      mode=name;ui.pan=name==="移动";overlay=true;tip=null;
      smart.activate(mode);
      skinUI?.show(mode==="肤色匹配");
      if(mode==="肤色匹配")ui.cv.style.height="min(57vh, max(280px, 100vh - 348px))";
      if(showTip())ui.cv.style.cursor=ui.cursor="none";
      for(const [key,b] of Object.entries(tools))b.classList.toggle("active",key===mode);
      if(mode==="领带")size.value=Math.round(Math.min(w,h)/36);
      if(mode==="绳索"){size.value=8;color.value="#bb1931"}
      if(mode==="肤色匹配"){size.value=12;tipRef=false}
      if(folds&&mode==="草图"){size.value=3;color.value="#6f6b86"}
      if(folds&&mode==="修改")size.value=16;
      if(mode==="推移"){size.value=100;warp.rebuild(moves)}
      for(const el of [color,size,px])el.style.display=smart.active?"none":"";
      if((folds&&mode!=="草图")||mode==="肤色匹配")color.style.display="none";
      size.oninput();status();refresh()
    })
  }
  const color=element(bar,"input");color.type="color";color.value="#252333";color.title="草图和绳索颜色";
  const size=element(bar,"input");Object.assign(size,{type:"range",min:1,max:180,value:16});
  if(folds)size.max=420;
  const px=element(bar,"label");size.oninput=()=>px.textContent=size.value+" px";size.oninput();
  const status=()=>{
    if(mode==="磁力套索"){
      msg.textContent="滚轮缩放 · 空格拖动平移 · Backspace 撤点 · Esc 放弃当前路径";
      return;
    }
    if(folds){
      msg.textContent=mode==="推移"?"拖动旧折痕 · 圆圈为影响直径 · 预览强度 1 · 最终只回贴红区 · 已推移 "+moves.length+" 次":
        "红色涂衣料，草图画方向。推移独立保存，原图 / 选区可看原画。";
      return;
    }
    const text=sourceMode==="saved"?tone:manualTones;
    const label={manual:"手动取色 · 绿色区域已锁定",auto:"自动取色 · 请检查绿色样本，右键可替换",
      saved:"使用已记忆的肤色",idle:"画橙色区域后自动取色，也可右键先选参考。"}[sourceMode];
    const problem=sampleError||(hasSkin&&!text?"新皮肤缺少参考，请用「肤色匹配」取色。":"");
    skinUI?.update(text,problem||label,!!bounds(ref));
    if(mode==="肤色匹配"){
      msg.textContent="右键或 Shift + 左键取色 · 绿色优先保护 · 橙色已包含修改权限";
      return;
    }
    msg.textContent=showTip()?"圆圈为当前笔刷范围 · 黄圈添加，青圈擦除 · 滚轮缩放 · 空格拖动平移":"滚轮缩放 · 空格拖动 · 领带从结向下拖 · 橡皮擦除所有层";
    if(problem)msg.textContent=problem;
    else if(text)msg.textContent=label+"  "+text;
  };
  let timer,finished=false,epoch=0;
  function record(){
    const box=bounds(area);
    if(!box)return;
    const reset=stack.findLastIndex(s=>s.kind==="清空"||s.op==="replace");
    const active=stack.slice(reset+1);
    const task=(reset<0&&base)||(active.some(s=>s.kind==="领带")?"tie":active.some(s=>s.kind==="绳索")?"wrap":"");
    const skinMatch=sourceMode==="saved"?{source:sourceMode,tones:tone}:{source:sourceMode};
    return {id,base:task,box,m:pack([area,skin,ref],w,h),ink:bounds(ink)?ink.toDataURL().split(",")[1]:"",...(folds?{moves}:{skinMatch})};
  }
  async function saveDraft(){
    clearTimeout(timer);timer=null;
    if(!store||finished)return;
    const revision=epoch;
    try{
      const data=record();
      if(!data){persistence.textContent="选区为空 · 保留上次已应用蒙版";return}
      await store.save(data,true);
      if(epoch===revision&&!finished)persistence.textContent="草稿已保存 · 应用后绑定原图";
    }catch(e){persistence.textContent="草稿未保存 · 请应用并另存工作流"}
  }
  function scheduleDraft(){
    if(!store||finished)return;
    epoch++;clearTimeout(timer);persistence.textContent="保存草稿中…";
    timer=setTimeout(saveDraft,700);
  }
  d.addEventListener("close",()=>{if(timer&&!finished)saveDraft()});
  const update=()=>{replay();status();refresh();scheduleDraft()};
  if(!folds){
    skinUI=skinPanel({ui,element,button,focusRef:()=>ui.view.fit(bounds(ref)),act:kind=>{
      if(kind==="记住肤色"){
        const text=sourceMode==="saved"?tone:manualTones;
        if(!validTones(text))throw Error("请先取色。");
        localStorage.setItem(memoryKey,text);msg.textContent="已记住三色值，下次可点「使用记忆肤色」。";return;
      }
      const tones=localStorage.getItem(memoryKey)||initialTone;
      if(kind==="使用记忆肤色"&&!validTones(tones))throw Error("还没有保存的肤色，请先取色并记住。");
      stack.push({kind,tones});update();
    }});
    ui.cv.addEventListener("contextmenu",e=>{if(mode==="肤色匹配")e.preventDefault()});
  }
  smart=smartPicker({ui,img,api,refresh,button,element,hasDrawing:!!src&&value(node,"方案")==="自己画选区",
    commit:s=>{stack.push(s);update()}});
  if(folds)d.querySelector('.ca-smart [aria-label="写入图层"]').style.display="none";
  const undo=()=>{if(smart.active&&smart.marked){smart.undo();return}stack.pop();update()};
  button(foot,"原图 / 选区",()=>{overlay=!overlay;refresh()});button(foot,"撤销",undo);
  for(const kind of (folds?["清除草图","重置推移","清空"]:["清空"]))button(foot,kind,()=>{
    if(kind==="清空")smart.clear();stack.push({kind});update()
  });
  d.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="z"){e.preventDefault();undo()}});
  ui.start=(p,e)=>{overlay=true;if(smart.active){smart.start(p,e);return}
    if(e.button!==0&&!(mode==="肤色匹配"&&e.button===2))return;
    tipRef=mode==="肤色匹配"&&skinUI.reference(e);
    const kind=mode==="肤色匹配"?(tipRef?"取肤色":"新皮肤"):mode;
    tip=p;
    stroke={kind,pts:[p,[p[0]+.01,p[1]]],size:+size.value,color:color.value};
    stack.push(stroke);if(mode!=="推移")pen(stroke)};
  ui.hover=(p,e)=>{
    if(!showTip())return smart.hover(p,e);
    tipRef=mode==="肤色匹配"&&skinUI.reference(e);
    tip=p;return true;
  };
  ui.leave=()=>{const visible=showTip()&&!!tip;tip=null;return visible};
  ui.move=(p,e)=>{if(smart.active){smart.move(p,e);return}if(!stroke)return;stroke.pts.push(p);
    tip=p;
    if(mode==="推移")return;
    if(mode==="领带")replay();
    else pen({...stroke,kind:mode==="绳索"?"草图":stroke.kind,pts:stroke.pts.slice(-2)})};
  ui.end=()=>{if(smart.active){smart.end();return}
    if(stroke?.kind==="推移"){
      const [x,y,r,b]=displacement(stroke,w,h);
      if(Math.hypot(x-r,y-b)<.5||moves.length>=160)stack.pop();
    }
    if(stroke?.kind==="领带"&&stroke.pts.at(-1)[1]-stroke.pts[0][1]<stroke.size)stack.pop();
    stroke=null;update()};
  button(foot,"应用到节点",async b=>{
    if(smart.active&&smart.marked)smart.take();
    if(id!==value(source(node),"image"))throw Error("底图已经切换，请重新打开编辑器。");
    const missing=hasSkin&&sourceMode==="idle";
    const invalid=sampleError&&(hasSkin||sourceMode!=="auto");
    if(!folds&&(missing||invalid)){
      tools["肤色匹配"].click();throw Error(sampleError||"请自动取色、右键取色或使用记忆肤色。");
    }
    if(!stack.length&&(src||savedMoves.length)&&value(node,"方案")!=="自己画选区"){d.close();return}
    let applied=record();
    if(!applied)throw Error("请先画出修改区域。");
    finished=true;clearTimeout(timer);timer=null;
    b.disabled=true;ui.cv.style.pointerEvents="none";
    persistence.textContent="正在保存本图蒙版…";
    try{
      store=store||await maskStore(api,id,folds);
      applied=await store.save(applied);
    }catch(e){
      alert("本图独立保存失败，仍将应用到节点。请另存工作流以保留选区。");
    }
    set(node,"笔迹",JSON.stringify(applied));set(node,"方案","自己画选区");
    if(toneNode)syncPalette(node,applied);
    d.close()
  },"primary");
  tools[auto?"智能选区":"修改"].click()
}

const files={arm:"Skin_LeftSleeve.png",leg:"Skin_RightLeg.png",wrap:"Cord_Wrap.png",badge:"Sapphire.png",tie:"Tie_Satin_Clean.png",soft:"Tie_Soft_Clean.png"};
const keyOf=n=>presets[value(n,"方案")]||"custom";
async function visual(node,api){
  const brush=find(node,"Brush"),id=value(source(brush),"image");
  const job=keyOf(brush),stored=node.caOutput;
  const labels=[["原图",fileURL(api,id)]];
  if(stored)labels.push(["上次运行的成品",fileURL(api,stored.filename,stored.type,stored.subfolder)]);
  if(files[job]&&id==="Atelier_character.png"){
    labels.push(["示例成品",fileURL(api,files[job],"output","Character_Atelier")]);
    const dir="Character_Atelier/model_comparison";
    for(const [k,v] of Object.entries({anima:"Anima",wai:"WAI",noob:"NoobAI",pony:"Pony",sdxl:"Fabricated"})){
      const name=(job==="soft"?"tie":job)+"_"+k+".png";
      labels.push([v+" · 贴合",fileURL(api,name,"output",dir)]);
      if(k!=="anima")labels.push([v+" · 加强",fileURL(api,name,"output",dir+"/detail")])
    }
  }
  if(labels.length<2)throw Error("请先运行一次生成成品。");
  const ui=panel("原图与成品 · 运行前可查看随附示例的历史对照"),{bar,msg,foot,d,cv}=ui;
  function menu(index){
    const m=element(bar,"select");labels.forEach(([label],i)=>m.add(new Option(label,i)));
    m.value=index;m.onchange=load;return m
  }
  const left=menu(0),right=menu(1);let pair=false,split=.5,images=[],refresh,rev=0;
  const boxes={arm:[1226,665,218,275],leg:[906,815,415,1220],wrap:[920,510,555,350],tie:[1136,315,240,366],badge:[1329,395,164,184]};
  function focus(){
    if(job==="custom"&&value(brush,"方案")==="自己画选区"){
      const raw=value(brush,"笔迹");if(raw)return JSON.parse(raw).box
    }
    return boxes[job==="soft"?"tie":job]
  }
  async function load(){
    const token=++rev;
    try{
      const list=await Promise.all([left,right].map(m=>image(labels[m.value][1])));
      if(token!==rev)return;
      if(list[0].width!==list[1].width||list[0].height!==list[1].height)throw Error();
      images=list;
      msg.textContent="拖动分界线 · 空格平移 · 滚轮缩放";
      if(!refresh)refresh=viewport(ui,list[0].width,list[0].height,(g,k,x)=>{
        const line=(cv.width*(pair?.5:split)-x)/k;
        images.forEach((im,i)=>{g.save();g.beginPath();
          g.rect(i?line:-x/k,-100000,i?cv.width/k:line+x/k,200000);g.clip();
          g.drawImage(im,pair?(i?1:-1)*cv.width/(4*k):0,0);g.restore()});
        g.fillStyle="#e4d9ff";g.fillRect(line,-100000,2/k,200000)
      },focus);
      refresh()
    }catch{msg.textContent="图片缺失或尺寸不匹配，请重新选图或运行工作流。"}
  }
  ui.start=ui.move=(_,e)=>{split=Math.max(0,Math.min(1,e.offsetX/cv.width))};
  button(bar,"并排 / 滑动",()=>{pair=!pair;refresh()});
  button(foot,"保存右图",()=>{const a=document.createElement("a");a.href=labels[right.value][1];a.download="Atelier.png";a.click()});
  button(foot,"用右图继续改",async()=>{
    if(!images.length||!msg.textContent.startsWith("拖动"))return;
    if(!confirm("把右图设为新原图并清空笔迹和提示词？已保存的成品不受影响。"))return;
    const r=await fetch(labels[right.value][1]);if(!r.ok)throw Error("未找到右图。");
    const data=new FormData();data.append("image",await r.blob(),"Atelier_"+crypto.randomUUID()+".png");
    data.append("type","input");const u=await api.fetchApi("/upload/image",{method:"POST",body:data});
    if(!u.ok)throw Error("未能把成品复制到输入目录。");
    const name=(await u.json()).name,src=source(brush);
    const opts=widget(src,"image").options.values;
    if(Array.isArray(opts)&&!opts.includes(name))opts.push(name);
    set(src,"image",name);set(brush,"笔迹","");set(brush,"方案","自己画选区");
    const p=find(node,"Prompt"),t=find(node,"Palette"),s=find(node,"Settings");
    set(p,"目标描述","");set(p,"额外排除","");set(p,"内容","跟随示例");set(p,"使用方式","自动识别中英文");
    set(s,"肤色模式","跟随示例");set(s,"修改幅度",0);set(s,"先淡化旧部件","跟随示例");
    if(t?.caTone){set(t,"保存值",t.caTone);set(t,"来源","使用保存值")}
    node.caOutput=null;d.close();await paint(brush,api)
  },"primary");
  await load()
}
async function reversePrompt(node,api){
  const ui=panel("图片反推 · 本机模型"),{d,bar,cv,foot,msg}=ui;
  d.style.width="min(94vw,1340px)";
  cv.style.height="clamp(230px, 100vh - 394px, 720px)";cv.style.cursor="crosshair";
  const viewBar=element(d,"nav");bar.after(viewBar);
  Object.assign(ui,{viewBar,focusLabel:"选区放大",keepVisible:true,preserveView:true,cursor:"crosshair"});
  element(d,"style",".ca-native .ca-readout{font-variant-numeric:tabular-nums;color:#96e3da;margin-left:auto}.ca-native button:disabled{opacity:.5;cursor:default}.ca-native .ca-percent{width:58px;text-align:center;font-variant-numeric:tabular-nums}");
  const ref=element(bar,"input");ref.type="file";ref.accept="image/*";ref.style.display="none";
  const active=find(node,"Brush")||find(node,"FoldCanvas");
  const id=active&&value(source(active),"image");
  const original=button(bar,"当前立绘",()=>load(fileURL(api,id),"当前立绘"));
  button(bar,"选择参考图",()=>ref.click());
  function menu(label,opts){
    const v=element(bar,"select");v.setAttribute("aria-label",label);
    for(const [key,name] of Object.entries(opts))v.add(new Option(name,key));
    return v;
  }
  const config=captionControls({node,ui,element,button,menu,anima:selectedModel(node)==="Anima Base 1.0"});
  const run=button(bar,"开始反推",describe,"primary");
  const answer=element(d,"textarea");answer.style.marginTop="10px";
  answer.placeholder="反推结果可编辑，确认后才会写入 04。";
  answer.setAttribute("aria-label","反推结果");
  d.append(foot);
  let img,rect,drag,busy=false,seq=0;
  const hint="滚轮围绕鼠标缩放 · 空格拖动或中键平移 · 拖框后可移动、拉边或拖角";
  // Store the rectangle in source pixels. Only the view transform changes on zoom.
  const draw=viewport(ui,0,0,(g,k,x,y)=>{
    g.imageSmoothingEnabled=k<3;
    g.drawImage(img,0,0);
    percent.textContent=Math.round(k*100)+"%";
    ui.view.local.disabled=clear.disabled=!rect||busy;
    readout.textContent="整图  "+img.width+" × "+img.height+" px";
    if(rect){
      const [a,b,w,h]=rect;
      readout.textContent="选区  "+w+" × "+h+" px　X "+a+"　Y "+b;
      g.fillStyle="#090e1b99";g.beginPath();g.rect(-x/k,-y/k,cv.width/k,cv.height/k);
      g.rect(a,b,w,h);g.fill("evenodd");
      g.strokeStyle="#64f9eb";g.lineWidth=1.6/k;g.strokeRect(a,b,w,h);
      g.fillStyle="#c6fff8";g.strokeStyle="#144840";g.lineWidth=1/k;
      for(const u of [a,a+w/2,a+w])for(const v of [b,b+h/2,b+h]){
        if((u===a+w/2&&v===b+h/2)||(u===a+w/2&&w*k<30)||(v===b+h/2&&h*k<30))continue;
        g.fillRect(u-3/k,v-3/k,6/k,6/k);g.strokeRect(u-3/k,v-3/k,6/k,6/k);
      }
    }
  },()=>{
    if(!rect)return;
    const [a,b,w,h]=rect;
    return [a-w*.12,b-h*.12,w*1.24,h*1.24];
  });
  const percent=element(viewBar,"output");percent.className="ca-percent";
  const pan=button(viewBar,"平移",()=>{
    ui.pan=!ui.pan;
    pan.classList.toggle("active",ui.pan);
    pan.setAttribute("aria-pressed",String(ui.pan));
    pan.textContent=ui.pan?"返回框选":"平移";
    cv.style.cursor=ui.pan?"grab":"crosshair";
  });
  const clear=button(viewBar,"取消框选",()=>{rect=null;draw()});
  const readout=element(viewBar,"output");readout.className="ca-readout";
  const clamp=(v,max)=>Math.min(max,Math.max(0,Math.round(v)));
  function hit([x,y]){
    if(!rect)return "new";
    const [a,b,w,h]=rect,t=7/ui.view.scale;
    if(x<a-t||x>a+w+t||y<b-t||y>b+h+t)return "new";
    const vx=x<=a+Math.min(t,w/3)?"w":x>=a+w-Math.min(t,w/3)?"e":"";
    const vy=y<=b+Math.min(t,h/3)?"n":y>=b+h-Math.min(t,h/3)?"s":"";
    return vy+vx||"move";
  }
  ui.hover=p=>{
    const mode=hit(p);
    cv.style.cursor=ui.pan?"grab":mode==="new"?"crosshair":mode==="move"?"move":mode+"-resize";
  };
  ui.start=([x,y],e)=>{
    if(!img||busy||e.button!==0)return;
    drag={x,y,mode:hit([x,y]),before:rect};
    msg.textContent=hint;
  };
  ui.move=([x,y])=>{
    if(!drag)return;
    const {mode,before}=drag,W=img.width,H=img.height;
    const [a,b,w,h]=before||[0,0,0,0];
    if(mode==="move"){
      rect=[clamp(a+x-drag.x,W-w),clamp(b+y-drag.y,H-h),w,h];
      return;
    }
    let x0=clamp(drag.x,W),y0=clamp(drag.y,H),x1=clamp(x,W),y1=clamp(y,H);
    if(mode!=="new"){
      x0=mode.includes("w")?clamp(a+x-drag.x,W):a;
      x1=mode.includes("e")?clamp(a+w+x-drag.x,W):a+w;
      y0=mode.includes("n")?clamp(b+y-drag.y,H):b;
      y1=mode.includes("s")?clamp(b+h+y-drag.y,H):b+h;
    }
    rect=[Math.min(x0,x1),Math.min(y0,y1),Math.abs(x1-x0),Math.abs(y1-y0)];
  };
  ui.end=()=>{
    if(drag&&rect&&Math.min(...rect.slice(2))<2)rect=drag.before;
    drag=null;
  };
  function lock(v){
    busy=v;
    config.lock(v);
    for(const el of bar.querySelectorAll("button,select"))el.disabled=v;
    for(const el of viewBar.querySelectorAll("button"))el.disabled=!img;
    ui.view.local.disabled=clear.disabled=!rect||busy;
    original.disabled=v||!id;run.disabled=v||!img;answer.disabled=v;
  }
  async function load(url,name){
    const token=++seq;
    lock(true);
    try{
      const next=await image(url);
      if(next.width*next.height>25000000)throw Error("请使用 2500 万像素以内的参考图。");
      if(token!==seq||!d.open)return;
      img=next;rect=drag=null;answer.value="";cv.setAttribute("aria-label",name);
      if(ui.pan)pan.click();
      ui.view.setSize(img.width,img.height);msg.textContent=hint;
    }catch(e){msg.textContent="读取图片失败，请另选 2500 万像素以内的参考图。"}
    finally{if(token===seq)lock(false)}
  }
  ref.onchange=async()=>{
    const file=ref.files[0];if(!file)return;
    const url=URL.createObjectURL(file);
    try{await load(url,file.name)}finally{URL.revokeObjectURL(url);ref.value=""}
  };
  async function describe(){
    if(!img||busy)return;
    const settings=config.save();
    lock(true);msg.textContent=config.name()+" 正在本机识图… 首次加载可能需要几十秒。";
    try{
      const body=await png(preview(img,rect||[0,0,img.width,img.height],settings.edge));
      const r=await api.fetchApi("/character_atelier/describe/v2",{
        method:"POST",body,headers:{"Content-Type":"image/png","X-Atelier-Options":encodeOptions(settings)}});
      if(!r.ok)throw Error(r.status===404?"请重启 ComfyUI 后端加载反推功能。":(await r.text()).slice(0,160));
      answer.value=(await r.json()).text;
      msg.textContent="请核对颜色和细节。可编辑英文后填入上框，排除项保持原样。";
    }catch(e){msg.textContent=e.message}
    finally{lock(false)}
  }
  function apply(append){
    const text=answer.value.trim();
    if(busy||!text)throw Error("请等待反推完成或填写提示词。");
    const prev=append?value(node,"目标描述")?.trim():"";
    set(node,"目标描述",prev?prev+", "+text:text);d.close();
  }
  button(foot,"追加到目标",()=>apply(true));
  button(foot,"替换目标描述",()=>apply(false),"primary");
  lock(false);msg.textContent="请选择一张本地参考图。";
  if(id)await load(fileURL(api,id),"当前立绘");
}

async function promptOnly(node,api){
  const ui=panel("试写提示词 · 只运行本机文字模型"),{d,cv,msg,foot}=ui;cv.hidden=true;cv.style.display="none";
  const boxes=["正向","负向"].map(text=>{const l=element(d,"label",text),t=element(d,"textarea");t.setAttribute("aria-label",text);return t});
  d.append(foot);msg.textContent="正在转换。首次加载约需半分钟。";
  const k=find(node,"Brush")||find(node,"FoldCanvas");
  const base=value(k,"方案")==="自己画选区"&&value(k,"笔迹")&&JSON.parse(value(k,"笔迹")).base;
  const task=base?"draw_"+base:keyOf(k);
  const inputs={任务:task,模型名:selectedModel(node)};
  for(const key of ["内容","分级","目标描述","额外排除","使用方式"])inputs[key]=value(node,key);
  const prompt={1:{class_type:"AtelierPrompt",inputs},2:{class_type:"PreviewAny",inputs:{source:["1",0]}},3:{class_type:"PreviewAny",inputs:{source:["1",1]}}};
  try{
    // ComfyUI includes cached preview text in history only for identified clients.
    const req=await api.fetchApi("/prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt,client_id:crypto.randomUUID()})});
    const id=(await req.json()).prompt_id;if(!id)throw Error("无法提交提示词。");
    for(let n=0;n<450&&d.open;n++){
      await new Promise(r=>setTimeout(r,650));
      const result=(await(await api.fetchApi("/history/"+id)).json())[id];if(!result)continue;
      if(!result.outputs["2"]||!result.outputs["3"])throw Error(result.status.messages.find(m=>m[0]==="execution_error")?.[1].exception_message||"请填写描述。");
      boxes.forEach((b,i)=>b.value=result.outputs[i+2].text[0]);
      msg.textContent="可编辑两栏。应用会替换原文字并切到英文直通，保留当前模型前缀。";
      button(foot,"应用两栏",()=>{set(node,"目标描述",boxes[0].value);set(node,"额外排除",boxes[1].value);set(node,"使用方式","完整英文直通");d.close()},"primary");
      return
    }
    msg.textContent="等待超时，请检查队列。"
  }catch(e){msg.textContent=e.message}
}
export function controls(node,name,app,api){
  const btn=(text,fn)=>{const b=node.addWidget("button",text,null,async()=>{try{await fn()}catch(e){alert(e.message)}},{serialize:false});b.serialize=false};
  const onResult=run=>{const original=node.onExecuted;node.onExecuted=function(data){original?.call(this,data);run(data)}};
  if(name==="AtelierBrush"||name==="AtelierFoldCanvas"){
    const w=widget(node,"笔迹");
    if(w){w.type="hidden";w.hidden=true;w.computeSize=()=>[0,-4];if(w.inputEl)w.inputEl.style.display="none"}
    btn("智能选区 · 点选 / 框选 / 磁力套索",()=>paint(node,api,true));
    btn(name==="AtelierFoldCanvas"?"画选区 · 草图 · 推移":"画选区 · 肤色匹配 · 草图",()=>paint(node,api));
    btn("恢复本图蒙版 / 草稿",()=>restoreMask(node,api,source,value,set,true,false,syncPalette));
  }
  if(name==="AtelierPalette"){
    onResult(d=>node.caTone=d.tones?.[0]);
    btn("记住本次肤色",()=>{
      if(!node.caTone)throw Error("请先取色并运行一次。");
      localStorage.setItem(memoryKey,node.caTone);set(node,"保存值",node.caTone)
    });
    btn("调用已记住的肤色",()=>{
      const t=localStorage.getItem(memoryKey)||value(node,"保存值");
      if(!t)throw Error("请先取色并记住，或在保存值填入三个颜色代码。");
      set(node,"保存值",t);set(node,"来源","使用保存值")
    });
  }
  if(name==="AtelierPrompt"){
    const goal=widget(node,"目标描述")?.inputEl, negative=widget(node,"额外排除")?.inputEl;
    if(goal)goal.placeholder="目标描述 · 写中文、英文或从参考图反推。示例可留空。";
    if(negative)negative.placeholder="额外排除 · 可选，填写不希望出现的内容";
    btn("图片反推 · 原图 / 参考图",()=>reversePrompt(node,api));
    btn("只试提示词 · 可修改英文",()=>promptOnly(node,api));
  }
  if(name==="AtelierSave"){
    onResult(d=>node.caOutput=d.images?.[0]);
    btn("前后对比 · 用成品继续改",()=>visual(node,api));
  }
  if(name==="AtelierExchange"||name==="AtelierSave")
    exchangeControls({node,app,api,btn,onResult,element,button,panel,fileURL,widget,set,source});
  if(name==="AtelierSeedList")seedControls(node,btn,onResult,value,set);
}

export function bindImageMasks(graph,api){
  for(const n of graph?._nodes||[]){
    if(!["AtelierBrush","AtelierFoldCanvas"].includes(n.type))continue;
    const image=widget(source(n),"image");
    if(!image||image.atelierMaskHook)continue;
    const scheme=widget(n,"方案"),onScheme=scheme.callback;
    scheme.callback=function(...args){
      n.properties.restoreImageMask=scheme.value==="自己画选区";
      return onScheme?.apply(this,args);
    };
    const original=image.callback;
    let last=image.value;
    const restore=changed=>restoreMask(n,api,source,value,set,false,changed,syncPalette)
      .catch(e=>console.warn("本图蒙版未恢复",e.message));
    image.atelierMaskHook=true;
    image.callback=function(...args){
      const result=original?.apply(this,args);
      if(last!==image.value){
        last=image.value;
        queueMicrotask(()=>restore(true));
      }
      return result;
    };
    restore(false);
  }
}
