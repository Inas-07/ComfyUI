const feather="选区羽化",direct="直接回贴",legacy="旧版混合";
const value=(node,key)=>node.widgets?.find(w=>w.name===key)?.value;
const linked=(node,key)=>node.inputs?.some(i=>i.name===key&&i.link!=null);

// Keep the reference input, generation geometry and optional final lock separate.
// Only migrate the two known skinGen-IL layouts, with and without the old #73.
export function upgradeILSkinReference(graph){
  if(graph?.version!==.4||!Array.isArray(graph.nodes)||!Array.isArray(graph.links))return;
  const node=id=>graph.nodes.find(n=>n.id===id);
  const brush=node(3),old=node(73),ref=node(81),merge=node(19);
  if(ref?.type!=="AtelierILReference"||node(1)?.type!=="LoadImage"||
     brush?.type!=="AtelierAdapterBrush"||node(8)?.type!=="AtelierSkinStage"||
     node(9)?.type!=="AtelierILModel"||node(10)?.type!=="DifferentialDiffusion"||
     node(14)?.type!=="SetLatentNoiseMask"||node(15)?.type!=="KSampler"||
     merge?.type!=="AtelierStageComposite"||linked(brush,"保护绿色")||
     !Array.isArray(brush.widgets_values)||brush.widgets_values[0]!=="红蓝分区")return;
  const wire=(from,port,to,slot)=>graph.links.find(([id,src,out,dst,input])=>
    src===from&&out===port&&dst===to&&input===slot&&node(to).inputs?.[slot]?.link===id&&
    node(from).outputs?.[port]?.links?.includes(id));
  if(!wire(1,0,81,0)||!wire(3,2,81,1)||!wire(8,0,81,2)||!wire(8,1,81,3)||
     !wire(81,0,9,0)||!wire(3,8,19,6)||!wire(8,4,19,4))return;
  const remove=[wire(3,8,81,4),wire(8,2,81,5)];
  if(old){
    if(old.type!=="AtelierSkinReference"||graph.links.filter(l=>l[1]===73||l[3]===73).length!==6)return;
    remove.push(wire(10,0,73,0),wire(3,8,73,1),wire(81,2,73,2),wire(8,2,73,3));
  }
  const model=wire(old?73:10,0,15,0),mask=wire(old?73:81,old?1:2,14,1);
  if(!model||!mask||!remove.every(Boolean))return;
  for(const [id,from,out] of remove){
    const socket=node(from).outputs[out];
    socket.links=socket.links.filter(link=>link!==id);
  }
  graph.links=graph.links.filter(l=>!remove.includes(l));
  if(old){
    for(const [link,from,out] of [[model,10,0],[mask,81,2]]){
      link[1]=from;
      link[2]=out;
      node(from).outputs[out].links.push(link[0]);
    }
    graph.nodes=graph.nodes.filter(n=>n!==old);
    const preview=node(27);
    if(preview?.type==="PreviewImage"&&preview.pos?.[0]===1388&&preview.pos[1]===828&&
       preview.size?.[0]===350&&preview.size[1]===334&&old.pos?.[0]===1388&&old.pos[1]===1230)
      preview.size[1]=561;
  }
  function changeType(n,type){
    n.type=type;
    (n.properties??={})["Node name for S&R"]=type;
  }
  changeType(brush,"AtelierILSkinBrush");
  brush.inputs=brush.inputs.filter(i=>i.name!=="保护绿色");
  brush.widgets_values.length=2;
  if(brush.title==="02   红蓝分区   ·   绿色保护独立开关")brush.title="02   红蓝分区   ·   绿色取样";
  for(const [slot,name] of [[2,"绿色参考"],[8,"红区外绿色"]])
    Object.assign(brush.outputs[slot],{name,localized_name:name});
  changeType(ref,"AtelierILSkinReference");
  ref.inputs.splice(4,2);
  if(ref.title==="图像参考   ·   IL")ref.title="#81   图像参考   ·   IL IP-Adapter";
  changeType(merge,"AtelierILSkinComposite");
  for(const l of graph.links){
    if(l[3]===81&&l[4]>=6)l[4]-=2;
    if(l[3]===19&&l[4]>=7)l[4]++;
  }
  const id=graph.last_link_id=Math.max(graph.last_link_id||0,...graph.links.map(l=>l[0]))+1;
  brush.outputs[2].links.push(id);
  graph.links.push([id,3,2,19,7,"MASK"]);
  merge.inputs.splice(7,0,{name:"绿色参考",type:"MASK",link:id});
  const values=merge.widgets_values||[];
  merge.widgets_values=[...["选区羽化","按选区外扩",5,"向内",5,1].map((v,i)=>values[i]??v),false];
  if(merge.size)merge.size[1]=Math.max(merge.size[1],344);
  const preview=node(83);
  if(preview?.type==="PreviewImage"&&preview.pos?.[0]===1812&&preview.pos[1]===1240&&
     merge.pos?.[0]===1812&&merge.pos[1]===888){
    preview.pos[1]=1284;
    preview.size[1]=Math.min(preview.size[1],202);
  }
  const instructions=node(55),help=node(80);
  if(instructions?.type==="Note"&&instructions.widgets_values?.[0]?.startsWith("红区补皮肤，蓝带留给衣物。"))
    instructions.widgets_values[0]=instructions.widgets_values[0].replace(/^(红区补皮肤，蓝带留给衣物。)(?:红绿重叠处默认可重绘，仍取原图作参考。要保留绿区，请开启 02「保护绿色」。|02 默认保护绿色，红绿重叠处保留原图。#81 用绿色选区给 IP-Adapter 提供肤色参考。)/,
      "$1绿色从 01 取样，红绿重叠处可重绘。#19「保护绿色」只控制回贴。");
  if(help?.type==="Note"&&typeof help.widgets_values?.[0]==="string")
    help.widgets_values[0]=help.widgets_values[0].replace("关闭图像参考不会改变 02 的绿色保护。","关闭图像参考不会改变重绘范围。")
      .replace("另有原有绿区特征参考，设 0 可关闭。","IP-Adapter 从 01 的绿色选区取样，含裁切框外。");
}

function migratePasteMode(merge){
  if(!merge.title||["保留原图透明度   ·   仅回贴有效区","19   回贴   ·   0 直贴 / 1 羽化"].includes(merge.title))
    merge.title="19   回贴   ·   选区羽化与直贴";
  const values=merge.widgets_values;
  if(!Array.isArray(values)||values.length!==3||typeof values[0]!=="number")return;
  const [mix,scope,pixels]=values;
  const mode=linked(merge,"羽化占比")?legacy:mix===0?direct:mix===1?feather:legacy;
  merge.widgets_values=[mode,scope,pixels,"向内",5,mix];
}

// Upgrade only the split workflows' original restore → composite path in memory.
// Keep B03's widget order (including the saved strokes) and the output links intact.
export function upgradeStageComposite(graph){
  if(graph?.version!==.4||!Array.isArray(graph.nodes)||!Array.isArray(graph.links))return;
  const node=id=>graph.nodes.find(n=>n.id===id);
  const merge=node(19),stage=node(8),restore=node(17),brush=node(3);
  for(const n of graph.nodes)if(n.type==="AtelierStageComposite")migratePasteMode(n);
  if(merge?.type!=="AtelierComposite"||merge.inputs?.length!==6||merge.widgets_values?.length||
     !["AtelierSkinStage","AtelierClothStage"].includes(stage?.type)||restore?.type!=="AtelierRestore"||
     !["AtelierBrush","AtelierAdapterBrush"].includes(brush?.type))return;
  const wired=(dest,slot,src,port)=>graph.links.some(([id,from,out,to,input])=>
    from===src&&out===port&&to===dest.id&&input===slot&&dest.inputs?.[slot]?.link===id);
  if(!wired(merge,0,1,0)||!wired(merge,1,1,1)||!wired(merge,2,17,0)||
     !wired(merge,3,8,3)||!wired(merge,4,8,4)||!wired(merge,5,8,2)||
     !wired(restore,2,8,2)||!wired(stage,2,3,0)||!wired(brush,0,1,0))return;
  const port=brush.type==="AtelierAdapterBrush"?8:2;
  const protection=brush.outputs?.[port];
  if(protection?.type!=="MASK")return;
  const id=graph.last_link_id=Math.max(graph.last_link_id||0,...graph.links.map(l=>l[0]))+1;
  (protection.links??=[]).push(id);
  graph.links.push([id,brush.id,port,merge.id,6,"MASK"]);
  merge.inputs.push({name:"受保护绿色",type:"MASK",link:id});
  merge.type="AtelierStageComposite";
  (merge.properties??={})["Node name for S&R"]=merge.type;
  migratePasteMode(merge);
  if(merge.size)merge.size[1]=Math.max(merge.size[1],300);
  const preview=node(83);
  if(preview?.type==="PreviewImage"&&preview.pos?.[0]===1812&&preview.pos[1]===1152&&
     merge.pos?.[0]===1812&&merge.pos[1]===888)preview.pos[1]=1240;
}

export function pasteSummary(node){
  const mode=value(node,"回贴模式");
  if(["回贴模式","直贴范围","外扩像素","羽化方向","羽化宽度","羽化占比"].some(k=>linked(node,k)))
    return "外接参数以连线输入为准。\n回贴止于局部框，保留受保护绿色和原图透明度。";
  if(mode===feather){
    const side=value(node,"羽化方向"),width=value(node,"羽化宽度");
    if(side==="向内")return `从选区边缘向内过渡 ${width} 个原图像素。\n选区外保持原样，窄小选区可调低宽度。`;
    if(side==="向外")return `选区内完整直贴，向外过渡 ${width} 个原图像素。\n会影响相邻分区，止于局部框，保留受保护绿色。`;
    return `沿选区边缘内外各过渡 ${width} 个原图像素。\n会影响相邻分区，止于局部框，保留受保护绿色。`;
  }
  const percent=mode===legacy?Math.round(100*value(node,"羽化占比")):0;
  if(percent===100)return "当前沿用 03 的旧版羽化和有效范围。\n调低羽化占比可混入直贴结果。";
  const mix=percent===0?"纯直贴":`直贴 ${100-percent}%  ·  旧羽化 ${percent}%`;
  if(value(node,"直贴范围")==="整个局部框")
    return mix+"  ·  整框覆盖，忽略外扩像素。\n会改到选区外的细节，保留受保护绿色和原图透明度。";
  const radius=value(node,"外扩像素");
  return mix+`  ·  从选区向外贴 ${radius} 个原图像素。\n`+
    (radius>0?"可能覆盖相邻分区，止于局部框，保留受保护绿色。":"仅贴当前选区，选区外保持原样。");
}

// Hide inactive controls without removing or reordering saved widget values.
const hidden=new WeakMap();
function visible(node,name,show){
  const w=node.widgets?.find(w=>w.name===name);
  if(!w||linked(node,name))return;
  if(!show&&!hidden.has(w)){
    hidden.set(w,{hidden:w.hidden,computeSize:w.computeSize,type:w.type});
    w.hidden=true;w.type="hidden";w.computeSize=()=>[0,-4];
  }else if(show&&hidden.has(w)){
    Object.assign(w,hidden.get(w));hidden.delete(w);
  }
}

export function syncPasteControls(node){
  const mode=value(node,"回贴模式"),external=linked(node,"回贴模式");
  const old=external||mode===legacy;
  const useDirect=external||mode===direct||old&&(linked(node,"羽化占比")||value(node,"羽化占比")<1);
  visible(node,"羽化方向",external||mode===feather);
  visible(node,"羽化宽度",external||mode===feather);
  visible(node,"羽化占比",old);
  visible(node,"直贴范围",useDirect);
  visible(node,"外扩像素",useDirect&&(linked(node,"直贴范围")||value(node,"直贴范围")!=="整个局部框"));
  const index=node.inputs?.findIndex(i=>i.name==="回贴范围");
  const stage=node.graph&&index>=0&&node.getInputNode?.(index);
  if(stage?.type==="AtelierSkinStage"||stage?.type==="AtelierClothStage"){
    visible(stage,"羽化",old);
    visible(stage,"皮肤内羽化",old);
  }
}

export function installPasteReadout(node){
  const box=document.createElement("div");
  box.setAttribute("aria-label","回贴参数说明");
  box.style.cssText="color:#d5eee9;background:#142f33;font:12px/19px 'Microsoft YaHei',sans-serif;white-space:pre-wrap;padding:5px 9px;min-height:48px;border-radius:5px;box-sizing:border-box;pointer-events:none";
  function update(){
    syncPasteControls(node);
    const text=pasteSummary(node);
    if(box.textContent!==text)box.textContent=text;
  }
  const help=node.addDOMWidget("回贴说明","atelier-paste-summary",box,{
    serialize:false,hideOnZoom:false,getHeight:()=>48,getMinHeight:()=>48,getMaxHeight:()=>48,onDraw:update
  });
  help.serialize=false;
  for(const w of node.widgets){
    if(!["回贴模式","直贴范围","羽化占比"].includes(w.name))continue;
    const change=w.callback;
    w.callback=function(...args){
      const result=change?.apply(this,args);
      update();node.setDirtyCanvas(true,true);
      return result;
    };
  }
  update();
}

// The two new sliders need room below the original H18 inputs. Move only the
// stock stack in the loaded graph, leaving saved files and custom layouts alone.
export function fitSkinControls(graph){
  if(!Array.isArray(graph?.nodes))return;
  const node=id=>graph.nodes.find(n=>n.id===id);
  // Make room for the mode picker and preview in the original D column.
  const base=node(7),tones=node(28),card=node(24),hint=node(33);
  if(base?.type==="AtelierSkinBase"&&tones?.type==="PreviewAny"&&card?.type==="PreviewImage"&&hint?.type==="Note"&&
     [card,tones,base,hint].every((n,i)=>n.pos?.[0]===base.pos?.[0]&&n.pos?.[1]===[337,644,837,1023][i]&&
       n.size?.[0]===368&&n.size[1]<=[248,126,210,97][i])){
    card.size[1]=210;
    tones.pos[1]=602;tones.size[1]=102;
    base.pos[1]=762;base.size[1]=210;
  }
  const match=node(18),composite=node(19),note=node(37);
  if(match?.type!=="AtelierSkinMatch"||composite?.type!=="AtelierComposite"||note?.type!=="Note")return;
  if(![match,composite,note].every((n,i)=>n.pos?.[0]===1772&&n.pos[1]===[1440,1644,1886][i]&&n.size?.[0]===422))return;
  if(match.size[1]>240||composite.size[1]>171||note.size[1]>103)return;
  match.size[1]=240;
  composite.pos[1]=1734;
  note.pos[1]=1958;
}

// Upgrade only the known pre-negative C04b wiring in the opened copy.
// The original E06 snapshot on disk and custom graphs are left alone.
export function upgradePromptWiring(graph){
  if(!Array.isArray(graph?.nodes)||!Array.isArray(graph.links)||graph.version!==.4)return;
  const node=id=>graph.nodes.find(n=>n.id===id);
  const region=node(53),negative=node(12);
  if(region?.type!=="AtelierRegionGuide"||region.outputs?.length!==3||
     node(3)?.type!=="AtelierBrush"||node(4)?.type!=="AtelierSettings"||
     node(46)?.type!=="ControlNetApplyAdvanced"||node(49)?.type!=="ComfySwitchNode"||
     negative?.type!=="CLIPTextEncode"||region.inputs?.some(p=>p.name==="负向"))return;
  const targets=graph.links.filter(l=>l[1]===12&&l[2]===0&&
    ((l[3]===46&&l[4]===1)||(l[3]===49&&l[4]===0))&&l[5]==="CONDITIONING");
  // Both negative paths (ControlNet and direct) must be unambiguous.
  if(targets.length!==2||targets[0][3]===targets[1][3]||
     region.inputs.slice(6).some(p=>p.link!=null))return;
  const ids=targets.map(l=>l[0]);
  negative.outputs[0].links=negative.outputs[0].links.filter(id=>!ids.includes(id));
  for(const link of targets){link[1]=53;link[2]=3}
  region.outputs.push({name:"负向",type:"CONDITIONING",links:ids});
  region.inputs=region.inputs.slice(0,6);
  graph.last_link_id=Math.max(graph.last_link_id||0,...graph.links.map(l=>l[0]));
  for(const [src,slot,name,type] of [[12,0,"负向","CONDITIONING"],[3,4,"任务","STRING"],[4,0,"模型名","STRING"]]){
    const id=++graph.last_link_id;
    graph.links.push([id,src,slot,53,region.inputs.length,type]);
    (node(src).outputs[slot].links??=[]).push(id);
    region.inputs.push({name,type,link:id});
  }
  const values=region.widgets_values;
  if(values.length===5)values.push(true);
  if(values.length===6)values.push("自定义","不指定","","自动识别中英文");
  region.size[1]=Math.max(region.size[1],642);
  if(region.pos[0]===1291&&node(54)?.pos?.[1]===577&&node(55)?.pos?.[1]===920){
    node(54).pos=[1291,795];node(54).size=[200,306];
    node(55).pos=[1510,795];node(55).size=[198,306];
  }
}
