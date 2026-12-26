import {MaskLayer,RedMask,OrangeMask,GreenMask,standalone,roles,scopeFor} from "./mask_layers.mjs";
import {memoryKey,validTones} from "./skin_match.mjs";
import {smartPicker} from "./selection.mjs";
import {maskStore,splitScheme,drawingScope,drawingScheme} from "./mask_store.mjs?rev=20261222";
import {layerPeek} from "./layer_peek.mjs?rev=20261222";
import {SeamMask} from "./seam.mjs?rev=20261222";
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
.ca-native.am-peeking .am-pane canvas{outline:2px solid #61c5cd}
.ca-native .am-pane canvas{height:clamp(245px,100vh - 336px,740px);cursor:crosshair}
.ca-native .am-pane nav{margin:0 0 9px;gap:6px}
.ca-native .am-pane nav button,.ca-native .am-pane nav select{padding:5px 9px}
.ca-native .am-pane .am-erase-selection:enabled{background:#233d50;border-color:#5aa9c5;color:#c4f4ff}
.ca-native .am-pane .am-erase-selection:enabled:hover{background:#2b566c}
.ca-native .am-pane .am-opts{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:9px;padding:8px 10px;background:#202a36;border-radius:8px;border-left:3px solid var(--role)}
.ca-native .am-opts label{display:flex;gap:5px;align-items:center}
.ca-native .am-opts .am-overlap{color:#a6f1dc;cursor:pointer}
.ca-native .am-overlap input{accent-color:var(--role);width:16px;height:16px}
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

function createLayers(w,h,type,readOnly){
  if(readOnly)return roles.map((_,index)=>new MaskLayer(w,h,index));
  if(type==="AtelierLayerBrush")return [
    new MaskLayer(w,h,0,"红色 · 提取范围","沿布料外缘选取。包含薄纱和刺绣，选区外透明。"),
    new MaskLayer(w,h,1,"橙色 · 加厚","只在红区内生效。标出要保留原色的实线、刺绣和厚边。"),
    new MaskLayer(w,h,2,"绿色 · 排除","排除饰物或穿过布料的物体。与红橙重叠时优先排除。")
  ];
  const singleClass={edit:RedMask,skin:OrangeMask,ref:GreenMask}[standalone[type]];
  return singleClass?[new singleClass(w,h)]:[new RedMask(w,h),new OrangeMask(w,h),new GreenMask(w,h)];
}

// Both dialogs use the applied B02 record. Other workflows can have different
// selections for the same image, so the store is only used to verify its key.
async function loadLayerData(node,api,{value,find,image,presets},id,img,readOnly=false){
  const {width:w,height:h}=img;
  if(w*h>25000000)throw Error("请使用 2500 万像素以内的立绘。");
  const single=standalone[node.type];
  const scheme=value(node,"方案"),raw=value(node,"笔迹");
  const split=scheme===splitScheme,ilSkin=node.type==="AtelierILSkinBrush";
  const previous=scheme===drawingScheme(scheme)&&raw?JSON.parse(raw):null;
  let store;
  if(!readOnly||previous?.key){
    try{store=await maskStore(api,id,false,drawingScope(scheme,scopeFor(node.type)))}catch(e){console.warn(e.message)}
  }
  let base=presets[scheme]||"",src,ink,record;
  if(base&&id==="Atelier_character.png"){
    const file=base==="soft"?"tie":base;
    src=new URL("./presets/"+file+".png",import.meta.url).href;
    ink=new URL("./presets/"+file+"-ink.png",import.meta.url).href;
  }else if(previous&&previous.id===id&&previous.m&&(!previous.key||!store||previous.key===store.key)){
    record=previous;base=previous.base||"";src="data:image/png;base64,"+previous.m;
    if(previous.ink)ink="data:image/png;base64,"+previous.ink;
  }else base="";
  if(readOnly&&!src)throw Error("当前原图没有匹配的 B02 蒙版，请先应用选区。");
  const layers=split?[new MaskLayer(w,h,0,"红色 · 重绘范围","先画完整范围。仅红色覆盖的部分由模型补画皮肤。"),
    new MaskLayer(w,h,2,"绿色 · 保护区","绿色覆盖处保留原图。已有皮肤可作为模型的周围参考。")]:createLayers(w,h,node.type,readOnly);
  const [red,orange,green]=roles.map(role=>layers.find(l=>l.role===role));
  if(split&&find(node,"ClothStage")){
    red.hint="圈选允许修改的衣料范围。03 节点可选择只画蓝带，或重画整个有效红区。";
    green.hint="绿色始终保护原图，不改变衣物颜色。";
  }
  if(src){
    const loaded=await image(src);
    if(loaded.width!==w||loaded.height!==h)throw Error("记录尺寸不匹配，请重新选择图片。");
    const raster=ctx(make(w,h));raster.drawImage(loaded,0,0);
    const pixels=raster.getImageData(0,0,w,h).data;
    for(const layer of layers)layer.load(pixels,record?.version);
    if(red?.ink&&ink)ctx(red.ink).drawImage(await image(ink),0,0);
  }
  // IL skin protection belongs to the final paste. Keep every painted seam editable.
  if(green)green.allowOverlap=split?ilSkin||(node.type==="AtelierAdapterBrush"&&value(node,"保护绿色")!==true):
    !single&&record?.allowGreenOverlap===true;
  // Keep old snapshots that still use an external band node on their old path.
  const hasSeam=split||(!single&&node.outputs?.some(o=>o.name==="衔接区")&&!find(node,"BoundaryBand"));
  const manual=hasSeam&&record?.seam?.mask?await image("data:image/png;base64,"+record.seam.mask):null;
  if(manual&&(manual.width!==w||manual.height!==h))throw Error("衔接区和原图尺寸不匹配。");
  let pixels;
  const original=()=>{
    if(!pixels){const c=ctx(make(w,h));c.drawImage(img,0,0);pixels=c.getImageData(0,0,w,h).data}
    return pixels;
  };
  const seam=hasSeam?new SeamMask(w,h,red,orange,green,original,record?.seam):null;
  if(seam){
    if(manual)ctx(seam.mask).drawImage(manual,0,0);
    if(split){
      seam.title="蓝色 · 衣缘衔接";
      seam.hint="在红区内沿衣缘画一条连续的带，给折边和接触阴影留出空间。";
      if(ilSkin){
        red.hint="红区内补皮肤，蓝带留给衣物。绿色不改变采样范围。";
        green.title="绿色 · 肤色参考";
        green.hint="涂在原图中肤色和光照合适的部位。红绿重叠处可重绘，红区外的绿色保留原图。";
      }else if(node.type==="AtelierAdapterBrush"){
        green.title="绿色 · 原图参考";
        green.hint=green.allowOverlap?"红区内可重绘，红区外只取参考。":"保护原像素。关闭 02 的保护绿色可重绘红绿重叠区。";
      }else if(find(node,"SkinReference")){
        green.title="绿色 · 皮肤参考与保护";
        green.hint="涂在重绘区附近、光照相似的原图皮肤上，避开衣料和高光。绿色保留原像素。";
      }
      layers.splice(1,0,seam);
    }else layers.push(seam);
  }
  return {layers,store,red,orange,green,seam,original,record,scheme,base,src,ilSkin};
}

export function comparisonPeek({d,head},node,api,helpers,{id,original,refresh}){
  const {element,bounds,image,fileURL}=helpers;
  return layerPeek({d,head,element,refresh,async loadLayers(){
    const img=original||await image(fileURL(api,id));
    const {layers,red,seam}=await loadLayerData(node,api,helpers,id,img,true);
    if(seam){
      red.box=bounds(red.mask);
      seam.refreshSources();
    }
    // Release the seam's source pixels once its mask is ready.
    return layers.map(({index,mask})=>({index,mask}));
  }});
}

export async function editLayers(node,api,helpers,startSmart=false){
  const {panel,element,button,bounds,pack,source,value,widget,set,find,image,fileURL,syncPalette}=helpers;
  const id=value(source(node),"image");
  if(!id)throw Error("请先连接 01 并选择原图。");
  const img=await image(fileURL(api,id)),w=img.width,h=img.height;
  const single=standalone[node.type];
  const extraction=node.type==="AtelierLayerBrush";
  const paletteNode=!single&&!extraction&&find(node,"Palette"),guide=!single&&!extraction&&find(node,"RedGuide");
  const dataSource=await loadLayerData(node,api,helpers,id,img);
  const {layers,red,orange,green,seam,original,record,scheme,base,src,ilSkin}=dataSource;
  const split=scheme===splitScheme,scope=drawingScope(scheme,scopeFor(node.type));
  const cloth=split&&find(node,"ClothStage"),skin=split&&find(node,"SkinStage");
  const whole=cloth&&value(cloth,"衣物范围")==="整个有效红区";
  const scopeTip=cloth?(whole?"整片衣物 · 改红区，蓝色仅引导轮廓":"衣缘 · 只改红蓝交叠部分"):
    skin?"皮肤 · 红区补皮肤，蓝带留给衣物":"";
  const stageTip=ilSkin?"红区补皮肤，蓝带留给衣物。#19 的绿色保护只影响回贴。":
    split&&green.allowOverlap?(scopeTip||"按红蓝分区重绘")+" · 绿区内也可重绘":
    scopeTip?scopeTip+(cloth?"，绿色保护原图":"，绿色参考并保护"):"";
  let {store}=dataSource;
  if(green&&!extraction&&!split){
    const saved=single?record?.skinMatch?.source==="saved":value(paletteNode,"来源")==="使用保存值";
    if(!single)green.hint="默认保护绿色。开启后只重绘红橙覆盖处，肤色仍取自原图或记忆色卡。";
    green.source=saved?"saved":record?.skinMatch?.source==="auto"?"auto":"manual";
    green.tones=saved?(value(paletteNode,"保存值")||record?.skinMatch?.tones||""):"";
  }
  const ui=panel(split?"B02 · 红蓝分区":extraction?"B02 · 提取选区":single?layers[0].title:"分层蒙版"),{d,head,foot,msg}=ui;
  ui.bar.remove();ui.cv.remove();element(d,"style",css);
  const persistence=element(head,"small");head.querySelector("button").before(persistence);
  persistence.textContent=store?"按原图保存":"请另存工作流";
  const layout=element(d,"div");layout.className="am-layout";d.append(foot);
  const aside=element(layout,"aside");aside.className="am-aside";
  let active,peek,mode="画笔",overlay=true,tip,stroke,timer,dirty=false,revision=0,finished=false;
  if(layers.length===4)layout.classList.add("am-four");
  const settings={};
  const combinedBox=()=>{
    const boxes=layers.filter(l=>single||l===red||(!extraction&&l===orange)).map(l=>l.box).filter(Boolean);
    if(!boxes.length)return green?.box;
    const x=Math.min(...boxes.map(v=>v[0])),y=Math.min(...boxes.map(v=>v[1]));
    return [x,y,Math.max(...boxes.map(v=>v[0]+v[2]))-x,Math.max(...boxes.map(v=>v[1]+v[3]))-y];
  };
  function data(){
    const box=combinedBox();
    const saved=green?.source==="saved";
    const skinMatch={source:green?.source||"manual",...(saved?{tones:green.tones}:{})};
    return {version:2,id,base:red?.task?.(base)||"",box:box||[0,0,w,h],
      m:pack(roles.map(k=>layers.find(l=>l.role===k)?.mask||null),w,h),
      ink:red?.ink&&bounds(red.ink)?red.ink.toDataURL().split(",")[1]:"",...(!extraction&&!split?{skinMatch}:{}),
      ...(!split&&green?.allowOverlap?{allowGreenOverlap:true}:{}),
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
    if(l===green&&!single&&!extraction&&!split){
      const source=l.source==="saved"?"记忆色卡":l.box?"已选取":"尚未选取";
      l.caption.textContent=source+(green.allowOverlap?" · 重叠可重绘":" · 优先保护");
    }
    if(l===seam){
      if(split){
        l.note.textContent=stageTip||(l.box?"C04b 描述衣料和接触阴影。第二遍只回贴红蓝重叠部分。":"不画蓝色时，整个有效红区补皮肤。");
        return;
      }
      l.caption.textContent=(l.manual?"手动":"自动")+" · "+(l.box?"已选取":"范围为空");
      l.note.textContent=(l.manual?"手动修整已保留。重算会替换手修，可撤销。":"自动跟随红橙选区。直接动笔可手修。")+
        (l.box?" 仅在 C04b 开启时生效。":green.allowOverlap?" 先在橙区外侧涂红色。":" 先在橙区外侧涂红色，并避开绿色。");
      l.widthInput.value=l.width;l.fadeInput.value=l.fade;
    }
  }
  function updateTone(){
    if(!green||extraction||split)return;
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
      ({auto:"自动样本 · 可用画笔、橡皮或套索微调",saved:"使用记忆肤色 · 编辑绿色后恢复原图取色",manual:"从原图的绿色选区取色"})[green.source]:
      "可先手动选取，或点「智能肤色匹配」。");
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
    status(l.title+(l===seam&&!split?"  ·  只保留红区内、橙区外且未被绿色保护的部分":"  ·  已更新"));
  }
  function autoReference(zoomToSample=true){
    if(green.picker.marked){
      status("先采纳绿色选区或点「重选」，再自动取色。",true);return false;
    }
    try{
      green.sample(original(),red,orange);
      changed(green);if(zoomToSample)green.ui.view.fit(green.box);
      status((green.allowOverlap?"已在原图取色。":"已避开红橙区域。")+"请检查自动选中的颜色是否来自皮肤。");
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
    status(extraction?"红色提取 · 橙色加厚 · 绿色排除":single?"当前工作区独立保存":
      split?stageTip||"红色补皮肤 · 红蓝交叠画衣缘 · 绿色保护":
      l===seam?"蓝色仅引导红区内的衔接细节 · 在 C04b 填写提示词":
      green.allowOverlap?"绿区可被红橙覆盖 · 橙色优先 · 仅绿色处保留原图":"绿色优先保护 · 可在绿色层允许红橙重绘重叠处");
    if(view)l.viewport.restore(view);
    else l.refresh();
  }
  function buildOptions(l,opts){
    if(extraction){
      if(l===red)button(opts,"全选可见区域",()=>{
        if(l.picker.marked)throw Error("请先采纳选区或重选。");
        const mask=make(w,h),g=ctx(mask),rgba=g.createImageData(w,h),pixels=original();
        // Select coverage once. Multiplying by a second copy would square alpha.
        for(let i=3;i<pixels.length;i+=4)rgba.data[i]=pixels[i]?255:0;
        g.putImageData(rgba,0,0);
        l.applySelection({kind:"智能",mask,x:0,y:0,op:"replace"});
        changed(l);
        if(l.box)l.ui.view.fit(l.box);
      });
      element(opts,"small",l===red?"先画范围，再用 C03 调整透光程度。":l===orange?
        "可选。保留原图 Alpha 模式下忽略橙色。":"可选。排除区不会被羽化扩回。");
      return;
    }
    if(l===seam){
      if(split){
          element(opts,"small","蓝色只在红色范围内生效。沿衣缘贴着皮肤的一侧画，避免中断或突然变宽。");
        return;
      }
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
      if(split){
        element(opts,"small",ilSkin?
          "#81 选「原图绿色选区」时，IP-Adapter 从 01 取样，含裁切框外。#19 开启「保护绿色」只在回贴时保留原像素。":
          node.type==="AtelierAdapterBrush"?
          "图像参考选择「原图绿色选区」时，读取 01 的绿色像素，含裁切框外。02 的保护开关独立控制哪些像素可改。":find(node,"SkinReference")?
          "第一遍采样参考裁切框内的绿色特征。不打底、不校色。参考次数设为 0 时仅保护。":
          "可选。绿色优先保护，保留原像素，不参与打底或校色。");
        return;
      }
      if(!single){
        const label=element(opts,"label");label.className="am-overlap";
        const toggle=element(label,"input");
        toggle.type="checkbox";toggle.checked=green.allowOverlap;
        label.append("允许红橙重绘绿区");
        toggle.onchange=()=>{
          green.allowOverlap=toggle.checked;
          changed(green);
          status(toggle.checked?"红橙覆盖处参与生成，纯绿色仍受保护。":"已恢复绿色优先保护，红橙笔迹仍保留。");
        };
      }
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
  else peek=layerPeek({d,head,layers,refresh:()=>{overlay=true;active.refresh()},element});
  select(layers[0]);
  for(const layer of layers)layer.tool("画笔");
  if(startSmart)active.tool("智能选区");
  if(red&&!extraction)red.note.textContent=split?stageTip||"先圈完整范围，再用蓝色标衣缘。C04 描述皮肤，C04b 描述衣缘。":guide?"无参考色时自动跳过红区修正。取样与校色只参考颜色，暖色衣物可能误匹配。":
    single?"可画普通草图、领带及绳索。":"绿色层允许重绘时，红绿重叠处的肤色会轻度校正。明确要画皮肤时请涂橙色。";
  if(orange&&!extraction)orange.note.textContent=single?"擦除当前层不会影响红色或绿色。":
    "应用后可在 D 组「新皮肤打底」预览。智能模式自动识别已有皮肤，绿色只需选取可靠的肤色样本。";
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
    if(extraction&&!red.box)throw Error("请用红色画出要提取的范围。");
    if(!single&&!red.box&&!orange?.box)throw Error(split?"请先画红色重绘范围。":"请至少画一块红色或橙色选区。");
    if(green?.error){select(green);throw Error(green.error)}
    if(!extraction&&orange?.box&&green&&!green.text){
      select(green);
      if(!autoReference(false))return;
      status("已自动取色，请检查绿色样本，再点「应用到节点」。");return;
    }
    if(guide){
      for(const [key,el] of Object.entries(settings))set(guide,key,key==="模式"?el.value:+el.value);
    }
    if(!dirty&&src&&scheme!==drawingScheme(scheme)){d.close();return}
    let selected=data();
    finished=true;clearTimeout(timer);timer=null;b.disabled=true;layout.inert=true;
    try{
      store=store||await maskStore(api,id,false,scope);
      selected=await store.save(selected);
    }catch{alert("未能写入独立记录，已应用到节点。请另存工作流。")}
    set(node,"笔迹",JSON.stringify(selected));set(node,"方案",drawingScheme(scheme));
    if(paletteNode)syncPalette(node,selected);
    d.close();
  },"primary");
}
