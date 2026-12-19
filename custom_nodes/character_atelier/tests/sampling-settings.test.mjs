import {test} from "node:test";
import assert from "node:assert/strict";
import {AUTO_SETTINGS,effectiveValues,normalizeSettings} from "../web/sampling_settings.mjs";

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
