import assert from "node:assert/strict";
import {test} from "node:test";
import {registerInputImage,syncInputImages} from "../web/handoff_inputs.mjs";

const load=value=>({type:"LoadImage",widgets:[{name:"image",value,options:{values:["original.png"]}}]});
const response=files=>({ok:true,json:async()=>({LoadImage:{input:{required:{image:[files,{image_upload:true}]}}}})});

for(const type of ["AtelierBrush","AtelierFoldCanvas"]){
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
