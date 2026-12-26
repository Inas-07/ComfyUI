// Keep the original ControlNet inputs, text paths and sampler. Only the stock
// IL skin model wire is split, after the optional #73 migration has run.
export function upgradeILCannyGuide(graph,defaultCFG){
  if(!Number.isFinite(defaultCFG)||graph?.version!==.4||
     !Array.isArray(graph.nodes)||!Array.isArray(graph.links))return;
  const node=id=>graph.nodes.find(n=>n.id===id);
  const guide=node(66),loader=node(76);
  if(guide?.type!=="ControlNetApplyAdvanced"||guide.mode||
     node(8)?.type!=="AtelierSkinStage"||node(9)?.type!=="AtelierILModel"||
     !["AtelierILReference","AtelierILSkinReference"].includes(node(81)?.type)||
     node(10)?.type!=="DifferentialDiffusion"||node(15)?.type!=="KSampler"||
     node(14)?.type!=="SetLatentNoiseMask"||node(15).inputs?.slice(4).some(s=>s.link!=null)||
     node(11)?.type!=="CLIPTextEncode"||node(12)?.type!=="CLIPTextEncode"||
     loader?.type!=="ControlNetLoader"||loader.widgets_values?.[0]!=="control-lora-canny-rank256.safetensors"||
     loader.inputs?.some(i=>i.link!=null))return;

  // Some saved versions omit unconnected widget sockets, keeping just the
  // four required inputs and optional VAE. Never renumber a custom connection.
  const inputs=["positive","negative","control_net","image","vae","strength","start_percent","end_percent"];
  if(![5,8].includes(guide.inputs?.length)||guide.inputs.some((s,i)=>s.name!==inputs[i]||i>=4&&s.link!=null)||
     guide.outputs?.length!==2||guide.outputs.some(s=>s.links?.length!==1)||
     !Array.isArray(guide.widgets_values)||guide.widgets_values.length!==3||!guide.widgets_values.every(Number.isFinite)||
     graph.links.filter(l=>l[1]===66||l[3]===66).length!==6)return;

  const wire=(from,port,to,slot)=>graph.links.find(([id,src,out,dst,input])=>
    src===from&&out===port&&dst===to&&input===slot&&node(to).inputs?.[slot]?.link===id&&
    node(from).outputs?.[port]?.links?.includes(id));
  const model=wire(10,0,15,0);
  const stack=graph.nodes.find(n=>n.properties?.atelierStageLoras);
  if(stack&&(stack.type!=="Power Lora Loader (rgthree)"||!wire(9,0,stack.id,0)||!wire(9,1,stack.id,1)))return;
  const base=stack?.id??9;
  if(!model||!wire(base,0,10,0)||!wire(base,1,11,0)||!wire(base,1,12,0)||!wire(14,0,15,3)||
     !wire(81,0,9,0)||!wire(11,0,66,0)||!wire(12,0,66,1)||!wire(76,0,66,2)||
     !wire(8,5,66,3)||!wire(66,0,15,1)||!wire(66,1,15,2))return;

  const link=graph.last_link_id=Math.max(graph.last_link_id||0,...graph.links.map(l=>l[0]))+1;
  const source=node(10).outputs[0].links;
  source[source.indexOf(model[0])]=link;
  graph.links.push([link,10,0,66,4,"MODEL"]);
  model[1]=66;
  model[2]=2;
  guide.inputs.splice(4,0,{name:"model",localized_name:"模型",type:"MODEL",link});
  guide.outputs.push({name:"model",localized_name:"模型",type:"MODEL",links:[model[0]]});
  if(guide.inputs.length===9)
    guide.inputs.push({name:"轮廓CFG",type:"FLOAT",widget:{name:"轮廓CFG"},link:null});
  guide.widgets_values.push(defaultCFG);
  guide.type="AtelierILCannyGuide";
  (guide.properties??={})["Node name for S&R"]=guide.type;
  if(!guide.title||guide.title==="05   Canny 引导   ·   0 关闭")
    guide.title="05   Canny 引导   ·   独立轮廓 CFG";
  if(guide.size)guide.size[1]=Math.max(guide.size[1],276);
}
