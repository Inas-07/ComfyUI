import {test} from "node:test";
import assert from "node:assert/strict";
import {forest,currentRun,chooseVersion,service,libraryEvents} from "../web/versions.mjs";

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
