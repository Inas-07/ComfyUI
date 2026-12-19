import {RedMask,OrangeMask,GreenMask,standalone,roles,scopeFor} from "./mask_layers.mjs";
import {memoryKey,validTones} from "./skin_match.mjs";
import {smartPicker} from "./selection.mjs";
import {maskStore} from "./mask_store.mjs";
import {layerPeek} from "./layer_peek.mjs";
import {SeamMask} from "./seam.mjs";
import {createViewport} from "./viewport.mjs";

const make=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
const ctx=c=>c.getContext("2d",{willReadFrequently:true});
const css=`
.ca-native .am-layout{display:grid;grid-template-columns:195px minmax(0,1fr);gap:15px;margin:10px 0}
.ca-native .am-aside{display:flex;flex-direction:column;gap:8px}
.ca-native .am-card{width:100%;padding:8px;text-align:left;background:#202734;border:1px solid #384250;border-radius:9px;overflow:hidden}
.ca-native .am-card[aria-selected=true]{background:#253141;border-color:var(--role);box-shadow:inset 3px 0 var(--role)}
.ca-native .am-card b:before{content:"";display:inline-block;width:10px;height:10px;margin:0 7px 0 2px;background:var(--role);border-radius:50%}
.ca-native .am-card canvas{width:100%;height:clamp(68px,13vh,148px);margin:6px 0;object-fit:contain;background:#101620}
.ca-native .am-four .am-card canvas{height:clamp(48px,calc(23vh - 86px),128px)}
.ca-native .am-four .am-card{padding:6px 8px}
.ca-native .am-opts input[type=number]{width:62px;padding:4px;border:1px solid #54637d;border-radius:5px;background:#141d29;color:#eef3ff}
.ca-native .am-card small,.ca-native .am-aside small{display:block;color:#bbc8d9;font-size:12px}
.ca-native .am-pane{min-width:0;outline:none}
.ca-native .am-pane[hidden]{display:none}
.ca-native .am-inspect{display:flex;gap:9px;align-items:center;min-width:0;flex:1;margin:0 10px;font-size:13px;white-space:nowrap;color:#bfcede}
.ca-native .am-inspect b{padding:3px 8px;border:1px solid #4a596b;border-radius:5px;background:#252e3a;color:#e4eef9}
.ca-native .am-inspect span{overflow:hidden;text-overflow:ellipsis}
.ca-native.am-peeking .am-inspect b{color:#a0f6fb;border-color:#378e9a;background:#163b44}
.ca-native.am-peeking .am-inspect span{color:#fff;font-weight:bold}
.ca-native.am-peeking .am-pane canvas{outline:2px solid #61c5cd}
.ca-native .am-pane canvas{height:clamp(245px,100vh - 336px,740px);cursor:crosshair}
.ca-native .am-pane nav{margin:0 0 9px;gap:6px}
.ca-native .am-pane nav button,.ca-native .am-pane nav select{padding:5px 9px}
.ca-native .am-pane .am-erase-selection:enabled{background:#233d50;border-color:#5aa9c5;color:#c4f4ff}
.ca-native .am-pane .am-erase-selection:enabled:hover{background:#2b566c}
.ca-native .am-pane .am-opts{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:9px;padding:8px 10px;background:#202a36;border-radius:8px;border-left:3px solid var(--role)}
.ca-native .am-opts label{display:flex;gap:5px;align-items:center}
.ca-native .am-opts b{font-size:13px} .ca-native .am-opts input[type=range]{width:82px;accent-color:var(--role)}
.ca-native .am-swatches{display:flex;gap:5px;align-items:center;flex-wrap:wrap;font:12px Consolas,monospace}
.ca-native .am-swatches i{width:17px;height:17px;border-radius:4px;border:1px solid #ffffff66}
.ca-native .am-note{color:#c7d5e3;font-size:13px;min-height:21px;padding:4px 0}
.ca-native .am-on{border-color:var(--role);background:#34455a}
.ca-native .am-error{color:#ffba80}
.ca-native .am-editor-title{display:flex;flex-wrap:wrap;align-items:center;gap:9px;margin:0 0 8px}
.ca-native .am-editor-title b{font-size:16px;color:#fff}
.ca-native .am-editor-title small{color:#bbcad9}
@media(max-width:950px){.ca-native .am-layout{display:block}.ca-native .am-aside{display:grid;grid-template-columns:repeat(3,1fr);margin-bottom:9px}.ca-native .am-four .am-aside{grid-template-columns:repeat(4,minmax(0,1fr))}.ca-native .am-card canvas,.ca-native .am-four .am-card canvas{height:52px}.ca-native .am-aside>small{display:none}}
`;

export async function editLayers(node,api,helpers,startSmart=false){
  const {panel,element,button,bounds,pack,source,value,widget,set,find,image,fileURL,presets,syncPalette}=helpers;
  const id=value(source(node),"image");
  if(!id)throw Error("请先连接 01 并选择原图。");
  const img=await image(fileURL(api,id)),w=img.width,h=img.height;
  if(w*h>25000000)throw Error("请使用 2500 万像素以内的立绘。");
  const single=standalone[node.type],scope=scopeFor(node.type);
  let store;
  try{store=await maskStore(api,id,false,scope)}catch(e){console.warn(e.message)}
  const paletteNode=!single&&find(node,"Palette"),guide=!single&&find(node,"RedGuide");
  const singleClass={edit:RedMask,skin:OrangeMask,ref:GreenMask};
  const layers=single?[new singleClass[single](w,h)]:[new RedMask(w,h),new OrangeMask(w,h),new GreenMask(w,h)];
  const [red,orange,green]=roles.map(role=>layers.find(l=>l.role===role));
  const scheme=value(node,"方案"),raw=value(node,"笔迹");
  let base=presets[scheme]||"",src,ink,record;
  if(base&&id==="Atelier_character.png"){
    const file=base==="soft"?"tie":base;
    src=new URL("./presets/"+file+".png",import.meta.url).href;
    ink=new URL("./presets/"+file+"-ink.png",import.meta.url).href;
  }else if(scheme==="自己画选区"&&raw){
    const previous=JSON.parse(raw);
    if(previous.id===id&&(!previous.key||!store||previous.key===store.key)){
      record=previous;base=previous.base||"";src="data:image/png;base64,"+previous.m;
      if(previous.ink)ink="data:image/png;base64,"+previous.ink;
    }
  }else base="";
  if(src){
    const loaded=await image(src);
    if(loaded.width!==w||loaded.height!==h)throw Error("记录尺寸不匹配，请重新选择图片。");
    const raster=ctx(make(w,h));raster.drawImage(loaded,0,0);
    const pixels=raster.getImageData(0,0,w,h).data;
    for(const layer of layers)layer.load(pixels,record?.version);
    if(red&&ink)ctx(red.ink).drawImage(await image(ink),0,0);
  }
  if(green){
    const saved=single?record?.skinMatch?.source==="saved":value(paletteNode,"来源")==="使用保存值";
    green.source=saved?"saved":record?.skinMatch?.source==="auto"?"auto":"manual";
    green.tones=saved?(value(paletteNode,"保存值")||record?.skinMatch?.tones||""):"";
  }
  // Keep old snapshots that still use an external band node on their old path.
  const hasSeam=!single&&node.outputs?.some(o=>o.name==="衔接区")&&!find(node,"BoundaryBand");
  const manual=hasSeam&&record?.seam?.mask?await image("data:image/png;base64,"+record.seam.mask):null;
  if(manual&&(manual.width!==w||manual.height!==h))throw Error("衔接区和原图尺寸不匹配。");
  const ui=panel(single?layers[0].title:"分层蒙版"),{d,head,foot,msg}=ui;
  ui.bar.remove();ui.cv.remove();element(d,"style",css);
  const persistence=element(head,"small");head.querySelector("button").before(persistence);
  persistence.textContent=store?"按原图保存":"请另存工作流";
  const layout=element(d,"div");layout.className="am-layout";d.append(foot);
  const aside=element(layout,"aside");aside.className="am-aside";
  let active,peek,mode="画笔",overlay=true,tip,stroke,pixels,timer,dirty=false,revision=0,finished=false;
  const original=()=>{
    if(!pixels){const c=ctx(make(w,h));c.drawImage(img,0,0);pixels=c.getImageData(0,0,w,h).data}
    return pixels;
  };
  const seam=hasSeam?new SeamMask(w,h,red,orange,green,original,record?.seam):null;
  if(seam){
    layout.classList.add("am-four");
    if(manual)ctx(seam.mask).drawImage(manual,0,0);
    layers.push(seam);
  }
  const settings={};
  const combinedBox=()=>{
    const boxes=layers.filter(l=>single||l===red||l===orange).map(l=>l.box).filter(Boolean);
    if(!boxes.length)return green?.box;
    const x=Math.min(...boxes.map(v=>v[0])),y=Math.min(...boxes.map(v=>v[1]));
    return [x,y,Math.max(...boxes.map(v=>v[0]+v[2]))-x,Math.max(...boxes.map(v=>v[1]+v[3]))-y];
  };
  function data(){
    const box=combinedBox();
    const saved=green?.source==="saved";
    const skinMatch={source:green?.source||"manual",...(saved?{tones:green.tones}:{})};
    return {version:2,id,base:red?.task(base)||"",box:box||[0,0,w,h],
      m:pack(roles.map(k=>layers.find(l=>l.role===k)?.mask||null),w,h),
      ink:red&&bounds(red.ink)?red.ink.toDataURL().split(",")[1]:"",skinMatch,
      ...(seam?{seam:seam.serialize()}:{})};
  }
  async function draft(){
    clearTimeout(timer);timer=null;
    if(finished||!dirty||!store)return;
    const rev=revision;
    try{
      await store.save(data(),true);
      if(rev===revision&&!finished)persistence.textContent="分层草稿已保存";
    }catch{persistence.textContent="草稿未保存，请应用后另存工作流"}
  }
  d.addEventListener("close",()=>{
    if(timer&&!finished)draft();
    for(const l of layers)l.ui.d.dispatchEvent(new Event("close"));
  });
  function schedule(){
    dirty=true;revision++;clearTimeout(timer);
    if(store&&!finished){persistence.textContent="保存草稿中…";timer=setTimeout(draft,850)}
  }
  function status(text,bad=false){
    msg.textContent=text;msg.classList.toggle("am-error",bad);
  }
  function renderCard(l){
    l.box=bounds(l.mask);
    const thumb=l.thumb,g=thumb.getContext("2d");
    g.clearRect(0,0,thumb.width,thumb.height);
    const [x,y,a,b]=l.box||[0,0,w,h],scale=.96*Math.min(thumb.width/a,thumb.height/b);
    g.save();g.translate((thumb.width-a*scale)/2,(thumb.height-b*scale)/2);g.scale(scale,scale);g.translate(-x,-y);
    g.drawImage(img,0,0);l.draw(g);g.restore();
    l.caption.textContent=l.box?"已选取 · 独立编辑":l===green&&l.source==="saved"?"使用记忆色卡":"尚未选取";
    if(l===seam){
      l.caption.textContent=(l.manual?"手动":"自动")+" · "+(l.box?"已选取":"范围为空");
      l.note.textContent=(l.manual?"手动修整已保留。重算会替换手修，可撤销。":"自动跟随红橙选区。直接动笔可手修。")+
        (l.box?" 仅在 C04b 开启时生效。":" 先在橙区外侧涂红色，并避开绿色。");
      l.widthInput.value=l.width;l.fadeInput.value=l.fade;
    }
  }
  function updateTone(){
    if(!green)return;
    green.swatches.replaceChildren();green.error="";
    try{green.text=green.measure(original())}
    catch(e){green.error=e.message;green.text=""}
    if(green.text){
      for(const hex of green.text.split(/\s+/)){
        element(green.swatches,"i").style.background="#"+hex.replace("#","");
        element(green.swatches,"code",hex.toUpperCase());
      }
    }
    green.note.textContent=green.error||(green.text?
      ({auto:"自动样本 · 可用画笔、橡皮或套索微调",saved:"使用记忆肤色 · 已有绿色仍保护",manual:"使用当前绿色区域的肤色"})[green.source]:
      "可先手动选取，或点「智能肤色匹配」。绿色不能覆盖需要重绘的区域。");
    green.note.classList.toggle("am-error",!!green.error);
    green.remember.disabled=!green.text;
  }
  function changed(l){
    if(l===seam){
      if(l.manual)l.clip();
      else l.refreshSources();
    }
    peek?.invalidate(l);
    renderCard(l);
    if(seam&&l!==seam){
      seam.refreshSources();renderCard(seam);peek?.invalidate(seam);
    }
    if(l===green)updateTone();
    l.refresh();schedule();
    status(l.title+(l===seam?"  ·  只保留红区内、橙区外且未被绿色保护的部分":"  ·  已更新"));
  }
  function autoReference(zoomToSample=true){
    if(green.picker.marked){
      status("先采纳绿色选区或点「重选」，再自动取色。",true);return false;
    }
    try{
      green.sample(original(),red,orange);
      changed(green);if(zoomToSample)green.ui.view.fit(green.box);
      status("已避开红橙区域。请检查自动选中的颜色是否来自皮肤。");
      return true;
    }catch(e){status(e.message,true);return false}
  }
  function select(l){
    if(active===l)return;
    if(active?.picker.marked){
      status("请先采纳或擦除当前选区，也可点「重选」取消预览。",true);return;
    }
    const view=active?.viewport.capture();
    for(const v of layers){
      v.ui.d.hidden=v!==l;v.card.setAttribute("aria-selected",String(v===l));
    }
    active=l;tip=stroke=null;overlay=true;
    mode=l.mode;l.ui.d.focus({preventScroll:true});
    status(single?"当前工作区独立保存":l===seam?"蓝色仅引导红区内的衔接细节 · 在 C04b 填写提示词":"仅编辑当前图层 · 运行优先级为绿色保护、橙色新皮肤、红色重绘");
    if(view)l.viewport.restore(view);
    else l.refresh();
  }
  function buildOptions(l,opts){
    if(l===seam){
      function numeric(text,v,min,max,step){
        const label=element(opts,"label",text);
        const input=element(label,"input");
        Object.assign(input,{type:"number",min,max,step,value:v,required:true});
        input.setAttribute("aria-label",text);
        return input;
      }
      l.widthInput=numeric("衔接宽度",l.width,1,512,1);
      l.fadeInput=numeric("衔接羽化",l.fade,0,64,.5);
      element(opts,"small","原图像素");
      button(opts,"从红橙重算",()=>{
        if(l.picker.marked)throw Error("请先采纳当前选区或重选。");
        if(!l.widthInput.reportValidity()||!l.fadeInput.reportValidity())return;
        l.add({kind:"derive",width:+l.widthInput.value,fade:+l.fadeInput.value});
        changed(l);if(l.box)l.ui.view.fit(l.box);
      },"primary");
      element(opts,"small","修改数值后点重算 · 只用红色在橙区外的部分");
    }else if(l===green){
      button(opts,"智能肤色匹配",()=>autoReference(),"primary");
      green.remember=button(opts,"记住肤色",()=>{
        if(!green.text)throw Error("请先取色。");
        localStorage.setItem(memoryKey,green.text);status("三档肤色已记住。");
      });
      button(opts,"使用记忆肤色",()=>{
        const tones=localStorage.getItem(memoryKey)||value(paletteNode,"保存值");
        if(!validTones(tones))throw Error("请先记住有效肤色。");
        l.add({kind:"memory",tones});changed(l);
      });
      green.swatches=element(opts,"div");green.swatches.className="am-swatches";
    }else if(l===red&&guide){
      element(opts,"b","肤色修正");
      const pick=element(opts,"select");pick.setAttribute("aria-label","红区肤色修正");
      for(const text of widget(guide,"模式").options.values)pick.add(new Option(text,text));
      pick.value=value(guide,"模式");settings.模式=pick;
      for(const key of ["采样强度","校色强度"]){
        const label=element(opts,"label",key);
        const s=element(label,"input"),v=element(label,"b");
        Object.assign(s,{type:"range",min:0,max:1,step:.05,value:value(guide,key)});
        s.setAttribute("aria-label",key);settings[key]=s;
        s.oninput=()=>v.textContent=Number(s.value).toFixed(2);s.oninput();
      }
      pick.onchange=()=>{
        settings.采样强度.disabled=["关闭","仅生成后校色"].includes(pick.value);
        settings.校色强度.disabled=["关闭","仅采样引导"].includes(pick.value);
      };pick.onchange();
      button(opts,"去绿色取色",()=>select(green));
    }else if(l===red){
      element(opts,"small","智能选区可按边缘自动分块，或选用 SAM。");
    }else{
      element(opts,"small",single?"独立输出橙色蒙版。":"橙色自动获得修改权限。没有参考色时，应用前会尝试自动取色。");
      if(green)button(opts,"去绿色取色",()=>select(green));
    }
  }
  function create(l){
    if(l===seam)l.refreshSources();
    l.freeze();
    l.card=button(aside,"",()=>select(l),"am-card");l.card.style.setProperty("--role",l.color);
    element(l.card,"b",l.title);l.thumb=element(l.card,"canvas");
    l.thumb.width=340;l.thumb.height=230;l.caption=element(l.card,"small");
    const pane=element(layout,"section");pane.className="am-pane";pane.tabIndex=-1;pane.hidden=true;
    pane.style.setProperty("--role",l.color);
    const title=element(pane,"div");title.className="am-editor-title";
    element(title,"b",l.title);element(title,"small",l.hint);
    const opts=element(pane,"div");opts.className="am-opts";
    l.note=element(pane,"div");l.note.className="am-note";
    buildOptions(l,opts);
    const bar=element(pane,"nav"),cv=element(pane,"canvas");cv.tabIndex=0;
    cv.setAttribute("aria-label",l.title+"画布");
    const u=l.ui={d:pane,bar,cv,preserveView:true};
    l.mode="画笔";
    renderCard(l);
    function focus(){
      const f=l.picker?.focus;
      if(Array.isArray(f))return f;
      if(f?.mask){
        const b=bounds(f.mask);if(b){b[0]+=f.x;b[1]+=f.y;return b}
      }
      return l.box;
    }
    l.viewport=createViewport(button,u,w,h,(g,k)=>{
      g.drawImage(img,0,0);
      if(active!==l||!overlay)return;
      const replace=l.picker?.replace;
      if(peek?.active){
        peek.draw(g,replace?l:null);
        if(!replace&&l.ink)g.drawImage(l.ink,0,0);
      }else if(!replace)l.draw(g);
      l.picker?.draw(g,k);
      if(!tip||!["画笔","橡皮","草图"].includes(mode))return;
      const [x,y]=tip,erase=(stroke?.kind||mode)==="橡皮";
      g.save();g.beginPath();g.arc(x,y,l.size/2,0,Math.PI*2);
      g.strokeStyle="#141a22";g.lineWidth=3.4/k;g.stroke();
      g.strokeStyle=erase?"#82f2ff":l.color;g.lineWidth=1.8/k;g.stroke();
      g.beginPath();g.moveTo(x-4/k,y);g.lineTo(x+4/k,y);
      if(!erase){g.moveTo(x,y-4/k);g.lineTo(x,y+4/k)}
      g.strokeStyle="black";g.lineWidth=3/k;g.stroke();g.strokeStyle="white";g.lineWidth=1.5/k;g.stroke();g.restore();
    },focus);
    const refresh=l.refresh=l.viewport.refresh;
    const tools={};
    const tool=name=>{
      if(name==="橡皮"&&l.picker.marked){
        if(!l.picker.erase())status(["磁力套索","多边形"].includes(l.mode)?"请先闭合"+l.mode+"，再擦除。":"请等待或重新选取有效的青色区域。",true);
        return;
      }
      if(l.picker.marked&&name!==l.mode){status("先采纳、擦除当前选区或重选。",true);return}
      if(l.mode===name&&l.picker.active)return;
      mode=l.mode=name;tip=null;overlay=true;u.pan=name==="移动";
      l.picker.activate(name);
      u.cursor=["画笔","橡皮","草图"].includes(name)?"none":u.pan?"grab":"crosshair";
      cv.style.cursor=u.cursor;
      for(const [key,b] of Object.entries(tools))b.classList.toggle("am-on",key===name);
      if(name==="领带")l.size=Math.round(Math.min(w,h)/36);
      if(name==="绳索"){l.size=8;color.value="#bb1931"}
      if(name==="画笔"&&l.size>65)l.size=16;
      size.value=l.size;size.oninput();
      size.style.display=diameter.style.display=l.picker.active||u.pan?"none":"";
      color.style.display=["草图","绳索"].includes(name)?"":"none";
      refresh();
    };
    for(const name of l.tools)tools[name]=button(bar,name,()=>tool(name));
    tools["多边形"].title="逐点单击，直线连接。点回起点、双击或按 Enter 闭合。";
    tools["橡皮"].title="有青色预览时，一次擦除选区内的本层内容。未选区时可手动涂擦。";
    const color=element(bar,"input");color.type="color";color.value="#252333";color.title="草图和绳索颜色";
    const size=element(bar,"input"),diameter=element(bar,"label");
    Object.assign(size,{type:"range",min:1,max:200,value:l.size});
    size.setAttribute("aria-label","笔刷直径");
    size.oninput=()=>{l.size=+size.value;diameter.textContent=l.size+" px"};
    l.picker=smartPicker({ui:u,img,api,refresh,button,element,hasDrawing:true,layer:l.role,
      commit:s=>{
        overlay=true;
        if(!l.applySelection(s)){status("选区与当前层的笔迹没有重叠。");return false}
        changed(l);
        if(s.op==="remove")status(l.title+"  ·  已擦除选区内的内容，其他图层保持不变");
        return true;
      }});
    function paintSegment(s){
      l.render(s);
      peek?.invalidate(l,s);
    }
    u.start=(p,e)=>{
      cv.focus({preventScroll:true});overlay=true;
      if(l.picker.active){l.picker.start(p,e);return}
      if(e.button!==0&&e.button!==2)return;
      tip=p;
      stroke={kind:e.button===2?"橡皮":mode,pts:[p,[p[0]+.01,p[1]]],size:l.size,color:color.value};
      if(stroke.kind!=="领带"&&stroke.kind!=="绳索")paintSegment(stroke);
    };
    u.hover=(p,e)=>{if(l.picker.active)return l.picker.hover(p,e);tip=p;return true};
    u.leave=()=>{tip=null;return true};
    u.move=(p,e)=>{
      if(l.picker.active){l.picker.move(p,e);return}
      if(!stroke)return;
      tip=p;stroke.pts.push(p);
      if(["领带","绳索"].includes(stroke.kind)){
        l.replay();l.render(stroke);peek?.invalidate(l);
      }else paintSegment({...stroke,pts:stroke.pts.slice(-2)});
    };
    u.end=()=>{
      if(l.picker.active){l.picker.end();return}
      if(!stroke)return;
      if(stroke.kind!=="领带"||stroke.pts.at(-1)[1]-stroke.pts[0][1]>=stroke.size){
        l.history.push(stroke);l.future=[];
      }
      stroke=null;l.replay();changed(l);
    };
    cv.addEventListener("contextmenu",e=>e.preventDefault());
    l.tool=tool;
  }
  layers.forEach(create);updateTone();
  const legend=element(aside,"small","点缩略图切换图层。滚轮缩放，空格拖动。画笔模式下右键擦除。");
  if(single)legend.textContent="单独输出当前蒙版，可接其他工作流。";
  else peek=layerPeek({d,head,layers,current:()=>active,element});
  select(layers[0]);
  for(const layer of layers)layer.tool("画笔");
  if(startSmart)active.tool("智能选区");
  if(red)red.note.textContent=guide?"无参考色时自动跳过红区修正。取样与校色只参考颜色，暖色衣物可能误匹配。":"可画普通草图、领带及绳索。";
  if(orange)orange.note.textContent="擦除当前层不会影响红色或绿色。";
  function undo(){
    if(active.picker.marked){active.picker.undo();return}
    active.undo();changed(active);
  }
  function redo(){if(!active.picker.marked){active.redo();changed(active)}}
  button(foot,"原图 / 本层",()=>{overlay=!overlay;active.refresh()});
  button(foot,"撤销",undo);button(foot,"重做",redo);
  button(foot,"清空本层",()=>{active.picker.clear();active.add({kind:"clear"});changed(active)});
  d.addEventListener("keydown",e=>{
    if(e.ctrlKey&&e.key.toLowerCase()==="z"){e.preventDefault();e.shiftKey?redo():undo()}
    if(e.ctrlKey&&e.key.toLowerCase()==="y"){e.preventDefault();redo()}
  });
  button(foot,"应用到节点",async b=>{
    if(active.picker.marked)active.picker.take();
    if(id!==value(source(node),"image"))throw Error("底图已切换，请重新打开编辑器。");
    if(!single&&!red.box&&!orange.box)throw Error("请至少画一块红色或橙色选区。");
    if(green?.error){select(green);throw Error(green.error)}
    if(orange?.box&&green&&!green.text){
      select(green);
      if(!autoReference(false))return;
      status("已自动取色，请检查绿色样本，再点「应用到节点」。");return;
    }
    if(guide){
      for(const [key,el] of Object.entries(settings))set(guide,key,key==="模式"?el.value:+el.value);
    }
    if(!dirty&&src&&scheme!=="自己画选区"){d.close();return}
    let selected=data();
    finished=true;clearTimeout(timer);timer=null;b.disabled=true;layout.inert=true;
    try{
      store=store||await maskStore(api,id,false,scope);
      selected=await store.save(selected);
    }catch{alert("未能写入独立记录，已应用到节点。请另存工作流。")}
    set(node,"笔迹",JSON.stringify(selected));set(node,"方案","自己画选区");
    if(paletteNode)syncPalette(node,selected);
    d.close();
  },"primary");
}
