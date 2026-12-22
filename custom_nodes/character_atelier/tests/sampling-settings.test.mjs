import {test} from "node:test";
import assert from "node:assert/strict";
import {AUTO_SETTINGS,effectiveValues,normalizeSettings,skinPreviewJob} from "../web/sampling_settings.mjs";
import {fitSkinControls} from "../web/prompt_upgrade.mjs";

test("D07 preview preserves actual inputs but cannot run a sampler, loader or save",()=>{
  const node=(class_type,inputs)=>({class_type,inputs});
  const graph={
    1:node("LoadImage",{image:"picture.png"}),
    3:node("AtelierBrush",{原图:["1",0],透明遮罩:["1",1],方案:"自己画选区",笔迹:'{"box":[2,3,40,50]}'}),
    4:node("AtelierSettings",{任务:["3",4],模型:["9",3]}),
    6:node("AtelierPalette",{原图:["1",0],取色保护:["3",2]}),
    7:node("AtelierSkinBase",{原图:["1",0],新皮肤:["3",1],三色值:["6",0],类型:["4",1],打底方式:"原图直通"}),
    9:node("AtelierModelLoader",{模型:"WAI Illustrious v17"}),
    15:node("KSampler",{}),20:node("AtelierSave",{})
  };
  const before=structuredClone(graph);
  const {prompt,mode,box,origin}=skinPreviewJob(graph,7);
  assert.deepEqual(graph,before);
  assert.deepEqual(Object.keys(prompt),["1","3","4","6","7","skinPreview","knownPreview"]);
  assert.equal(prompt[4].inputs.模型,"WAI Illustrious v17");
  assert.equal(mode,"原图直通");
  assert.equal(origin,"picture.png");
  assert.deepEqual(box,[2,3,40,50]);
  assert.deepEqual(prompt.knownPreview.inputs.mask,["7",1]);
  const handSeam=structuredClone(graph);
  handSeam[73]=node("MaskComposite",{destination:["3",0],source:["3",6],operation:"subtract",x:0,y:0});
  handSeam[7].inputs.新皮肤=["73",0];
  const lab=skinPreviewJob(handSeam,7);
  assert.deepEqual(lab.box,box);
  assert.deepEqual(lab.prompt[73],handSeam[73]);
  assert(!lab.prompt[15]&&!lab.prompt[20]);
  graph[7].inputs.原图=["15",0];
  assert.throws(()=>skinPreviewJob(graph,7),/预览仅支持/);
});

test("the stock D column has room for preview and the mode picker",()=>{
  const nodes=[
    [24,"PreviewImage",337,248],[28,"PreviewAny",644,126],
    [7,"AtelierSkinBase",837,130],[33,"Note",1023,97]
  ].map(([id,type,y,h])=>({id,type,pos:[1772,y],size:[368,h]}));
  fitSkinControls({nodes});
  assert.equal(nodes[2].size[1],210);
  for(let i=1;i<nodes.length;i++)assert(nodes[i].pos[1]-nodes[i-1].pos[1]>=nodes[i-1].size[1]+40);
});

test("H18 controls fit the stock stack without changing user positions or settings",()=>{
  const graph={nodes:[
    {id:18,type:"AtelierSkinMatch",pos:[1772,1440],size:[422,186],widgets_values:["","补画皮肤",.85]},
    {id:19,type:"AtelierComposite",pos:[1772,1644],size:[422,171]},
    {id:37,type:"Note",pos:[1772,1886],size:[422,103]}
  ]};
  const custom=structuredClone(graph);
  custom.nodes[1].pos[0]+=4;
  const before=structuredClone(custom);
  fitSkinControls(custom);
  assert.deepEqual(custom,before);
  fitSkinControls(graph);
  const [match,composite,note]=graph.nodes;
  assert.deepEqual(match.widgets_values,["","补画皮肤",.85]);
  assert(match.pos[1]+match.size[1]+40<=composite.pos[1]);
  assert(composite.pos[1]+composite.size[1]+40<=note.pos[1]);
  const once=structuredClone(graph);
  fitSkinControls(graph);
  assert.deepEqual(graph,once);
});

const presets={
  examples:{"衣料示例":"arm"},
  tasks:{
    custom:{kind:"补画皮肤",erase:false,amount:.53,seed:381219},
    arm:{kind:"衣物破损",erase:false,amount:.42,seed:6941},
    tie:{kind:"补画皮肤",erase:true,amount:.53,seed:12511}
  },
  customAmounts:{"补画皮肤":.53,"衣物破损":.42,"去薄袜":.24}
};
function fixture(){
  const automatic=name=>({name,value:"跟随示例",options:{values:[AUTO_SETTINGS,"跟随示例"]}});
  const brush={type:"AtelierBrush",widgets:[{name:"方案",value:"自己画选区"},{name:"笔迹",value:""}]};
  const node={type:"AtelierSettings",graph:{},getInputNode:()=>brush,inputs:[{name:"任务",link:22}],
    widgets:[automatic("肤色模式"),automatic("先淡化旧部件"),{name:"修改幅度",value:0},{name:"固定种子",value:0}]};
  return {node,brush};
}
test("legacy automatic choices are converted without changing editable zeroes",()=>{
  const {node}=fixture();
  assert.deepEqual(effectiveValues(node,presets),["补画皮肤","否","0.53","381219"]);
  normalizeSettings(node);
  assert.deepEqual(node.widgets.map(v=>v.value),[AUTO_SETTINGS,AUTO_SETTINGS,0,0]);
  assert.deepEqual(node.widgets[0].options.values,[AUTO_SETTINGS]);
});
test("readout follows linked B02 examples, edits of inherited masks, and explicit settings",()=>{
  const {node,brush}=fixture();
  brush.widgets[0].value="衣料示例";
  assert.deepEqual(effectiveValues(node,presets),["衣物破损","否","0.42","6941"]);
  brush.widgets[0].value="自己画选区";
  brush.widgets[1].value=JSON.stringify({base:"tie"});
  assert.deepEqual(effectiveValues(node,presets),["补画皮肤","是","0.53","12511"]);
  brush.widgets[1].value=JSON.stringify({base:""});
  node.widgets[0].value="去薄袜";
  assert.deepEqual(effectiveValues(node,presets),["去薄袜","否","0.24","381219"]);
  node.widgets[1].value="是";node.widgets[2].value=.4;node.widgets[3].value=1;
  assert.deepEqual(effectiveValues(node,presets),["去薄袜","是","0.40","1"]);
});
