import {validTones,memoryKey} from "./skin_match.mjs";
import {smartPicker,preview,png} from "./selection.mjs";
import {captionControls,encodeOptions,detailOptions,termPicker,appendTerms} from "./caption.mjs?prompts=4";
import {captionHistory,validCaption} from "./caption_history.mjs";
import {AUTO_SETTINGS,skinPreviewJob} from "./sampling_settings.mjs?rev=20261222";
import {maskStore,restoreMask,drawingScheme} from "./mask_store.mjs?rev=20261222";
import {displacement,warpEditor,sleeveDemo} from "./warp.mjs";
import {exchangeControls,seedControls,transferResult,receiveResult} from "./exchange.mjs?rev=20261223";
import {archiveCurrent,service,stageOf} from "./versions.mjs?rev=20261222.3";
import {restoreResults,clearRestored,stagePreview,localGeneration} from "./last_result.mjs?rev=20261223";
import {registerInputImage,brushTypes,keepAlpha} from "./handoff_inputs.mjs?rev=20261222.3";
import {createViewport} from "./viewport.mjs";
import {editLayers,comparisonPeek} from "./layer_panel.mjs?rev=20261223";
import {standalone,stamp,scopeFor} from "./mask_layers.mjs";
import {editStageEdges} from "./stage_edges.mjs?rev=20261222.5";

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
const find=(node,name)=>node.graph?._nodes.find(n=>n.type==="Atelier"+name||
  (name==="Brush"&&n.type==="AtelierAdapterBrush"));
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
  if(find(node,"AnimaModel"))return "Anima Base 1.0";
  if(find(node,"ILModel"))return value(find(node,"ILModel"),"底模");
  const stage=find(node,"StageModel");
  if(stage)return value(stage,"模型");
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
function viewport(ui,width,height,draw,focus){
  return createViewport(button,ui,width,height,draw,focus).refresh;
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
    if(!v)return;
    const d=ctx(v).getImageData(0,0,w,h).data;
    for(let i=0;i<w*h;i++)m.data[4*i+n]=d[4*i+3]
  });
  for(let i=3;i<m.data.length;i+=4)m.data[i]=255;
  g.putImageData(m,0,0);return c.toDataURL().split(",")[1]
}
async function paint(node,api,auto=false){
  if(node.type!=="AtelierFoldCanvas")return editLayers(node,api,{panel,viewport,element,button,bounds,pack,source,value,widget,set,find,
    image,fileURL,presets,syncPalette},auto);
  const id=value(source(node),"image");
  if(!id)throw Error("请连接到加载图像节点并选好原图。");
  const img=await image(fileURL(api,id)),w=img.width,h=img.height;
  if(w*h>25000000)throw Error("请使用 2500 万像素以内的立绘。");
  let base=presets[value(node,"方案")],mode="修改",overlay=true,stroke,stack=[];
  let store=null;
  try{store=await maskStore(api,id,true)}catch(e){console.warn(e.message)}
  const data=value(node,"笔迹"),blank=()=>asCanvas(w,h);
  const layers=[blank(),blank(),blank(),blank()], [area,skin,ref,ink]=layers;
  const palette=["#ff374f","#ffa822","#06aa86"];
  const saved=layers.map(blank);
  let src,sk,savedMoves=[],moves=[];
  const warp=warpEditor(img);
  if(value(node,"方案")==="白袖示例"&&id==="Atelier_character.png"){
    savedMoves=await sleeveDemo(img,saved[0],saved[3]);
  }else if(base&&id==="Atelier_character.png"){
    const file=base==="soft"?"tie":base;
    src=new URL("./presets/"+file+".png",import.meta.url).href;
    sk=new URL("./presets/"+file+"-ink.png",import.meta.url).href
  }else if(!base&&data&&value(node,"方案")==="自己画选区"&&JSON.parse(data).id===id&&
      (!store||!JSON.parse(data).key||JSON.parse(data).key===store.key)){
    const prev=JSON.parse(data);base=prev.base;savedMoves=prev.moves||[];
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
  function pen(s){
    const {kind,pts,size,color}=s;
    if(kind==="推移"){moves.push(displacement(s,w,h));return}
    if(kind==="重置推移"){moves=[];return}
    if(kind==="清除草图"){ctx(ink).clearRect(0,0,w,h);return}
    if(kind==="清空"||s.op==="replace")moves=[];
    if(kind==="智能"){
      stamp(area,s.mask,s.x,s.y,s.op,palette[0]);
      if(s.op==="replace")ctx(ink).clearRect(0,0,w,h);
      if(s.op==="remove")stamp(ink,s.mask,s.x,s.y,s.op,palette[0]);
      return;
    }
    if(kind==="清空"){
      layers.forEach(c=>ctx(c).clearRect(0,0,w,h));
      return;
    }
    for(const n of ({"橡皮":[0,3],"修改":[0],"草图":[3]})[kind]){
      const g=ctx(layers[n]);g.save();if(kind==="橡皮")g.globalCompositeOperation="destination-out";
      g.lineJoin=g.lineCap="round";g.lineWidth=size;g.strokeStyle=palette[n]||color;
      g.beginPath();g.moveTo(...pts[0]);for(const p of pts)g.lineTo(...p);g.stroke();g.restore()
    }
  }
  const replay=()=>{
    moves=savedMoves.slice();
    layers.forEach((v,i)=>{ctx(v).clearRect(0,0,w,h);ctx(v).drawImage(saved[i],0,0)});
    stack.forEach(pen);
    if(mode==="推移")warp.rebuild(moves);
  };
  replay();
  const ui=panel("衣物编辑 · 红色选区　草图引导　推移原褶"),{bar,foot,msg,d}=ui;
  const persistence=element(ui.head,"small");
  persistence.style.color="#85d9ce";
  ui.head.querySelector("button").before(persistence);
  persistence.textContent=store?"按原图自动保存":"存储不可用 · 请另存工作流";
  let smart,tip=null;
  const showTip=()=>["修改","橡皮","推移","草图"].includes(mode);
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
    g.lineWidth=1.6/k;g.strokeStyle=erase?"#78faff":"#ffef8a";g.stroke();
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
      g.globalAlpha=layer===ink?1:(mode==="草图"?.16:.57);g.drawImage(layer,0,0)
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
  const modes=["智能选区","磁力套索","矩形","椭圆","修改","草图","推移","橡皮","移动"];
  for(const name of modes){
    tools[name]=button(bar,name,()=>{
      if(smart.active&&name===mode)return;
      if(smart.active&&smart.marked)smart.take();
      mode=name;ui.pan=name==="移动";overlay=true;tip=null;
      smart.activate(mode);
      if(showTip())ui.cv.style.cursor=ui.cursor="none";
      for(const [key,b] of Object.entries(tools))b.classList.toggle("active",key===mode);
      if(mode==="草图"){size.value=3;color.value="#6f6b86"}
      if(mode==="修改")size.value=16;
      if(mode==="推移"){size.value=100;warp.rebuild(moves)}
      for(const el of [color,size,px])el.style.display=smart.active?"none":"";
      if(mode!=="草图")color.style.display="none";
      size.oninput();status();refresh()
    })
  }
  const color=element(bar,"input");color.type="color";color.value="#252333";color.title="草图颜色";
  const size=element(bar,"input");Object.assign(size,{type:"range",min:1,max:420,value:16});
  const px=element(bar,"label");size.oninput=()=>px.textContent=size.value+" px";size.oninput();
  const status=()=>{
    if(mode==="磁力套索"){
      msg.textContent="滚轮缩放 · 空格拖动平移 · Backspace 撤点 · Esc 放弃当前路径";
      return;
    }
    msg.textContent=mode==="推移"?"拖动旧折痕 · 圆圈为影响直径 · 预览强度 1 · 最终只回贴红区 · 已推移 "+moves.length+" 次":
      "红色涂衣料，草图画方向。推移独立保存，原图 / 选区可看原画。";
  };
  let timer,finished=false,epoch=0;
  function record(){
    const box=bounds(area);
    if(!box)return;
    const reset=stack.findLastIndex(s=>s.kind==="清空"||s.op==="replace");
    return {id,base:reset<0?base:"",box,m:pack([area,skin,ref],w,h),ink:bounds(ink)?ink.toDataURL().split(",")[1]:"",moves};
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
  smart=smartPicker({ui,img,api,refresh,button,element,hasDrawing:!!src&&value(node,"方案")==="自己画选区",
    commit:s=>{stack.push(s);update()}});
  const undo=()=>{if(smart.active&&smart.marked){smart.undo();return}stack.pop();update()};
  button(foot,"原图 / 选区",()=>{overlay=!overlay;refresh()});button(foot,"撤销",undo);
  for(const kind of ["清除草图","重置推移","清空"])button(foot,kind,()=>{
    if(kind==="清空")smart.clear();stack.push({kind});update()
  });
  d.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="z"){e.preventDefault();undo()}});
  ui.start=(p,e)=>{overlay=true;if(smart.active){smart.start(p,e);return}
    if(e.button!==0)return;
    tip=p;
    stroke={kind:mode,pts:[p,[p[0]+.01,p[1]]],size:+size.value,color:color.value};
    stack.push(stroke);if(mode!=="推移")pen(stroke)};
  ui.hover=(p,e)=>{
    if(!showTip())return smart.hover(p,e);
    tip=p;return true;
  };
  ui.leave=()=>{const visible=showTip()&&!!tip;tip=null;return visible};
  ui.move=(p,e)=>{if(smart.active){smart.move(p,e);return}if(!stroke)return;stroke.pts.push(p);
    tip=p;
    if(mode==="推移")return;
    pen({...stroke,pts:stroke.pts.slice(-2)})};
  ui.end=()=>{if(smart.active){smart.end();return}
    if(stroke?.kind==="推移"){
      const [x,y,r,b]=displacement(stroke,w,h);
      if(Math.hypot(x-r,y-b)<.5||moves.length>=160)stack.pop();
    }
    stroke=null;update()};
  button(foot,"应用到节点",async b=>{
    if(smart.active&&smart.marked)smart.take();
    if(id!==value(source(node),"image"))throw Error("底图已经切换，请重新打开编辑器。");
    if(!stack.length&&(src||savedMoves.length)&&value(node,"方案")!=="自己画选区"){d.close();return}
    let applied=record();
    if(!applied)throw Error("请先画出修改区域。");
    finished=true;clearTimeout(timer);timer=null;
    b.disabled=true;ui.cv.style.pointerEvents="none";
    persistence.textContent="正在保存本图蒙版…";
    try{
      store=store||await maskStore(api,id,true);
      applied=await store.save(applied);
    }catch(e){
      alert("本图独立保存失败，仍将应用到节点。请另存工作流以保留选区。");
    }
    set(node,"笔迹",JSON.stringify(applied));set(node,"方案","自己画选区");
    d.close()
  },"primary");
  tools[auto?"智能选区":"修改"].click()
}

const files={arm:"Skin_LeftSleeve.png",leg:"Skin_RightLeg.png",wrap:"Cord_Wrap.png",badge:"Sapphire.png",tie:"Tie_Satin_Clean.png",soft:"Tie_Soft_Clean.png"};
const keyOf=n=>presets[value(n,"方案")]||"custom";
export function restorePreviews(graph,app,api){
  const save=graph?._nodes?.find(n=>n.type==="AtelierSave");
  const brush=save&&find(save,"Brush");
  if(brush)restoreResults(save,app,api,widget(source(brush),"image"));
}
async function visual(node,api,app){
  const layering=node.type==="AtelierLayerSave";
  const brush=find(node,layering?"LayerBrush":"Brush"),input=widget(source(brush),"image"),id=input?.value;
  const previous=!layering&&!node.caOutput&&await restoreResults(node,app,api,input);
  if(input?.value!==id||!node.graph?._nodes.includes(node))return;
  const job=keyOf(brush),stored=node.caOutput||previous,run=node.caRun||stored?.run;
  const labels=[["原图",fileURL(api,id)]];
  if(stored)labels.push([stored.archived?"已留档成品 · "+stored.filename:"上次运行的成品",
    stored.url||fileURL(api,stored.filename,stored.type,stored.subfolder)]);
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
  const ui=panel(layering?"原图与独立图层 · 棋盘格表示透明背景":"原图与成品 · 运行前可查看随附示例的历史对照"),{bar,msg,foot,d,cv}=ui;
  function menu(index){
    const m=element(bar,"select");labels.forEach(([label],i)=>m.add(new Option(label,i)));
    m.value=index;m.onchange=load;return m
  }
  const left=menu(0),right=menu(1);let pair=false,split=.5,images=[],refresh,peek,rev=0;
  const boxes={arm:[1226,665,218,275],leg:[906,815,415,1220],wrap:[920,510,555,350],tie:[1136,315,240,366],badge:[1329,395,164,184]};
  function focus(){
    if(job==="custom"&&value(brush,"方案")===drawingScheme(value(brush,"方案"))){
      const raw=value(brush,"笔迹");
      if(raw)try{
        const record=JSON.parse(raw);
        if(record.id===id&&Array.isArray(record.box))return record.box;
      }catch{return}
    }
    return boxes[job==="soft"?"tie":job]
  }
  async function load(){
    const token=++rev;
    try{
      const picks=[left.value,right.value];
      const list=await Promise.all(picks.map(i=>image(labels[i][1])));
      if(token!==rev||!d.open)return;
      if(list[0].width!==list[1].width||list[0].height!==list[1].height)throw Error();
      images=list;
      msg.textContent="拖动分界线 · 空格平移 · 滚轮缩放";
      if(!refresh){
        refresh=viewport(ui,list[0].width,list[0].height,(g,k,x)=>{
          const line=(cv.width*(pair?.5:split)-x)/k;
          images.forEach((im,i)=>{
            g.save();g.beginPath();
            g.rect(i?line:-x/k,-100000,i?cv.width/k:line+x/k,200000);g.clip();
            if(pair)g.translate((i?1:-1)*cv.width/(4*k),0);
            g.drawImage(im,0,0);
            if(pair)peek?.draw(g,null,i);
            g.restore();
          });
          if(!pair)peek?.draw(g);
          g.fillStyle="#e4d9ff";g.fillRect(line,-100000,2/k,200000)
        },focus);
        if(!layering){
          const original=list[picks.indexOf("0")];
          peek=comparisonPeek(ui,brush,api,{element,bounds,value,find,image,fileURL,presets},{id,original,refresh});
        }
      }
      refresh()
    }catch{msg.textContent="图片缺失或尺寸不匹配，请重新选图或运行工作流。"}
  }
  ui.start=ui.move=(_,e)=>{split=Math.max(0,Math.min(1,e.offsetX/cv.width))};
  button(bar,"并排 / 滑动",()=>{pair=!pair;refresh()});
  button(foot,"保存右图",()=>{const a=document.createElement("a");a.href=labels[right.value][1];a.download="Atelier.png";a.click()});
  button(foot,"用右图继续改",async()=>{
    if(!images.length||!msg.textContent.startsWith("拖动"))return;
    const stage=stageOf(node);
    if(stage&&right.value==="0"){d.close();await paint(brush,api);return}
    if(!confirm(stage?"在 "+stage+" 用右图继续修改？带入该成品生成时的蒙版和手绘边缘，保留当前提示词。":
      layering?"把右图设为原图并重新选择范围？续修图层时保留已有 Alpha。":"把右图设为新原图并清空笔迹和提示词？已保存的成品不受影响。"))return;
    let name;
    if(stored&&run&&right.value==="1"){
      const row=await archiveCurrent(api,node,run);
      if(!row)return;
      const index=row.images.findIndex(im=>im.name===stored.filename);
      if(index<0)throw Error("未找到对应版本中的图片，请从版本树选择。");
      if(stage){
        const carry=await transferResult(api,row,index,stage);
        if(!carry.record)throw Error("该版本没有分步蒙版，请从版本树选择对应的分步成品。");
        receiveResult(node,brush,carry,{widget,set,source});
        d.close();await paint(brush,api);return;
      }
      name=await service(api,"transfer",{id:row.id,index});
    }else{
      if(stage)throw Error("找不到右图对应的版本，已保留当前蒙版。请从版本树选择成品续修。");
      const r=await fetch(labels[right.value][1]);if(!r.ok)throw Error("未找到右图。");
      const data=new FormData();data.append("image",await r.blob(),"Atelier_"+crypto.randomUUID()+".png");
      data.append("type","input");const u=await api.fetchApi("/upload/image",{method:"POST",body:data});
      if(!u.ok)throw Error("未能把成品复制到输入目录。");
      name=(await u.json()).name;
    }
    const src=source(brush);
    registerInputImage(widget(src,"image"),name);
    set(src,"image",name);set(brush,"笔迹","");set(brush,"方案",drawingScheme(value(brush,"方案")));
    if(layering&&right.value==="1")set(find(node,"ExtractLayer"),"提取方式",keepAlpha);
    const p=find(node,"Prompt"),t=find(node,"Palette"),s=find(node,"Settings");
    set(p,"目标描述","");set(p,"额外排除","");set(p,"内容","跟随示例");set(p,"使用方式","自动识别中英文");
    set(s,"肤色模式",AUTO_SETTINGS);set(s,"修改幅度",0);set(s,"先淡化旧部件",AUTO_SETTINGS);
    if(t?.caTone){set(t,"保存值",t.caTone);set(t,"来源","使用保存值")}
    node.caRun=null;node.caOutput=null;d.close();await paint(brush,api)
  },"primary");
  await load()
}
const promptField=node=>node.type==="AtelierRegionGuide"?"局部描述":"目标描述";
export function bindGenerationCaption(graph,app,api){
  const stage=stagePreview(graph);
  if(!stage)return;
  const {preview,prompt}=stage;
  const label="框选反推 · 追加到正向 / 反向";
  if(widget(preview,label))return;
  const shortcut=preview.addWidget("button",label,null,async()=>{
    try{await reversePrompt(prompt,api,app,true)}catch(e){alert(e.message)}
  },{serialize:false});
  shortcut.serialize=false;
}

async function reversePrompt(node,api,app,generated=false){
  const target=promptField(node),local=target==="局部描述";
  const stage=!local&&stagePreview(node.graph);
  if(generated&&stage?.prompt!==node)throw Error("找不到当前工作流的局部生成图与 04 提示词节点。");
  const ui=panel(generated?"局部生成图反推 · 追加到 04":(local?"C04b 衔接区":"C04 主提示词")+" · 图片反推"),{d,bar,cv,foot,msg}=ui;
  d.style.width="min(94vw,1340px)";
  cv.style.height="clamp(230px, 100vh - 394px, 720px)";cv.style.cursor="crosshair";
  const viewBar=element(d,"nav");bar.after(viewBar);
  Object.assign(ui,{viewBar,focusLabel:"选区放大",keepVisible:true,preserveView:true,cursor:"crosshair"});
  element(d,"style",".ca-native .ca-readout{font-variant-numeric:tabular-nums;color:#96e3da;margin-left:auto}.ca-native button:disabled{opacity:.5;cursor:default}.ca-native .ca-percent{width:58px;text-align:center;font-variant-numeric:tabular-nums}");
  const ref=element(bar,"input");ref.type="file";ref.accept="image/*";ref.style.display="none";
  const active=find(node,"Brush")||find(node,"FoldCanvas");
  const input=active&&widget(source(active),"image"),id=input?.value;
  const history=!generated&&captionHistory(node,api.user);
  let original;
  if(generated){
    element(bar,"span","拖框选中一个细节，尽量避开周围内容。仅将选区交给本机 Qwen 识别。");
  }else{
    if(stage?.prompt===node)button(bar,"局部生成图",()=>{d.close();return reversePrompt(node,api,app,true)});
    original=button(bar,"当前立绘",()=>load());
    button(bar,"选择参考图",()=>ref.click());
  }
  function menu(label,opts){
    const v=element(bar,"select");v.setAttribute("aria-label",label);
    for(const [key,name] of Object.entries(opts))v.add(new Option(name,key));
    return v;
  }
  const config=generated?null:captionControls({node,ui,element,button,menu,anima:selectedModel(node)==="Anima Base 1.0"});
  const run=button(bar,generated?"反推选区":"开始反推",describe,"primary");
  const picks=generated&&element(d,"nav");
  if(generated){
    picks.className="ca-terms";
    element(d,"style",`
.ca-native .ca-terms:empty{display:none}
.ca-native .ca-terms button{border-radius:16px;font-size:13px;padding:3px 12px;overflow-wrap:anywhere}
.ca-native .ca-terms button[aria-pressed=true]{background:#17443e;color:#abf5e2;border-color:#4aa894}
.ca-native .ca-terms button[aria-pressed=true]::before{content:"✓ ";font-weight:bold}
.ca-native .ca-neg{background:#592f40;border-color:#bf7087}
.ca-native .ca-neg:hover{background:#78405a;border-color:#ff99b2}`);
  }
  const answer=element(d,"textarea");answer.style.marginTop="10px";
  answer.placeholder=generated?"可直接填词，或框选后点「反推选区」。只追加这里的内容，保留已有提示词。":
    "反推结果可编辑，确认后写入"+(local?" C04b 局部描述。":" C04 目标描述。");
  if(generated)answer.style.minHeight="64px";
  answer.setAttribute("aria-label","反推结果");
  d.append(foot);
  let img,picture,rect,drag,busy=false,seq=0;
  ui.initialView=()=>img&&[0,0,img.width,img.height];
  msg.style.overflowWrap="anywhere";
  const hint="滚轮围绕鼠标缩放 · 空格拖动或中键平移 · 拖框后可移动、拉边或拖角";
  // Store the rectangle in source pixels. Only the view transform changes on zoom.
  const draw=viewport(ui,0,0,(g,k,x,y)=>{
    g.imageSmoothingEnabled=k<3;
    g.drawImage(img,0,0);
    percent.textContent=Math.round(k*100)+"%";
    ui.view.local.disabled=clear.disabled=!rect||busy;
    if(generated)run.disabled=busy||!rect;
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
    config?.lock(v);
    for(const el of bar.querySelectorAll("button,select"))el.disabled=v;
    for(const el of d.querySelectorAll("footer button,.ca-terms button"))el.disabled=v;
    for(const el of viewBar.querySelectorAll("button"))el.disabled=!img;
    ui.view.local.disabled=clear.disabled=!rect||busy;
    if(original)original.disabled=v||!id;
    run.disabled=v||!img||(generated&&!rect);answer.disabled=v;
  }
  async function decode(blob){
    const url=URL.createObjectURL(blob);
    try{
      const next=await image(url);
      if(next.width*next.height>25000000)throw Error("参考图过大");
      return next;
    }finally{URL.revokeObjectURL(url)}
  }
  async function previousCaption(){
    const saved=await history.read();
    if(!saved)return;
    try{
      const next=await decode(saved.blob);
      if(validCaption(saved,next.width,next.height))return {...saved,img:next};
    }catch(error){console.warn("无法恢复上次反推的图片",error)}
  }
  async function load({file,restore=false}={}){
    const token=++seq;
    lock(true);
    try{
      const saved=generated?await localGeneration(api,app,stage,input):restore?await previousCaption():null;
      if(token!==seq||!d.open)return;
      const name=saved?.name||file?.name||id;
      let blob=saved?.blob||file;
      if(!blob){
        if(!id){msg.textContent="请选择一张本地参考图。";return}
        const res=await api.fetchApi("/view?"+new URLSearchParams({filename:id,type:"input"}),{cache:"no-store"});
        if(!res.ok)throw Error("无法读取当前立绘");
        blob=await res.blob();
      }
      const next=saved?.img||await decode(blob);
      if(token!==seq||!d.open)return;
      img=next;picture={blob,name,run:saved?.run};drag=null;
      rect=saved?.rect??null;answer.value=saved?.text??"";cv.setAttribute("aria-label",name);
      if(ui.pan)pan.click();
      ui.view.setSize(img.width,img.height);
      msg.textContent=generated?name+" · 滚轮缩放，空格拖动平移。":
        saved?"已恢复上次反推 · "+name+"。可调整选区重新反推，或直接编辑结果。":hint;
    }catch(e){if(token===seq)msg.textContent=generated?e.message:"读取图片失败，请另选 2500 万像素以内的参考图。"}
    finally{if(token===seq)lock(false)}
  }
  ref.onchange=async()=>{
    const file=ref.files[0];if(!file)return;
    try{await load({file})}finally{ref.value=""}
  };
  async function describe(){
    if(!img||busy||(generated&&!rect))return;
    const settings=generated?detailOptions:config.save();
    const snapshot={...picture,rect:rect?.slice()??null};
    lock(true);msg.textContent=(generated?"Qwen":config.name())+" 正在本机识图… 首次加载可能需要几十秒。";
    try{
      const body=await png(preview(img,snapshot.rect||[0,0,img.width,img.height],settings.edge));
      const r=await api.fetchApi("/character_atelier/describe/v2",{
        method:"POST",body,headers:{"Content-Type":"image/png","X-Atelier-Options":encodeOptions(settings)}});
      if(!r.ok)throw Error(r.status===404?"请重启 ComfyUI 后端加载反推功能。":(await r.text()).slice(0,160));
      const {text}=await r.json();
      if(typeof text!=="string"||!text.trim())throw Error("未获得有效的反推结果，请重试。");
      if(!d.open)return;
      if(generated){
        termPicker({box:picks,answer,button},text);
        msg.textContent="默认选中首项。点击词组增减，也可直接编辑。仅追加文本框内的内容。";
        return;
      }
      answer.value=text;
      const stored=await history.save({...snapshot,text});
      msg.textContent=(stored?"":"本次反推仅在当前页面保留。")+"可先编辑结果，再选择写入位置。";
    }catch(e){msg.textContent=e.message}
    finally{lock(false)}
  }
  function apply(append,field=target){
    const text=answer.value.trim();
    if(busy||!text)throw Error("请等待反推完成或填写提示词。");
    if(generated&&(stagePreview(node.graph)?.prompt!==node||input?.value!==id||
       (picture?.run&&stage.save.caRun!==undefined&&stage.save.caRun!==picture.run)))
      throw Error("工作流、原图或生成结果已切换，请重新打开。");
    if(!widget(node,field)||node.inputs?.some(i=>i.name===field&&i.link!=null))
      throw Error(field+" 不可直接编辑，请检查节点连线。");
    const prev=value(node,field)||"";
    let next=text;
    if(append&&generated)next=appendTerms(prev,text);
    else if(append&&prev.trim())next=prev.trim()+", "+text;
    if(next===prev){msg.textContent="这些词已在「"+field+"」中。";return}
    node.graph?.beforeChange?.();
    set(node,field,next);
    node.graph?.afterChange?.();
    d.close();
  }
  button(foot,generated?"追加到正向":local?"追加到局部描述":"追加到目标",()=>apply(true),generated?"primary":"");
  if(widget(node,"额外排除"))button(foot,"追加到反向",()=>apply(true,"额外排除"),generated?"ca-neg":"");
  if(!generated)button(foot,"替换"+target,()=>apply(false),"primary");
  if(generated)msg.textContent="正在读取本轮回贴前的局部生成图…";
  await load({restore:!generated});
}

async function promptOnly(node,api){
  const target=promptField(node),local=target==="局部描述";
  const ui=panel((local?"C04b 衔接区":"C04 主提示词")+" · 试写提示词"),{d,cv,msg,foot}=ui;cv.hidden=true;cv.style.display="none";
  const boxes=["正向","负向"].map(text=>{const l=element(d,"label",text),t=element(d,"textarea");t.setAttribute("aria-label",text);return t});
  d.append(foot);msg.textContent="正在转换。首次加载约需半分钟。";
  const k=find(node,"Brush")||find(node,"FoldCanvas");
  const base=value(k,"方案")==="自己画选区"&&value(k,"笔迹")&&JSON.parse(value(k,"笔迹")).base;
  const task=base?"draw_"+base:keyOf(k);
  const inputs={任务:task,模型名:selectedModel(node),目标描述:value(node,target)};
  for(const key of ["内容","分级","额外排除","使用方式"])inputs[key]=value(node,key);
  const prompt={1:{class_type:local?"AtelierLocalPrompt":"AtelierPrompt",inputs},2:{class_type:"PreviewAny",inputs:{source:["1",0]}},3:{class_type:"PreviewAny",inputs:{source:["1",1]}}};
  try{
    // ComfyUI includes cached preview text in history only for identified clients.
    const req=await api.fetchApi("/prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt,client_id:crypto.randomUUID()})});
    const id=(await req.json()).prompt_id;if(!id)throw Error("无法提交提示词。");
    for(let n=0;n<450&&d.open;n++){
      await new Promise(r=>setTimeout(r,650));
      const result=(await(await api.fetchApi("/history/"+id)).json())[id];if(!result)continue;
      if(!result.outputs["2"]||!result.outputs["3"])throw Error(result.status.messages.find(m=>m[0]==="execution_error")?.[1].exception_message||"请填写描述。");
      boxes.forEach((b,i)=>b.value=result.outputs[i+2].text[0]);
      msg.textContent=local?"应用后只更新 C04b 并切到英文直通。需开启衔接且蓝区非空才参与生成。":"可编辑两栏。应用会替换原文字并切到英文直通，保留当前模型前缀。";
      button(foot,"应用两栏",()=>{set(node,target,boxes[0].value);set(node,"额外排除",boxes[1].value);set(node,"使用方式","完整英文直通");d.close()},"primary");
      return
    }
    msg.textContent="等待超时，请检查队列。"
  }catch(e){msg.textContent=e.message}
}
async function previewSkin(node,app,api){
  const {output}=await app.graphToPrompt();
  const {prompt,origin,box,mode}=skinPreviewJob(output,node.id);
  const ui=panel("打底预览 · "+mode),{d,bar,cv,msg}=ui;
  msg.textContent="正在计算原图尺寸的打底，不载入模型、不生成成品。";
  try{
    const res=await api.fetchApi("/prompt",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({prompt,client_id:crypto.randomUUID()})});
    const job=await res.json();
    if(!res.ok||!job.prompt_id)throw Error(job.error?.message||"预览提交失败，请检查打底输入。");
    for(let i=0;i<300&&d.open;i++){
      await new Promise(resolve=>setTimeout(resolve,400));
      const row=(await (await api.fetchApi("/history/"+job.prompt_id)).json())[job.prompt_id];
      if(!row)continue;
      const files=["skinPreview","knownPreview"].map(key=>row.outputs?.[key]?.images?.[0]);
      if(files.some(v=>!v))throw Error(row.status?.messages?.find(m=>m[0]==="execution_error")?.[1].exception_message||"没有获得预览图。");
      const images=await Promise.all([fileURL(api,origin),...files.map(v=>fileURL(api,v.filename,v.type,v.subfolder))].map(image));
      if(!d.open)return;
      let index=1;
      ui.pan=true;ui.cursor="grab";cv.style.cursor=ui.cursor;
      const refresh=viewport(ui,images[0].width,images[0].height,g=>g.drawImage(images[index],0,0),()=>box);
      const names=["原图","打底结果","已有皮肤"];
      const buttons=names.map((name,i)=>button(bar,name,()=>show(i)));
      function show(i){
        index=i;
        buttons.forEach((b,j)=>{b.classList.toggle("primary",i===j);b.setAttribute("aria-pressed",String(i===j))});
        cv.setAttribute("aria-label",names[i]);
        msg.textContent=i===2?"白色表示保留原图结构的参考范围，仍允许重绘。原图直通不生成参考蒙版。":
          "切换查看同一位置。滚轮缩放，拖动平移。只预览已应用到 B02 的选区。";
        refresh();
      }
      show(1);return;
    }
    if(d.open)throw Error("预览等待超时，请检查运行队列。");
  }catch(e){msg.textContent=e.message}
}

export function controls(node,name,app,api){
  const btn=(text,fn)=>{const b=node.addWidget("button",text,null,async()=>{try{await fn()}catch(e){alert(e.message)}},{serialize:false});b.serialize=false};
  const onResult=run=>{const original=node.onExecuted;node.onExecuted=function(data){original?.call(this,data);run(data)}};
  if(name==="AtelierSkinStage"||name==="AtelierClothStage"){
    const w=widget(node,"手绘边缘");
    if(w){w.type="hidden";w.hidden=true;w.computeSize=()=>[0,-4];if(w.inputEl)w.inputEl.style.display="none"}
    btn("编辑边缘图 · 预览 / 补线 / 擦除",()=>editStageEdges(node,app,api,{
      panel,element,button,set,value,find,source,image,fileURL,comparisonPeek,bounds,presets
    }));
  }
  if(brushTypes.includes(name)||standalone[name]){
    const w=widget(node,"笔迹");
    if(w){w.type="hidden";w.hidden=true;w.computeSize=()=>[0,-4];if(w.inputEl)w.inputEl.style.display="none"}
    const fold=name==="AtelierFoldCanvas";
    if(!fold)btn(standalone[name]?"编辑独立蒙版":name==="AtelierLayerBrush"?"分层编辑 · 红 / 橙 / 绿":"分层编辑 · 画选区与衔接",()=>paint(node,api));
    btn("智能选区 · 点选 / 框选 / 磁力套索",()=>paint(node,api,true));
    if(fold)btn("画选区 · 草图 · 推移",()=>paint(node,api));
    btn("恢复本图蒙版 / 草稿",()=>restoreFor(node,api,true,false));
    const connection=node.onConnectionsChange;
    node.onConnectionsChange=function(...args){
      const result=connection?.apply(this,args);
      if(args[0]===1&&args[2])queueMicrotask(()=>bindMask(this,api));
      return result;
    };
  }
  if(name==="AtelierSkinBase")btn("预览打底 · 无需采样",()=>previewSkin(node,app,api));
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
  if(name==="AtelierPrompt"||name==="AtelierRegionGuide"){
    const goal=widget(node,promptField(node))?.inputEl, negative=widget(node,"额外排除")?.inputEl;
    if(goal)goal.placeholder=name==="AtelierRegionGuide"?"局部描述 · 输入中文、英文或从参考图反推。仅用于蓝色衔接区。":"目标描述 · 写中文、英文或从参考图反推。示例可留空。";
    if(negative)negative.placeholder="额外排除 · 可选，填写不希望出现的内容";
    btn("图片反推 · 原图 / 参考图",()=>reversePrompt(node,api,app));
    btn("只试提示词 · 可修改英文",()=>promptOnly(node,api));
  }
  if(name==="AtelierSave"||name==="AtelierLayerSave"){
    onResult(d=>{clearRestored(node,false);node.caOutput=d.images?.[0]});
    btn("前后对比 · 用成品继续改",()=>visual(node,api,app));
  }
  if(name==="AtelierExchange"||name==="AtelierSave"||name==="AtelierLayerSave")
    exchangeControls({node,app,api,btn,onResult,fileURL,widget,set,source});
  if(name==="AtelierSeedList")seedControls(node,btn,onResult,value,set);
}

function restoreFor(n,api,manual,changed){
  return restoreMask(n,api,source,value,set,manual,changed,n.type==="AtelierBrush"?syncPalette:null,scopeFor(n.type));
}

// One LoadImage can feed several independent mask nodes. On a switch, discover
// the current connections instead of retaining removed nodes in the callback.
const bindings=new WeakMap();
function bindMask(n,api){
  if(!n.graph)return;
  const image=widget(source(n),"image"),scheme=widget(n,"方案");
  if(!image||!scheme||bindings.get(n)===image)return;
  const restore=(target,changed)=>{
    if(changed&&["AtelierBrush","AtelierAdapterBrush"].includes(target.type)){
      clearRestored(find(target,"Save"));
      const stage=find(target,"SkinStage")||find(target,"ClothStage");
      if(stage){
        const lines=value(stage,"手绘边缘"),ink=value(target,"笔迹");
        if(lines&&JSON.parse(lines).id!==image.value)set(stage,"手绘边缘","");
        // The receiver installs the archived strokes before switching the file.
        if(ink&&JSON.parse(ink).id===image.value)return;
      }
    }
    return restoreFor(target,api,false,changed).catch(e=>console.warn("本图蒙版未恢复",e.message));
  };
  if(!bindings.has(n)){
    const onScheme=scheme.callback;
    scheme.callback=function(...args){
      n.properties.restoreImageMask=scheme.value===drawingScheme(scheme.value);
      return onScheme?.apply(this,args);
    };
  }
  const switched=bindings.has(n);
  bindings.set(n,image);
  if(!image.atelierMaskHook){
    const original=image.callback,graph=n.graph;
    let last=image.value;
    image.atelierMaskHook=true;
    image.callback=function(...args){
      const result=original?.apply(this,args);
      if(last!==image.value){
        last=image.value;
        queueMicrotask(()=>{
          for(const target of graph._nodes)
            if(bindings.get(target)===image&&widget(source(target),"image")===image)restore(target,true);
        });
      }
      return result;
    };
  }
  restore(n,switched);
}

export function bindImageMasks(graph,api){
  for(const n of graph?._nodes||[]){
    if(brushTypes.includes(n.type)||standalone[n.type])bindMask(n,api);
  }
}
