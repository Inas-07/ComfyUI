import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {registerInputImage,syncInputImages} from "../web/handoff_inputs.mjs";
import {setInput} from "../web/exchange.mjs";
import {stageWorkflow} from "../web/versions.mjs";

test("adapter templates allow green overlap on load and on a fresh handoff",()=>{
  for(const family of ["IL","ANIMA"])for(const stage of ["skinGen","clothGen"]){
    const name=stageWorkflow({family},stage);
    const file=new URL(`../../../user/default/workflows/${name}.json`,import.meta.url);
    const graph=JSON.parse(readFileSync(file,"utf8"));
    const brush=graph.nodes.find(n=>n.type==="AtelierAdapterBrush");
    assert.equal(brush.widgets_values[2],false,name);
    setInput(graph,"new.png","xixi",{record:{id:"new.png",m:"paint"}});
    assert.equal(brush.widgets_values[2],false,name);
  }
});

test("family-specific continuation preserves the target protection widget",()=>{
  for(const family of ["IL","ANIMA"]){
    assert.equal(stageWorkflow({family},"clothGen"),"clothGen-"+family);
    assert.equal(stageWorkflow({},"clothGen"),"clothGen");
    const brush={type:"AtelierAdapterBrush",inputs:[{name:"原图",link:1}],widgets_values:["红蓝分区",""]};
    const load={id:1,type:"LoadImage",widgets_values:["original.png"]};
    const stage={type:"AtelierClothStage",widgets_values:["整个有效红区",""]};
    const graph={nodes:[brush,load,stage],links:[[1,1]]};
    const record={id:"new.png",m:"paint"};
    setInput(graph,record.id,"xixi",{record});
    assert.deepEqual(brush.widgets_values,["红蓝分区",JSON.stringify(record),false]);
    assert.equal(stage.widgets_values[0],"仅红蓝交叠");
    setInput(graph,record.id,"xixi",{record,protectGreen:true});
    assert.equal(brush.widgets_values[2],true);
    setInput(graph,record.id,"xixi",{record});
    assert.equal(brush.widgets_values[2],true);
    setInput(graph,record.id,"xixi",{record,protectGreen:false});
    assert.equal(brush.widgets_values[2],false);
  }
});

const load=value=>({type:"LoadImage",widgets:[{name:"image",value,options:{values:["original.png"]}}]});
const response=files=>({ok:true,json:async()=>({LoadImage:{input:{required:{image:[files,{image_upload:true}]}}}})});

for(const type of ["AtelierBrush","AtelierAdapterBrush","AtelierFoldCanvas"]){
  test(type+" resolves the new continuation image before graph validation",async()=>{
    const image=load("Atelier_new.png"),missing=load("missing.png");
    const graph={_nodes:[{type},image,missing]};
    let calls=0;
    const api={async fetchApi(path,options){
      calls++;
      assert.equal(path,"/object_info/LoadImage");
      assert.equal(options.cache,"no-store");
      return response(["Atelier_new.png","other.png"]);
    }};
    await syncInputImages(graph,api);
    assert.equal(calls,1);
    assert.equal(image.widgets[0].value,"Atelier_new.png");
    assert.deepEqual(image.widgets[0].options.values,["original.png","Atelier_new.png"]);
    assert.deepEqual(missing.widgets[0].options.values,["original.png"]);
    graph._nodes.pop();
    await syncInputImages(graph,api);
    assert.equal(calls,1);
  });
}

test("a late lookup cannot replace a newly selected file or affect unrelated graphs",async()=>{
  const node=load("a.png"),w=node.widgets[0],graph={_nodes:[node]};
  let calls=0;
  const api={async fetchApi(){
    calls++;w.value="b.png";return response(["a.png"]);
  }};
  await syncInputImages(graph,api);
  assert.equal(calls,0);
  graph._nodes.push({type:"AtelierSave"});
  await syncInputImages(graph,api);
  assert.equal(w.value,"b.png");
  assert.deepEqual(w.options.values,["original.png"]);
  registerInputImage(w,"b.png");
  registerInputImage(w,"b.png");
  assert.deepEqual(w.options.values,["original.png","b.png"]);
});
