import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {powerLoader,upgradeStageLoras} from "../web/stage_loras.mjs";
import {upgradeStageComposite} from "../web/prompt_upgrade.mjs";

const read = (name="skinGen-ANIMA") => JSON.parse(readFileSync(
  new URL("../../../user/default/workflows/"+name+".json",import.meta.url),"utf8"));

for (const family of ["","-IL","-ANIMA"]) for (const stage of ["skinGen","clothGen"]) {
  const name=stage+family;
  test(name+" routes model and both CLIP encoders through one empty stack, in either extension order",()=>{
    for (const order of [[upgradeStageComposite,upgradeStageLoras],[upgradeStageLoras,upgradeStageComposite]]) {
      const graph=read(name), node=id=>graph.nodes.find(n=>n.id===id);
      const controls=graph.nodes.map(n=>structuredClone(n.widgets_values));
      for (const upgrade of order) upgrade(graph);
      const stack=node(84);
      assert.equal(stack.type,powerLoader);
      assert.equal(stack.mode,4);
      assert.deepEqual(stack.widgets_values,[]);
      assert.deepEqual(graph.nodes.slice(0,-1).map(n=>n.widgets_values),controls);
      assert.equal(new Set(graph.links.map(l=>l[0])).size,graph.links.length);
      for (const [id,src,out,dst,slot] of graph.links) {
        assert(node(src).outputs[out].links.includes(id));
        assert.equal(node(dst).inputs[slot].link,id);
      }
      const source=(dest,input=0)=>graph.links.find(l=>l[3]===dest&&l[4]===input).slice(1,3);
      assert.deepEqual([source(84),source(84,1)],[[9,0],[9,1]]);
      assert.deepEqual([source(10),source(11),source(12)],[[84,0],[84,1],[84,1]]);
      if (family) assert.deepEqual(source(9),[81,0]);
      if (family==="-ANIMA") assert.deepEqual([source(66),source(15)],[[10,0],[66,0]]);
      else if (name==="skinGen") assert.deepEqual([source(73),source(15)],[[10,0],[73,0]]);
      else assert.deepEqual(source(15),[10,0]);
      if (name==="skinGen-IL") {
        assert(!node(73));
        assert.deepEqual(source(14,1),[81,2]);
      }
      assert.deepEqual([source(13,1),source(16,1),source(5,1)],[[9,2],[9,2],[9,3]]);
      assert.equal(stack.pos[0],node(9).pos[0]);
      const above=node(81)||node(73)||node(5);
      assert(above.pos[1]+above.size[1]+40<=stack.pos[1]);
      assert(stack.pos[1]+stack.size[1]+40<=node(13).pos[1]);
      stack.widgets_values.push({on:true,lora:"example.safetensors",strength:-.35});
      stack.mode=0;
      const saved=structuredClone(graph);
      for (const upgrade of order) upgrade(graph);
      assert.deepEqual(graph,saved);
    }
  });
}

test("other templates and custom model or CLIP paths stay untouched",()=>{
  const cases=[read("molotov"),read("半透明分层")];
  for (const target of [10,11,12]) {
    const graph=read();
    graph.links.find(link=>link[3]===target&&link[4]===0)[1]=101;
    cases.push(graph);
  }
  for (const graph of cases) {
    const before=structuredClone(graph);
    upgradeStageLoras(graph);
    assert.deepEqual(graph,before);
  }
});

test("custom layout and occupied node IDs are preserved",()=>{
  const graph=read();
  const note=graph.nodes.find(n=>n.id===80);
  note.pos=[2500,40];
  graph.nodes.push({...note,id:84,pos:[2500,300]});
  const before=structuredClone(note);
  upgradeStageLoras(graph);
  const stack=graph.nodes.at(-1);
  assert.deepEqual(note,before);
  assert.equal(stack.id,85);
  assert(stack.pos[0]>note.pos[0]+note.size[0]);
});
