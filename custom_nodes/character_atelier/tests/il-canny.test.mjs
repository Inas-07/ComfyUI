import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {upgradeILCannyGuide} from "../web/il_canny.mjs";
import {upgradeILSkinReference,upgradeStageComposite} from "../web/prompt_upgrade.mjs";
import {upgradeStageLoras} from "../web/stage_loras.mjs";
import {setInput} from "../web/exchange.mjs";

const read=name=>JSON.parse(readFileSync(new URL("../../../user/default/workflows/"+name+".json",import.meta.url),"utf8"));
const node=(graph,id)=>graph.nodes.find(n=>n.id===id);
function skinGraph(){
  const graph=read("skinGen-IL");
  upgradeStageComposite(graph);
  upgradeILSkinReference(graph);
  assert(!node(graph,73));
  return graph;
}

for(const compact of [true,false]){
  test("IL skin Canny preserves settings and wiring with "+(compact?"5 snapshot":"8 editor")+" inputs",()=>{
    const graph=skinGraph(),get=id=>node(graph,id);
    if(!compact)upgradeStageLoras(graph);
    const guide=get(66),sampler=get(15);
    if(compact)guide.inputs.length=5;
    guide.widgets_values=[1.05,.12,.93];
    sampler.widgets_values[3]=3.5;
    const before=structuredClone(graph);
    upgradeILCannyGuide(graph,5.75);
    assert.equal(guide.type,"AtelierILCannyGuide");
    assert.equal(guide.properties["Node name for S&R"],guide.type);
    assert.deepEqual(guide.widgets_values,[1.05,.12,.93,5.75]);
    assert.deepEqual(guide.inputs.slice(0,6).map(s=>s.name),["positive","negative","control_net","image","model","vae"]);
    if(!compact)assert.deepEqual(guide.inputs.slice(6).map(s=>s.name),["strength","start_percent","end_percent","轮廓CFG"]);
    assert.deepEqual(guide.outputs.map(s=>s.name),["positive","negative","model"]);
    assert(guide.pos[1]+guide.size[1]+40<=sampler.pos[1]);
    for(const n of graph.nodes)if(n.id!==66&&n.id!==10)assert.deepEqual(n,node(before,n.id));
    const source=(dest,slot)=>graph.links.find(l=>l[3]===dest&&l[4]===slot).slice(1,3);
    assert.deepEqual(source(66,4),[10,0]);
    assert.deepEqual([source(15,0),source(15,1),source(15,2)],[[66,2],[66,0],[66,1]]);
    assert.equal(graph.links.length,before.links.length+1);
    assert.equal(new Set(graph.links.map(l=>l[0])).size,graph.links.length);
    for(const [id,from,out,to,input] of graph.links){
      assert(get(from).outputs[out].links.includes(id));
      assert.equal(get(to).inputs[input].link,id);
    }
    if(compact)upgradeStageLoras(graph);
    guide.widgets_values[3]=4.25;
    setInput(graph,"new.png","xixi",{record:{id:"new.png",m:"paint"}});
    assert.equal(guide.widgets_values[3],4.25);
    const saved=structuredClone(graph);
    upgradeILCannyGuide(graph,6);
    assert.deepEqual(graph,saved);
  });
}

test("Canny migration skips unavailable node definitions, custom connections and external controls",()=>{
  const base=skinGraph();
  const unchanged=(graph,cfg)=>{
    const before=structuredClone(graph);
    upgradeILCannyGuide(graph,cfg);
    assert.deepEqual(graph,before);
  };
  unchanged(base,undefined);
  for(const change of [
    g=>node(g,66).inputs[5].link=777,
    g=>node(g,66).inputs[4].link=777,
    g=>node(g,15).inputs.find(s=>s.name==="cfg").link=777,
    g=>node(g,76).widgets_values[0]="other.safetensors",
    g=>node(g,66).mode=4,
    g=>g.links.push([777,66,0,999,0,"CONDITIONING"]),
    g=>g.links.find(l=>l[3]===66&&l[4]===3)[1]=999,
    g=>g.links.find(l=>l[3]===15&&l[4]===0)[1]=999,
    g=>g.links.find(l=>l[3]===10&&l[4]===0)[1]=999
  ]){
    const graph=structuredClone(base);
    change(graph);
    unchanged(graph,5.75);
  }
});

test("other five split templates retain their own guides",()=>{
  for(const name of ["skinGen","clothGen","skinGen-ANIMA","clothGen-ANIMA","clothGen-IL"]){
    const graph=read(name),before=structuredClone(graph);
    upgradeILCannyGuide(graph,5.75);
    assert.deepEqual(graph,before,name);
  }
});
