export const powerLoader = "Power Lora Loader (rgthree)";
export const stageModels = ["AtelierStageModel","AtelierILModel","AtelierAnimaModel"];
// LiteGraph persists bypass in the workflow and routes both MODEL and CLIP around the loader.
export const bypass = 4;

function stackPosition(nodes,original,skin) {
  const note = nodes.find(n => n.id === 80 && n.type === "Note");
  // Reuse the stock note's space in C and keep the note below #17 in F.
  const [top, height] = original ? (skin ? [1070,186] : [828,229]) : [1210,183];
  const [noteTop, noteHeight] = original ? [1600,158] : [1742,183];
  const free = (x,y,width,height) => nodes.every(n => n === note ||
    n.pos[0]+n.size[0] <= x || n.pos[0] >= x+width ||
    n.pos[1]+n.size[1]+40 <= y || n.pos[1] >= y+height+40);
  if (note?.pos[0] === 908 && note.pos[1] === top && note.size[0] === 405 && note.size[1] === height &&
      free(908,top,405,192) && free(1812,noteTop,405,noteHeight)) {
    note.pos = [1812,noteTop];
    note.size[1] = noteHeight;
    return [908,top];
  }
  return [Math.max(...nodes.map(n => n.pos[0]+n.size[0]))+64,86];
}

// Insert only on the stock skinGen / clothGen paths. Never replace custom loaders.
export function upgradeStageLoras(graph) {
  if (graph?.version !== .4 || !Array.isArray(graph.nodes) || !Array.isArray(graph.links)) return;
  const {nodes,links} = graph;
  const node = id => nodes.find(n => n.id === id);
  const model = node(9), stage = node(8)?.type;
  if (!stageModels.includes(model?.type) || !["AtelierSkinStage","AtelierClothStage"].includes(stage) ||
      node(10)?.type !== "DifferentialDiffusion" ||
      node(11)?.type !== "CLIPTextEncode" || node(12)?.type !== "CLIPTextEncode" ||
      nodes.some(n => n.properties?.atelierStageLoras)) return;
  const original = model.type === "AtelierStageModel";
  const ilSkin = model.type === "AtelierILModel" && stage === "AtelierSkinStage" &&
    node(81)?.type === "AtelierILSkinReference";
  if (!original && !ilSkin && node(81)?.type !== model.type.replace("Model","Reference")) return;

  const ports = ["MODEL","CLIP"];
  const paths = [[10],[11,12]].map((targets,slot) => targets.map(to =>
    links.find(([id,from,out,dest,input,type]) => from === 9 && out === slot && dest === to &&
      input === 0 && type === ports[slot] && node(to).inputs?.[0]?.link === id)));
  for (const [slot,path] of paths.entries()) {
    const output = model.outputs?.[slot];
    if (output?.type !== ports[slot] || output.links?.length !== path.length ||
        path.some(link => !link || !output.links.includes(link[0]))) return;
  }

  const id = graph.last_node_id = Math.max(83,graph.last_node_id || 0,...nodes.map(n => n.id))+1;
  graph.last_link_id = Math.max(graph.last_link_id || 0,...links.map(l => l[0]));
  const stack = {
    id, type:powerLoader, title:"LoRA   ·   逐行开启与调节强度",
    pos:stackPosition(nodes,original,stage === "AtelierSkinStage"), size:[405,192], flags:{}, mode:bypass, order:model.order+1,
    inputs:[], outputs:[], widgets_values:[], color:"#463862", bgcolor:"#302843",
    properties:{"Node name for S&R":powerLoader, atelierStageLoras:true, "Show Strengths":"Single Strength"}
  };
  for (const [slot,type] of ports.entries()) {
    const link = ++graph.last_link_id;
    stack.inputs.push({name:type.toLowerCase(), type, shape:7, link});
    stack.outputs.push({name:type, type, links:model.outputs[slot].links});
    for (const path of paths[slot]) path[1] = id;
    model.outputs[slot].links = [link];
    links.push([link,9,slot,id,slot,type]);
  }
  nodes.push(stack);
}
