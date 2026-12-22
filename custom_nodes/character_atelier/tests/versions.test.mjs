import {test} from "node:test";
import assert from "node:assert/strict";
import {forest,currentRun,viewedRun,installVersionGuard,chooseVersion,service,libraryEvents} from "../web/versions.mjs";

function row(id,created,source,parent=null){
  return {id,kind:"xixi",workflowId:"portrait",primary:"1",created,parent,
    inputs:[{node:"1",name:"same-name.png",sha256:source}]};
}

test("copies of the same source share a root and siblings retain distinct parent outputs",()=>{
  const root=row("root",1,"a"),repeat=row("retry",2,"a");
  const other=row("different",3,"b");
  const one=row("one",4,"c",{id:"root",index:1});
  const two=row("two",5,"d",{id:"root",index:0});
  const next=row("next",6,"e",{id:"one",index:0});
  const roots=forest([next,one,two,root,repeat,other]);
  assert.equal(roots.length,2);
  const first=roots.find(r=>r.image.sha256==="a");
  assert.equal(first.children.length,2);
  const children=first.children.find(n=>n.row.id==="root").children;
  assert.deepEqual(children.map(n=>n.row.parent.index),[1,0]);
  assert.equal(children[0].children[0].row.id,"next");
});

test("queue guard targets just the latest undecided run of this workflow",()=>{
  const output={type:"AtelierSave",graph:{id:"portrait"}};
  const data={versions:[],pending:[
    {...row("elsewhere",4,"a"),workflowId:"other"},
    {...row("folds",3,"b"),kind:"folds"},
    row("current",2,"c"),row("older",1,"d")]};
  assert.equal(currentRun(data,output).id,"current");
  data.dismissed={portrait:2};
  assert.equal(currentRun(data,output),undefined);
  data.dismissed={};data.versions=[row("saved",5,"e")];
  assert.equal(currentRun(data,output),undefined);
  data.pending.unshift(row("new",6,"e"));
  assert.equal(currentRun(data,output).id,"new");
});

test("run prompt follows the executed save node across concurrent jobs, never another tab",()=>{
  const own=row("own",1,"a"),other=row("other",2,"b");
  const node={type:"AtelierSave",graph:{id:"portrait"},caRun:own.id};
  const data={pending:[other,own],versions:[]};
  assert.equal(currentRun(data,node),own);
  assert.equal(currentRun(data,{...node,graph:{id:"different"}}),undefined);
  data.pending.pop();
  assert.equal(currentRun(data,node),undefined);
  data.versions.push(own);
  assert.equal(currentRun(data,node),undefined);
  delete node.caRun;
  data.pending.unshift({...row("api",3,"c"),workflowId:null});
  assert.equal(currentRun(data,node),other);
});

test("reopening an archived graph queues directly even with a newer draft under the same ID",async()=>{
  const saved=row("saved",1,"a"),draft=row("draft",2,"a");
  const data={pending:[draft],versions:[saved]};
  const workflow={id:"portrait",nodes:[{id:4,widgets_values:[0.85]}]};
  const graph={id:workflow.id,serialize:()=>workflow};
  const node={type:"AtelierSave",id:20,graph};
  graph._nodes=[node];
  const calls=[],submissions=[];
  const api={fetchApi:async(url,options)=>{
    calls.push(url);
    if(options.method==="POST"){
      assert.ok(url.endsWith("/versions/match"));
      assert.deepEqual(JSON.parse(options.body),{kind:"xixi",workflow});
      return {ok:true,json:async()=>saved.id};
    }
    return {ok:true,json:async()=>data};
  }};
  const app={graph,queuePrompt(...args){submissions.push(args);return true}};
  installVersionGuard(app,api);
  assert.equal(await app.queuePrompt(0,1),true);
  assert.deepEqual(submissions,[[0,1]]);
  assert.equal(calls.length,2);
  assert.deepEqual(data.pending,[draft]);
});

test("restored execution IDs and full output batches take precedence over settings",async()=>{
  const saved={...row("saved",1,"a"),images:[{name:"1.png"},{name:"2.png"}]};
  const draft={...row("draft",2,"a"),images:[{name:"1.png"},{name:"3.png"}]};
  const data={pending:[draft],versions:[saved]};
  const graph={id:"portrait",serialize:()=>assert.fail("unexpected snapshot comparison")};
  const node={type:"AtelierSave",id:20,graph};
  const app={nodeOutputs:{20:{atelier_run:[saved.id]}}};
  const resolve=async()=>currentRun(data,node,await viewedRun({},app,data,node));
  assert.equal(await resolve(),undefined);
  app.nodeOutputs[20]={images:saved.images.map(im=>({filename:im.name,type:"output"}))};
  assert.equal(await resolve(),undefined);
  app.nodeOutputs[20].images[1].filename="3.png";
  assert.equal(await resolve(),draft);
  node.caRun=saved.id;
  assert.equal(await resolve(),undefined);
});

test("a missing snapshot match keeps the draft prompt and respects dismissal",async()=>{
  const saved=row("saved",1,"a"),draft=row("draft",2,"a");
  const data={pending:[draft],versions:[saved]};
  const graph={id:"portrait",serialize:()=>({id:"portrait",nodes:[]})};
  const node={type:"AtelierSave",id:20,graph};
  const api={fetchApi:async()=>({ok:true,json:async()=>null})};
  assert.equal(currentRun(data,node,await viewedRun(api,{},data,node)),draft);
  data.dismissed={portrait:2};
  assert.equal(currentRun(data,node,await viewedRun({},{},data,node)),undefined);
});

test("sidebar opens the chosen row without a save node, including on an empty canvas",()=>{
  const saved=row("saved",1,"abc"),draft=row("draft",2,"abc");
  const data={pending:[draft],versions:[saved]};
  assert.equal(chooseVersion(data),saved);
  assert.equal(chooseVersion(data,undefined,draft.id),draft);
  assert.equal(chooseVersion(data,{type:"AtelierSave",graph:{id:"portrait"}}),draft);
  assert.equal(chooseVersion({pending:[draft],versions:[]}),draft);
  assert.equal(chooseVersion({pending:[],versions:[]}),undefined);
});

test("the open sidebar receives changes only after successful library mutations",async()=>{
  let count=0;
  const change=()=>count++;
  libraryEvents.addEventListener("change",change);
  try{
    const api={fetchApi:async()=>({ok:true,json:async()=>true})};
    await service(api);
    await service(api,"transfer",{id:"a",index:0});
    assert.equal(count,0);
    await service(api,"commit",{id:"a"});
    await service(api,"skip",{id:"b"});
    api.fetchApi=async()=>({ok:false,status:400,text:async()=>"not saved"});
    await assert.rejects(service(api,"commit",{id:"c"}),/not saved/);
    assert.equal(count,2);
  }finally{libraryEvents.removeEventListener("change",change)}
});
