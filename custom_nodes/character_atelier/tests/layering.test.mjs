import {test} from "node:test";
import assert from "node:assert/strict";
import {scopeFor} from "../web/mask_layers.mjs";
import {currentRun,editorType,workflowKind,workflows} from "../web/versions.mjs";
import {setInput} from "../web/exchange.mjs";
import {keepAlpha} from "../web/handoff_inputs.mjs";
import {readFileSync} from "node:fs";

const load=()=>JSON.parse(readFileSync(new URL("../../../user/default/workflows/半透明分层.json",import.meta.url),"utf8"));

test("layer selection has its own drafts and its own pending version",()=>{
  const output={type:"AtelierLayerSave",graph:{id:"abc"}};
  assert.notEqual(scopeFor("AtelierLayerBrush"),scopeFor("AtelierBrush"));
  assert.ok(editorType(output.type));
  assert.equal(workflows[workflowKind(output)],"半透明分层");
  const data={versions:[],pending:["xixi","folds","layers"].map(kind=>({kind,workflowId:"abc",created:4}))};
  assert.equal(currentRun(data,output).kind,"layers");
  assert.equal(currentRun(data,{...output,type:"AtelierSave"}).kind,"xixi");
});

test("the separate graph preserves original coordinates and saves only straight RGBA",()=>{
  const g=load(),nodes=new Map(g.nodes.map(n=>[n.id,n]));
  for(const [id,from,out,to,input,type] of g.links){
    const a=nodes.get(from).outputs[out],b=nodes.get(to).inputs[input];
    assert.ok(a.links.includes(id));assert.equal(b.link,id);
    assert.equal(a.type,type);assert.equal(b.type,type);
  }
  assert.equal(nodes.get(3).type,"AtelierLayerBrush");
  assert.equal(JSON.parse(nodes.get(3).widgets_values[1]).id,nodes.get(1).widgets_values[0]);
  assert.ok(g.links.some(l=>l[1]===4&&l[2]===0&&l[3]===20));
  assert.ok(g.links.some(l=>l[1]===4&&l[2]===2&&l[3]===5));
});

test("continuation clears demo selection and preserves layer alpha only for an extracted source",()=>{
  for(const kind of ["layers","xixi","folds"]){
    const g=load(),id=g.id,n=i=>g.nodes.find(v=>v.id===i);
    setInput(g,"new.png",kind);
    assert.notEqual(g.id,id);
    assert.equal(n(1).widgets_values[0],"new.png");
    assert.deepEqual(n(3).widgets_values,["自己画选区",""]);
    assert.equal(n(4).widgets_values[0],kind==="layers"?keepAlpha:"单图估算");
  }
});
