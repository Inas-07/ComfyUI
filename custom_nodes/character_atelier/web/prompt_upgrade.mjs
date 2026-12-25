// Upgrade only the split workflows' original restore → composite path in memory.
// Keep B03's widget order (including the saved strokes) and the output links intact.
export function upgradeStageComposite(graph){
  if(graph?.version!==.4||!Array.isArray(graph.nodes)||!Array.isArray(graph.links))return;
  const node=id=>graph.nodes.find(n=>n.id===id);
  const merge=node(19),stage=node(8),restore=node(17),brush=node(3);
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
  if(!merge.title||merge.title==="保留原图透明度   ·   仅回贴有效区")
    merge.title="19   回贴   ·   0 直贴 / 1 羽化";
  if(merge.size)merge.size[1]=Math.max(merge.size[1],300);
  const preview=node(83);
  if(preview?.type==="PreviewImage"&&preview.pos?.[0]===1812&&preview.pos[1]===1152&&
     merge.pos?.[0]===1812&&merge.pos[1]===888)preview.pos[1]=1240;
}

export function pasteSummary(node){
  const field=name=>node.widgets?.find(w=>w.name===name)?.value;
  if(node.inputs?.some(i=>["羽化占比","直贴范围","外扩像素"].includes(i.name)&&i.link!=null))
    return "0 直贴，1 沿用 03 羽化。外接参数以连线输入为准。\n直贴可越过选区，保留受保护绿色和原图透明度。";
  const percent=Math.round(100*Number(field("羽化占比")??1));
  if(percent===100)return "当前沿用 03 的羽化和有效范围，直贴参数不生效。\n调低羽化占比可混入直贴结果，调到 0 只用直贴。";
  const mix=percent===0?"纯直贴":`直贴 ${100-percent}%  ·  03 羽化 ${percent}%`;
  const radius=field("外扩像素");
  if(field("直贴范围")==="整个局部框")
    return mix+"  ·  整框覆盖，忽略外扩像素。\n会改到选区外的细节，保留受保护绿色和原图透明度。";
  return mix+`  ·  从选区向外贴 ${radius} 个原图像素。\n`+
    (radius>0?"可能覆盖相邻分区，止于局部框，保留受保护绿色。":"仅贴当前选区，选区外保持原样。");
}

export function installPasteReadout(node){
  const box=document.createElement("div");
  box.setAttribute("aria-label","回贴参数说明");
  box.style.cssText="color:#d5eee9;background:#142f33;font:12px/19px 'Microsoft YaHei',sans-serif;white-space:pre-wrap;padding:5px 9px;min-height:48px;border-radius:5px;box-sizing:border-box;pointer-events:none";
  function update(){
    const text=pasteSummary(node);
    if(box.textContent!==text)box.textContent=text;
  }
  const help=node.addDOMWidget("回贴说明","atelier-paste-summary",box,{
    serialize:false,hideOnZoom:false,getHeight:()=>48,getMinHeight:()=>48,getMaxHeight:()=>48,onDraw:update
  });
  help.serialize=false;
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
