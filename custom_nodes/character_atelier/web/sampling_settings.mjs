import {drawingScheme} from "./mask_store.mjs?rev=20261222";

// Read the preset table from AtelierSettings' node definition. The UI never
// writes the resolved amount/seed back into their editable zero-valued fields.
export const AUTO_SETTINGS="自动（任务预设）";

// Build a separate, CPU-only job from the connected D07 branch. Never queue
// the full graph (which contains a sampler, a save node and version tracking).
export function skinPreviewJob(graph,id){
  const base=graph[id],prompt={};
  if(base?.class_type!=="AtelierSkinBase")throw Error("无法读取新皮肤打底节点。");
  const allowed=new Set(["LoadImage","LoadImageMask","AtelierBrush","AtelierOrangeMask","AtelierGreenMask",
    "AtelierPalette","AtelierSettings","AtelierSkinBase","MaskComposite"]);
  function include(key){
    if(Object.hasOwn(prompt,key))return;
    const node=graph[key];
    if(!allowed.has(node?.class_type))throw Error("预览仅支持本工作流的加载图像、蒙版、肤色和参数节点。");
    const inputs={...node.inputs};
    if(node.class_type==="AtelierSettings"&&Array.isArray(inputs.模型)){
      const loader=graph[inputs.模型[0]];
      if(loader?.class_type!=="AtelierModelLoader"||typeof loader.inputs.模型!=="string")
        throw Error("预览无法读取所选模型。");
      inputs.模型=loader.inputs.模型;
    }
    prompt[key]={class_type:node.class_type,inputs};
    for(const v of Object.values(inputs))if(Array.isArray(v))include(v[0]);
  }
  include(id);
  const origin=prompt[base.inputs.原图?.[0]]?.inputs.image;
  if(!origin)throw Error("请连接 01 原图。");
  const layer=prompt[base.inputs.新皮肤?.[0]];
  const brush=layer?.class_type==="MaskComposite"
    ? prompt[layer.inputs.destination?.[0]]?.inputs : layer?.inputs;
  const record=brush?.方案===drawingScheme(brush?.方案)&&brush.笔迹?JSON.parse(brush.笔迹):null;
  prompt.skinPreview={class_type:"PreviewImage",inputs:{images:[String(id),0]}};
  prompt.knownPreview={class_type:"MaskPreview",inputs:{mask:[String(id),1]}};
  return {prompt,origin,box:record?.box,mode:base.inputs.打底方式||"智能打底"};
}
const legacy="跟随示例";
const automatic=v=>v===AUTO_SETTINGS||v===legacy;
const field=(node,key)=>node?.widgets?.find(w=>w.name===key);
const read=(node,key)=>field(node,key)?.value;
const linked=(node,key)=>{
  const i=node?.inputs?.findIndex(s=>s.name===key);
  return node?.graph&&i>=0&&node.inputs[i].link!=null?node.getInputNode(i):null;
};
const bases=new WeakMap();

export function brushTask(node,examples){
  const brush=linked(node,"任务");
  if(!brush)return read(node,"任务")||"custom";
  if(brush.type!=="AtelierBrush")return null;
  const scheme=read(brush,"方案");
  if(scheme!=="自己画选区")return examples[scheme]||"custom";
  const raw=read(brush,"笔迹")||"";
  let saved=bases.get(brush);
  if(!saved||saved.raw!==raw){
    try{saved={raw,base:raw&&JSON.parse(raw).base}}
    catch{saved={raw,base:null}}
    bases.set(brush,saved);
  }
  return saved.base?"draw_"+saved.base:"custom";
}

export function effectiveValues(node,table){
  const task=brushTask(node,table.examples);
  const key=task?.replace(/^draw_/,"");
  const defaults=task?(table.tasks[key]||table.tasks.custom):null;
  const skin=read(node,"肤色模式"),fade=read(node,"先淡化旧部件");
  const kind=automatic(skin)?defaults?.kind:skin;
  const erase=automatic(fade)?defaults?.erase:fade==="是";
  const defaultAmount=task==="custom"?table.customAmounts[kind]:defaults?.amount;
  const amount=Number(read(node,"修改幅度"))||defaultAmount;
  const seed=Number(read(node,"固定种子"))||defaults?.seed;
  return [kind??"上游",erase==null?"上游":erase?"是":"否",
    amount==null?"上游":amount.toFixed(2),seed==null?"上游":String(seed)];
}

export function normalizeSettings(node){
  if(node.type!=="AtelierSettings")return;
  for(const key of ["肤色模式","先淡化旧部件"]){
    const w=field(node,key);
    const opts=w?.options?.values;
    if(!Array.isArray(opts)||!opts.includes(AUTO_SETTINGS))continue;
    if(w.value===legacy)w.value=AUTO_SETTINGS;
    if(opts.includes(legacy))w.options.values=opts.filter(x=>x!==legacy);
  }
}

const labels=["肤色模式","先淡化旧部件","修改幅度","固定种子"];
function summary(node,table){
  if(!table)return [];
  const values=effectiveValues(node,table);
  return labels.map((label,i)=>{
    const v=read(node,label);
    return {label,text:values[i],preset:i<2?automatic(v):Number(v)===0};
  });
}

function drawPanel(ctx,node,rows){
  const width=Math.min(226,node.size[0]-122);
  if(node.flags?.collapsed||width<160||!rows.length)return;
  ctx.save();
  ctx.translate(11,10);
  ctx.fillStyle="#142f33";ctx.strokeStyle="#3b6969";
  ctx.beginPath();ctx.roundRect(0,0,width,154,8);ctx.fill();ctx.stroke();
  ctx.textAlign="left";ctx.textBaseline="middle";
  ctx.font="bold 13px 'Microsoft YaHei',sans-serif";
  ctx.fillStyle="#8be4d4";ctx.fillText("实际生效",10,17);
  ctx.fillStyle="#36595c";ctx.fillRect(10,32,width-20,1);
  rows.forEach(({label,text,preset},i)=>{
    const y=49+28*i;
    ctx.fillStyle="#bfd6da";ctx.font="12px 'Microsoft YaHei',sans-serif";
    ctx.fillText(label,10,y,74);
    ctx.fillStyle="#ffffff";ctx.font="bold 13px 'Microsoft YaHei',sans-serif";
    ctx.fillText(text,90,y,width-136);
    ctx.fillStyle=preset?"#80dcc9":"#abbee0";ctx.font="11px 'Microsoft YaHei',sans-serif";
    ctx.fillText(preset?"预设":"手动",width-34,y);
  });
  ctx.restore();
}

export function settingsReadout(node,data,api,app){
  const lookup=def=>def?.input?.required?.修改幅度?.[1]?.atelierPresets;
  let table=lookup(data);
  normalizeSettings(node);
  if(!table){
    api.fetchApi("/object_info/AtelierSettings").then(r=>r.json()).then(defs=>{
      table=lookup(defs.AtelierSettings);node.setDirtyCanvas(true);
    }).catch(e=>console.warn("B03 任务预设读取失败",e.message));
  }
  // LiteGraph reserves nine output rows above these controls. Use the free
  // area beside them without inserting a widget into saved workflow data.
  if(!app.extensionManager?.setting?.get?.("Comfy.VueNodes.Enabled")){
    const previous=node.onDrawForeground;
    node.onDrawForeground=function(ctx,...rest){
      previous?.call(this,ctx,...rest);
      drawPanel(ctx,this,summary(this,table));
    };
    return;
  }
  const box=document.createElement("div");
  box.className="atelier-effective";box.setAttribute("aria-label","B03 实际生效值");
  box.style.cssText="color:#d7f6ec;background:#142f33;font:12px/20px 'Microsoft YaHei',sans-serif;white-space:pre;padding:4px 8px;border-radius:6px;box-sizing:border-box;pointer-events:none";
  function update(){
    const rows=summary(node,table);
    const text=rows.length?"生效　肤色 "+rows[0].text+"　淡化 "+rows[1].text+"\n　　　幅度 "+rows[2].text+"　种子 "+rows[3].text:"正在读取任务预设";
    if(box.textContent!==text)box.textContent=text;
  }
  const w=node.addDOMWidget("实际生效","atelier-effective",box,{
    serialize:false,margin:1,hideOnZoom:false,getHeight:()=>52,getMinHeight:()=>52,getMaxHeight:()=>52,onDraw:update
  });
  w.serialize=false;
  update();
}
