import {asset,currentRun,primary,service,viewedRun} from "./versions.mjs?rev=20261222.3";
import {versionHistory} from "./version_preview.mjs?rev=20261222";
import {maskStore} from "./mask_store.mjs?rev=20261222";
import {validTones} from "./skin_match.mjs";

const restored=new WeakMap();
const imageTypes=new Set(["PreviewImage","MaskPreview"]);
const cachePath=id=>"/userdata/"+encodeURIComponent("character_atelier/last_outputs/"+id+".json");
const validId=id=>typeof id==="string"&&/^[\w-]{1,80}$/.test(id);
const tempPath=im=>"/view?"+new URLSearchParams({type:"temp",filename:im.filename,subfolder:im.subfolder||""});

// Keep one replaceable set of intermediate previews per workflow, outside the
// workflow JSON and version branch. Temporary ComfyUI files expire on restart.
async function encodePreview(api,im){
  const response=await api.fetchApi(tempPath(im),{cache:"no-store"});
  if(!response.ok)throw Error("临时预览已失效。");
  const blob=await response.blob();
  if(blob.type!=="image/png")throw Error("预览不是 PNG 图片。");
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function collectPreviews(history,resolveImage){
  const {nodes,outputs}=history,items=Object.create(null);
  for(const [id,result] of Object.entries(outputs)){
    const type=nodes[id]?.class_type;
    if(type==="PreviewAny"&&Array.isArray(result.text))items[id]={type,text:result.text};
    if(type==="AtelierPalette"&&validTones(result.tones?.[0]))items[id]={type,tones:result.tones[0]};
    if(!imageTypes.has(type)||!result.images?.length||!result.images.every(im=>im.type==="temp"&&im.filename))continue;
    try{items[id]={type,images:await Promise.all(result.images.map(resolveImage))}}
    catch(error){console.warn("跳过无法读取的中间预览",id,error.message)}
  }
  // Cached palette nodes may only report their connected PreviewAny text.
  for(const [id,item] of Object.entries(items)){
    if(item.type!=="PreviewAny"||!validTones(item.text[0]))continue;
    const [src,slot]=nodes[id].inputs?.source||[];
    if(slot===0&&nodes[src]?.class_type==="AtelierPalette"&&!items[src])
      items[src]={type:"AtelierPalette",tones:item.text[0]};
  }
  return items;
}

async function readCache(api,row,node){
  const r=await api.fetchApi(cachePath(row.workflowId),{cache:"no-store"});
  if(!r.ok)return;
  const cache=await r.json();
  if(cache.run===row.id&&cache.workflowId===row.workflowId&&String(cache.save)===String(node.id))return cache.items;
}

// Wait for the completed history entry. execution_success precedes task_done.
export function installPreviewCache(app,api){
  const latest=new Map();
  api.addEventListener("execution_success",async event=>{
    const prompt=event.detail?.prompt_id,graph=app.rootGraph||app.graph;
    const node=graph?._nodes?.find(n=>n.type==="AtelierSave");
    const id=graph?.id,run=node?.caRun;
    if(!prompt||!run||!validId(id))return;
    latest.set(id,prompt);
    try{
      for(const delay of [120,350,800]){
        await new Promise(resolve=>setTimeout(resolve,delay));
        if(latest.get(id)!==prompt)return;
        const r=await api.fetchApi("/history/"+encodeURIComponent(prompt),{cache:"no-store"});
        if(!r.ok)return;
        const history=(await r.json())[prompt];
        if(!history)continue;
        const {outputs,status}=history,nodes=history.prompt[2];
        if(!status?.completed||history.prompt[3]?.extra_pnginfo?.workflow?.id!==id||
           nodes[node.id]?.class_type!=="AtelierSave"||outputs[node.id]?.atelier_run?.[0]!==run)return;
        const items=await collectPreviews({nodes,outputs},im=>encodePreview(api,im));
        if(latest.get(id)!==prompt||!Object.keys(items).length)return;
        const written=await api.fetchApi(cachePath(id)+"?overwrite=true",{
          method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({workflowId:id,run,save:node.id,items})
        });
        if(!written.ok)throw Error("无法写入预览缓存。");
        return;
      }
    }catch(error){console.warn("未保存中间预览",error.message)}
    finally{if(latest.get(id)===prompt)latest.delete(id)}
  });
}

async function matchingBatch(api,app,node,input,exact){
  const id=node.graph?.id;
  if(!id||!input||node.caRun===null)return;
  const data=await service(api);
  const matches=row=>row.kind==="xixi"&&row.workflowId===id&&row.images?.length&&
    row.inputs[primary(row)]?.name===input;
  if(!data.pending.some(matches)&&!data.versions.some(matches))return;
  const viewed=await viewedRun(api,app,data,node);
  const selected=viewed&&[...data.pending,...data.versions].find(r=>r.id===viewed&&matches(r));
  if(exact&&viewed&&!selected)return;
  const pending=currentRun(data,node);
  const row=selected||(pending&&matches(pending)?pending:data.versions.find(matches));
  if(!row)return;
  const checksum=row.inputs[primary(row)].sha256;
  if(checksum&&(await maskStore(api,input)).key!==checksum)return;
  return row;
}

export async function previousBatch(api,app,node,input){
  if(!node.caOutput)return matchingBatch(api,app,node,input,false);
}

// PreviewImage also displays masks, guide lines and IP-Adapter inputs. Only
// accept the output port that feeds the local image into AtelierRestore.
export function stagePreview(graph){
  const nodes=graph?._nodes||[];
  const one=type=>{
    const list=nodes.filter(n=>n.type===type);
    if(list.length===1)return list[0];
  };
  if(!one("AtelierSkinStage")&&!one("AtelierClothStage"))return;
  const save=one("AtelierSave"),prompt=one("AtelierPrompt"),restore=one("AtelierRestore");
  if(!save||!prompt||!restore)return;
  const index=restore.inputs.findIndex(i=>i.name==="局部");
  if(index<0||restore.inputs[index].link==null)return;
  const source=restore.getInputNode(index);
  const port=source?.outputs?.find(o=>o.links?.includes(restore.inputs[index].link));
  const preview=nodes.find(n=>n.type==="PreviewImage"&&
    port?.links.includes(n.inputs?.find(i=>i.name==="images")?.link));
  if(preview)return {save,prompt,preview,restore};
}

export async function localGeneration(api,app,{save,preview,restore},input){
  const name=input?.value,graph=save.graph,run=save.caRun;
  const row=await matchingBatch(api,app,save,name,true);
  if(!row)throw Error("当前工作流和原图没有匹配的生成记录，请先生成一次。");
  const history=await versionHistory(api,row).catch(()=>null);
  let blob;
  if(history){
    const {nodes,outputs,saved}=history;
    const link=nodes[preview.id]?.inputs?.images,local=nodes[restore.id]?.inputs?.局部;
    if(saved!==String(save.id)||nodes[preview.id]?.class_type!=="PreviewImage"||
       !Array.isArray(link)||link[0]!==local?.[0]||link[1]!==local?.[1])
      throw Error("这轮预览与当前局部图连线不符，请重新生成。");
    const images=outputs[preview.id]?.images;
    if(images?.length===1&&images[0].type==="temp"){
      const r=await api.fetchApi(tempPath(images[0]),{cache:"no-store"}).catch(()=>null);
      if(r?.ok)blob=await r.blob();
    }
  }
  if(!blob){
    const item=(await readCache(api,row,save))?.[preview.id];
    if(item?.type==="PreviewImage"&&item.images?.length===1&&item.images[0].startsWith("data:image/png;base64,"))
      blob=await (await fetch(item.images[0])).blob();
  }
  if(!blob)throw Error("这轮局部生成图已失效，未找到匹配的缓存。请重新生成。");
  if(input.value!==name||save.caRun!==run||save.graph!==graph||graph.id!==row.workflowId||
     stagePreview(graph)?.preview!==preview)throw Error("生成结果或原图已切换，请重新打开。");
  return {blob,name:"局部生成图 · "+row.images[0].name,run:row.id};
}

export function clearRestored(node,resetText=true){
  const state=restored.get(node);
  if(!state)return;
  restored.delete(node);
  for(const [target,value] of state.shown){
    if(target.imgs===value)target.imgs=undefined;
    if(resetText&&target.type==="AtelierPalette"&&target.caTone===value)target.caTone="";
    if(resetText&&target.type==="PreviewAny"&&target.widgets?.some(w=>w.name==="preview_text"&&w.value===value))
      target.onExecuted?.({text:[]});
  }
  node.setDirtyCanvas?.(true,true);
}

// Leave ComfyUI's live outputs and the run/archiving guard untouched. Loading
// a different graph, receiving an input or running again invalidates this view.
export function restoreResults(node,app,api,input){
  const graph=node.graph,id=graph?.id,name=input?.value;
  if(!id||!name||node.caRun===null||node.caOutput)return;
  const prior=restored.get(node);
  if(prior?.input===input&&prior.name===name&&prior.id===id)return prior.ready;
  clearRestored(node);
  const state={input,name,id,shown:new Map()};
  restored.set(node,state);
  const current=()=>restored.get(node)===state&&node.graph===graph&&graph.id===id&&
    graph._nodes.includes(node)&&input.value===name&&!node.caOutput&&node.caRun!==null;
  async function showImages(target,urls){
    if(target.imgs?.length)return;
    const images=await Promise.all(urls.map(async url=>{
      const img=new Image();img.src=url;await img.decode();return img;
    }));
    if(!current()||target.imgs?.length||!graph._nodes.includes(target))return;
    target.imgs=images;target.imageIndex=null;
    state.shown.set(target,images);
    target.setDirtyCanvas?.(true,true);
  }
  async function display(items,cached){
    if(!items||!current())return;
    const loading=[];
    for(const target of graph._nodes){
      const item=items[target.id];
      if(!item||target.type!==item.type||target.mode===2||target.mode===4||state.shown.has(target))continue;
      if(imageTypes.has(item.type)&&item.images?.length){
        if(cached&&!item.images.every(url=>url.startsWith("data:image/png;base64,")))continue;
        loading.push(showImages(target,item.images));
      }else if(item.type==="AtelierPalette"&&!target.caTone&&validTones(item.tones)){
        target.caTone=item.tones;
        state.shown.set(target,item.tones);
      }else if(item.type==="PreviewAny"&&Array.isArray(item.text)&&!app.nodeOutputs?.[target.id]?.text){
        target.onExecuted?.({text:item.text});
        state.shown.set(target,item.text.join("\n\n"));
      }
    }
    return (await Promise.allSettled(loading)).every(result=>result.status==="fulfilled");
  }
  async function show(row){
    const history=await versionHistory(api,row).catch(()=>null);
    if(!current()||(history&&history.saved!==String(node.id)))return;
    if(history){
      const items=await collectPreviews(history,im=>api.apiURL(tempPath(im)));
      if(await display(items,false))return;
    }
    // A history row can outlive the actual temp files.
    if(current()&&validId(id))await display(await readCache(api,row,node),true);
  }
  state.ready=previousBatch(api,app,node,name).then(row=>{
    if(!current())return;
    if(!row){restored.delete(node);return}
    const urls=row.images.map((_,i)=>asset(api,row,i));
    showImages(node,urls).catch(e=>console.warn("无法恢复 E06 预览",e.message));
    show(row).catch(e=>console.warn("无法读取中间预览",e.message));
    return {run:row.id,filename:row.images[0].name,url:urls[0],archived:row.archived};
  }).catch(error=>{
    if(current())restored.delete(node);
    console.warn("无法读取上次成品",error.message);
  });
  return state.ready;
}
