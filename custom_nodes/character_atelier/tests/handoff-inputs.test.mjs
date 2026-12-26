import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {registerInputImage,syncInputImages} from "../web/handoff_inputs.mjs";
import {setInput,receiveResult} from "../web/exchange.mjs";
import {stageWorkflow} from "../web/versions.mjs";
import {upgradeStageComposite,upgradeILSkinReference,pasteSummary,syncPasteControls} from "../web/prompt_upgrade.mjs";

test("only matching split composites acquire a single protection wire, keeping B03 and handoff data",()=>{
  for(const family of ["","-IL","-ANIMA"])for(const stage of ["skinGen","clothGen"]){
    const file=new URL(`../../../user/default/workflows/${stage}${family}.json`,import.meta.url);
    const graph=JSON.parse(readFileSync(file,"utf8"));
    const get=id=>graph.nodes.find(n=>n.id===id);
    if(get(19).type==="AtelierILSkinComposite"){
      const copy=structuredClone(graph);
      upgradeStageComposite(graph);
      assert.deepEqual(graph,copy);
      continue;
    }
    const before=structuredClone(get(8)),links=structuredClone(graph.links);
    const custom=structuredClone(graph);
    custom.links.find(l=>l[3]===19&&l[4]===2)[1]=18;
    const unchanged=structuredClone(custom);
    upgradeStageComposite(custom);
    assert.deepEqual(custom,unchanged);
    upgradeStageComposite(graph);
    const merge=get(19),port=family?8:2;
    assert.equal(merge.type,"AtelierStageComposite");
    assert.deepEqual(get(8),before);
    assert.deepEqual(graph.links,[...links,[graph.last_link_id,3,port,19,6,"MASK"]]);
    assert.equal(merge.inputs[6].link,graph.last_link_id);
    assert.equal(get(3).outputs[port].links.at(-1),graph.last_link_id);
    const next=get(83)||get(17);
    assert(merge.pos[1]+merge.size[1]+40<=next.pos[1]);
    if(get(83))assert(next.pos[1]+next.size[1]+40<=get(17).pos[1]);
    merge.widgets_values=[.25,"按选区外扩",9];
    upgradeStageComposite(graph);
    assert.deepEqual(merge.widgets_values,["旧版混合","按选区外扩",9,"向内",5,.25]);
    const once=structuredClone(graph);
    upgradeStageComposite(graph);
    assert.deepEqual(graph,once);
    setInput(graph,"new.png","xixi",{record:{id:"new.png",m:"paint"},edges:{id:"new.png"}});
    assert.deepEqual(merge.widgets_values,once.nodes.find(n=>n.id===19).widgets_values);
    assert.equal(JSON.parse(get(8).widgets_values.at(-1)).id,"new.png");
  }
});

test("old slider endpoints choose the corresponding mode while wired mixes stay wired",()=>{
  for(const [ratio,expected,link] of [[0,"直接回贴",null],[1,"选区羽化",null],[1,"旧版混合",33]]){
    const merge={type:"AtelierStageComposite",title:"自定义名称",inputs:[{name:"羽化占比",link}],
      widgets_values:[ratio,"整个局部框",12]};
    upgradeStageComposite({version:.4,nodes:[merge],links:[]});
    assert.deepEqual(merge.widgets_values,[expected,"整个局部框",12,"向内",5,ratio]);
    assert.equal(merge.title,"自定义名称");
  }
});

test("paste modes retain hidden values and show only active controls on 03 and 19",()=>{
  const widget=(name,value)=>({name,value,type:typeof value==="string"?"combo":"number"});
  const stage={type:"AtelierSkinStage",widgets:[widget("羽化",.5),widget("皮肤内羽化",10),widget("采样扩边",8)]};
  const node={graph:{},inputs:[{name:"回贴范围"}],getInputNode:()=>stage,
    widgets:[widget("回贴模式","选区羽化"),widget("直贴范围","按选区外扩"),widget("外扩像素",9),
      widget("羽化方向","双向"),widget("羽化宽度",4),widget("羽化占比",.25)]};
  const [mode,scope,radius,side,width,mix]=node.widgets;
  const active=n=>n.widgets.filter(w=>!w.hidden).map(w=>w.name);
  const check=(keys,message)=>{
    syncPasteControls(node);
    assert.deepEqual(active(node),["回贴模式",...keys]);
    assert.match(pasteSummary(node),message);
  };
  check(["羽化方向","羽化宽度"],/内外各过渡 4/);
  assert.deepEqual(active(stage),["采样扩边"]);
  mode.value="直接回贴";
  check(["直贴范围","外扩像素"],/9 个原图像素/);
  scope.value="整个局部框";
  check(["直贴范围"],/忽略外扩像素/);
  scope.value="按选区外扩";radius.value=0;
  check(["直贴范围","外扩像素"],/仅贴当前选区/);
  mode.value="旧版混合";
  check(["直贴范围","外扩像素","羽化占比"],/直贴 75%.*旧羽化 25%/);
  assert.deepEqual(active(stage),["羽化","皮肤内羽化","采样扩边"]);
  mix.value=1;
  check(["羽化占比"],/旧版羽化/);
  mode.value="选区羽化";
  check(["羽化方向","羽化宽度"],/内外各过渡 4/);
  assert.equal(side.type,"combo");assert.equal(width.type,"number");
  assert.deepEqual(stage.widgets.map(w=>w.value),[.5,10,8]);
});

test("all adapters allow red and green to overlap; only IL skin has a paste-only lock",()=>{
  for(const family of ["IL","ANIMA"])for(const stage of ["skinGen","clothGen"]){
    const name=stageWorkflow({family},stage);
    const file=new URL(`../../../user/default/workflows/${name}.json`,import.meta.url);
    const graph=JSON.parse(readFileSync(file,"utf8"));
    const brush=graph.nodes.find(n=>n.id===3),paste=graph.nodes.find(n=>n.id===19);
    const il=name==="skinGen-IL";
    assert.equal(brush.type,il?"AtelierILSkinBrush":"AtelierAdapterBrush");
    assert.equal(brush.widgets_values[2],il?undefined:false,name);
    if(il)assert.equal(paste.widgets_values[6],false);
    setInput(graph,"new.png","xixi",{record:{id:"new.png",m:"paint"}});
    assert.equal(brush.widgets_values[2],il?undefined:false,name);
    if(il){
      setInput(graph,"other.png","xixi",{record:{id:"other.png",m:"paint"},protectGreen:true});
      assert.equal(paste.widgets_values[6],true);
      assert.equal(brush.widgets_values.length,2);
    }
    const before=structuredClone(graph);
    upgradeILSkinReference(graph);
    assert.deepEqual(graph,before);
  }
});

test("old IL skin graphs with or without #73 move protection to the final paste exactly once",()=>{
  const graph=JSON.parse(readFileSync(new URL("../../../user/default/workflows/skinGen-IL.json",import.meta.url),"utf8"));
  const get=id=>graph.nodes.find(n=>n.id===id);
  const brush=get(3),ref=get(81);
  assert(!get(73));
  const paste=get(19);
  assert.equal(brush.widgets_values.length,2);
  assert.equal(paste.type,"AtelierILSkinComposite");
  assert.equal(ref.widgets_values[2],"原图绿色选区");
  brush.type="AtelierAdapterBrush";brush.widgets_values.push(true);
  ref.type="AtelierILReference";
  paste.type="AtelierStageComposite";paste.widgets_values.pop();
  const lock=paste.inputs.splice(7,1)[0].link;
  graph.links=graph.links.filter(l=>l[0]!==lock);
  brush.outputs[2].links=brush.outputs[2].links.filter(i=>i!==lock);
  for(const [src,port,type] of [[3,8,"MASK"],[8,2,"ATELIER_RECT"]]){
    const id=++graph.last_link_id,slot=src===3?4:5;
    get(src).outputs[port].links.push(id);
    graph.links.push([id,src,port,81,slot,type]);
    ref.inputs.splice(slot,0,{type,link:id});
  }
  const newer=structuredClone(graph);
  upgradeILSkinReference(newer);
  assert.equal(newer.nodes.find(n=>n.id===19).widgets_values[6],false);
  assert.equal(newer.nodes.find(n=>n.id===3).widgets_values.length,2);
  ref.widgets_values[3]=1;
  get(15).widgets_values[3]=4.5;
  const strokes=brush.widgets_values[1];
  const old={id:73,type:"AtelierSkinReference",inputs:[],outputs:[{links:[]},{links:[]}],widgets_values:[8]};
  graph.nodes.push(old);
  for(const [i,from,out,type] of [[0,10,0,"MODEL"],[1,3,8,"MASK"],[2,81,2,"MASK"],[3,8,2,"ATELIER_RECT"]]){
    const id=++graph.last_link_id;
    old.inputs.push({link:id});
    get(from).outputs[out].links.push(id);
    graph.links.push([id,from,out,73,i,type]);
  }
  for(const [dest,slot,port] of [[15,0,0],[14,1,1]]){
    const link=graph.links.find(l=>l[3]===dest&&l[4]===slot);
    const src=get(link[1]).outputs[link[2]];
    src.links=src.links.filter(id=>id!==link[0]);
    old.outputs[port].links.push(link[0]);
    link[1]=73;link[2]=port;
  }
  const custom=structuredClone(graph);
  custom.links.push([++custom.last_link_id,73,0,100,0,"MODEL"]);
  const before=structuredClone(custom);
  upgradeILSkinReference(custom);
  assert.deepEqual(custom,before);
  upgradeStageComposite(graph);
  upgradeILSkinReference(graph);
  assert(!get(73));
  assert.equal(brush.type,"AtelierILSkinBrush");
  assert.equal(brush.widgets_values.length,2);
  assert.equal(paste.widgets_values[6],false);
  assert.equal(ref.type,"AtelierILSkinReference");
  assert(!graph.links.some(l=>l[3]===81&&l[4]>=4));
  assert.equal(brush.widgets_values[1],strokes);
  assert.equal(ref.widgets_values[3],1);
  assert.equal(get(15).widgets_values[3],4.5);
  const source=(dest,slot)=>graph.links.find(l=>l[3]===dest&&l[4]===slot).slice(1,3);
  assert.deepEqual([source(81,1),source(81,3),source(19,6),source(19,7)],[[3,2],[8,1],[3,8],[3,2]]);
  assert.deepEqual([source(9,0),source(14,1),source(15,0)],[[81,0],[81,2],[10,0]]);
  for(const [id,from,out,to,input] of graph.links){
    assert(get(from).outputs[out].links.includes(id));
    assert.equal(get(to).inputs[input].link,id);
  }
  paste.widgets_values[6]=true;
  const saved=structuredClone(graph);
  upgradeILSkinReference(graph);
  assert.deepEqual(graph,saved);
});

test("receiving an IL skin version restores protection only at the final composite",()=>{
  const brush={type:"AtelierILSkinBrush"},paste={type:"AtelierILSkinComposite"},stage={type:"AtelierSkinStage"};
  const node={graph:{_nodes:[brush,stage,paste]}},input={image:{value:"before.png",options:{values:[]}}};
  receiveResult(node,brush,{name:"next.png",record:{m:"paint"},protectGreen:true},{
    widget:(n,key)=>n[key],set:(n,key,v)=>n[key]=v,source:()=>input
  });
  assert.equal(paste.保护绿色,true);
  assert.equal(brush.保护绿色,undefined);
  assert.equal(JSON.parse(brush.笔迹).m,"paint");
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

for(const type of ["AtelierBrush","AtelierAdapterBrush","AtelierILSkinBrush","AtelierFoldCanvas"]){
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
