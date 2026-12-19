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
