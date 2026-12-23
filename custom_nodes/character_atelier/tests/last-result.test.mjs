import {test} from "node:test";
import assert from "node:assert/strict";
import {setImmediate as tick} from "node:timers/promises";
import {clearRestored,collectPreviews,previousBatch,restoreResults,stagePreview,localGeneration} from "../web/last_result.mjs";

const row=(id,created)=>({id,created,kind:"xixi",workflowId:"portrait",primary:"1",
  inputs:[{node:"1",name:"a.png"}],images:[{name:id+".png"}]});
const json=data=>({ok:true,json:async()=>data});
function fixture(){
  const graph={id:"portrait"},node={id:20,type:"AtelierSave",graph};
  const picture={id:21,type:"PreviewImage"},mask={id:26,type:"MaskPreview"};
  const widget={name:"preview_text",value:""};
  const text={id:22,type:"PreviewAny",widgets:[widget],onExecuted({text}){widget.value=text.join("\n\n")}};
  const app={graph,nodeOutputs:{}};
  graph._nodes=[node,mask,picture,text];
  const draft=row("draft",12),saved={...row("saved",11),archived:20};
  const data={pending:[{...row("other",13),workflowId:"other"},draft],versions:[saved]};
  const api={apiURL:path=>path,fetchApi:async()=>json(data)};
  return {node,app,api,data,draft,saved,picture,mask,widget,input:{value:"a.png"}};
}

test("detail caption uses the exact local output and falls back only to this run's PNG",async()=>{
  const {node,app,api,data,draft,picture,input}=fixture(),graph=node.graph;
  const decoder={outputs:[{links:[31,32]},{links:[33]}]};
  const restore={type:"AtelierRestore",id:17,inputs:[{name:"局部",link:31}],getInputNode:()=>decoder};
  picture.inputs=[{name:"images",link:33}];
  const local={type:"PreviewImage",id:47,inputs:[{name:"images",link:32}]};
  graph._nodes.push({type:"AtelierSkinStage"},{type:"AtelierPrompt"},restore,local);
  const stage=stagePreview(graph);
  assert.equal(stage.preview,local);
  node.caRun=draft.id;
  node.caOutput={filename:"draft.png"};
  const nodes={20:{class_type:"AtelierSave"},17:{class_type:"AtelierRestore",inputs:{局部:["82",0]}},
    47:{class_type:"PreviewImage",inputs:{images:["82",0]}}};
  const history={status:{completed:true},prompt:[0,"job",nodes],outputs:{
    20:{atelier_run:[draft.id],images:[node.caOutput]},47:{images:[{type:"temp",filename:"crop.png"}]}}};
  const cache={run:draft.id,workflowId:graph.id,save:node.id,items:{
    47:{type:"PreviewImage",images:["data:image/png;base64,Y2FjaGU="]}}};
  let live=true;
  api.fetchApi=async path=>{
    if(path.startsWith("/jobs?"))return json({jobs:[{id:"job",create_time:draft.created}]});
    if(path==="/history/job")return json({job:history});
    if(path.startsWith("/view?")){
      assert.match(path,/filename=crop.png/);
      return live?new Response("live"):new Response(null,{status:404});
    }
    if(path.startsWith("/userdata/"))return json(cache);
    return json(data);
  };
  const load=async()=>(await localGeneration(api,app,stage,input)).blob.text();
  assert.equal(await load(),"live");
  live=false;
  assert.equal(await load(),"cache");
  nodes[47].inputs.images=["82",1];
  await assert.rejects(load,/连线/);
  nodes[47].inputs.images=["82",0];
  cache.run="other";
  await assert.rejects(load,/已失效/);
  node.caRun="other";
  await assert.rejects(load,/没有匹配/);
  node.caRun=null;
  await assert.rejects(load,/没有匹配/);
  node.caRun=draft.id;
  input.value="other.png";
  await assert.rejects(load,/没有匹配/);
});

test("reopen follows the current E06 batch, its archive and the actual input",async()=>{
  const {node,app,api,data,draft,saved}=fixture();
  const last=()=>previousBatch(api,app,node,"a.png");
  assert.equal(await last(),draft);
  assert.equal(await previousBatch(api,app,node,"b.png"),undefined);
  app.nodeOutputs[20]={atelier_run:[saved.id]};
  assert.equal(await last(),saved);
  delete app.nodeOutputs[20];
  data.dismissed={portrait:12};
  assert.equal(await last(),saved);
  saved.inputs[0].sha256="different-file";
  api.fetchApi=async path=>path.startsWith("/view?")?new Response("replaced"):json(data);
  assert.equal(await last(),undefined);
  node.caRun=null;
  api.fetchApi=()=>assert.fail("an explicit input transfer clears the last result");
  assert.equal(await last(),undefined);
});

test("cache only captures temporary images, masks and display text",async()=>{
  const nodes={20:{class_type:"AtelierSave"},21:{class_type:"PreviewImage"},
    22:{class_type:"PreviewAny"},26:{class_type:"MaskPreview"},30:{class_type:"Other"}};
  const image=(filename,type="temp")=>({images:[{filename,type}]});
  const outputs={20:image("full","output"),21:image("guide"),22:{text:["prompt"]},26:image("mask"),30:image("other")};
  const items=await collectPreviews({nodes,outputs},im=>im.filename);
  assert.deepEqual(Object.keys(items),["21","22","26"]);
  assert.deepEqual(items[26].images,["mask"]);
  assert.deepEqual(items[22].text,["prompt"]);
});

test("both executed and cached palette nodes restore the same three tones",async()=>{
  const tones="#123456 #566778 #ABCDEF";
  const nodes={6:{class_type:"AtelierPalette"},28:{class_type:"PreviewAny",inputs:{source:["6",0]}}};
  const outputs={6:{tones:[tones]},28:{text:[tones]}};
  const get=async()=>(await collectPreviews({nodes,outputs}))[6]?.tones;
  assert.equal(await get(),tones);
  delete outputs[6];
  assert.equal(await get(),tones);
  nodes[28].inputs.source[1]=1;
  assert.equal(await get(),undefined);
});

test("missing temp files recover from only the matching cache, without simulating a run",async t=>{
  const {node,app,api,data,draft,mask,picture,widget,input}=fixture();
  const png="data:image/png;base64,AA==";
  const cached={run:draft.id,workflowId:"portrait",save:20,items:{
    21:{type:"PreviewImage",images:[png]},22:{type:"PreviewAny",text:["old"]},
    26:{type:"MaskPreview",images:["https://invalid.example/never-load.png"]}
  }};
  const history={status:{completed:true},prompt:[0,"job",{20:{class_type:"AtelierSave"},
    21:{class_type:"PreviewImage"},22:{class_type:"PreviewAny"}}],outputs:{
    20:{atelier_run:["draft"],images:[{filename:"draft.png"}]},
    21:{images:[{filename:"gone.png",type:"temp"}]},22:{text:["current"]}}};
  api.fetchApi=async path=>{
    if(path.startsWith("/jobs?"))return json({jobs:[{id:"job",create_time:12}]});
    if(path==="/history/job")return json({job:history});
    if(path.startsWith("/userdata/"))return json(cached);
    return json(data);
  };
  const before=globalThis.Image;
  t.after(()=>{if(before)globalThis.Image=before;else delete globalThis.Image});
  globalThis.Image=class{async decode(){if(this.src.includes("gone.png"))throw Error("expired")}};
  const open=()=>restoreResults(node,app,api,input);
  const result=await open();await tick();
  assert.equal(result.run,"draft");
  assert.equal(node.imgs[0].src,"/character_atelier/versions/draft/output/0");
  assert.equal(picture.imgs[0].src,png);
  assert.equal(mask.imgs,undefined);
  assert.equal(widget.value,"current");
  assert.equal(node.caRun,undefined);assert.deepEqual(app.nodeOutputs,{});
  clearRestored(node);
  assert.equal(node.imgs,undefined);assert.equal(picture.imgs,undefined);assert.equal(widget.value,"");
  cached.run="other";
  await open();await tick();
  assert.equal(picture.imgs,undefined);
  assert.equal(widget.value,"current");
});

test("a late lookup cannot overwrite a fresh execution or a switched image",async()=>{
  for(const change of ["job","input","graph"]){
    const {node,app,api,data,input}=fixture();
    const waiting=Promise.withResolvers();
    api.fetchApi=()=>waiting.promise;
    const result=restoreResults(node,app,api,input);
    if(change==="job")node.caOutput={filename:"new.png"};
    if(change==="input")input.value="another.png";
    if(change==="graph")node.graph._nodes=[];
    waiting.resolve(json(data));
    assert.equal(await result,undefined);assert.equal(node.imgs,undefined);
  }
});
