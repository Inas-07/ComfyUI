// Only explicit settings are saved with the prompt node, never the reference image.
const defaults={edge:768,visual:640,words:60,tokens:180,temperature:.1,top_p:.95,repeat:1.08,seed:178};
const profiles={
  fast:{edge:512,visual:384,words:35,tokens:112},
  balanced:{edge:768,visual:640,words:60,tokens:180},
  fine:{edge:1280,visual:1536,words:170,tokens:480}
};

export function captionControls({node,ui,element,button,menu,anima}){
  const {bar,d,msg,cv}=ui;
  const initial={focus:"all",style:anima?"sentence":"tags",...defaults,instruction:""};
  const focus=menu("反推内容",{all:"整体描述",outfit:"服饰与配件",style:"画风与光影",
    detail:"局部细节",pose:"姿势与互动",adult:"成人向细节",custom:"自定义要求"});
  const style=menu("提示词格式",{tags:"英文标签",booru:"Danbooru 标签",sentence:"英文描述"});
  const preset=menu("反推精度",{fast:"快速",balanced:"均衡",fine:"精细",manual:"自定参数"});
  const toggle=button(bar,"反推参数",()=>expand(box.hidden));
  const box=element(d,"fieldset");bar.after(box);box.className="ca-caption-options";
  element(d,"style",`
.ca-native .ca-caption-options{border:1px solid #42515d;background:#202934;padding:10px 14px;border-radius:10px;margin:8px 0;min-width:0}
.ca-caption-options .ca-numbers{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:6px 12px}
.ca-caption-options label{display:block;font-size:13px;color:#b9cddd}
.ca-caption-options input[type=number],.ca-caption-options input[type=text]{display:block;max-width:none;width:100%;padding:5px 7px;color:#f0f5fc;border:1px solid #485762;border-radius:5px;background:#101820;font:inherit;box-sizing:border-box}
.ca-caption-options .ca-extra{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin-top:8px}
.ca-caption-options .ca-extra label{flex:1;min-width:180px}
.ca-caption-options small{display:block;font-size:12px;margin-top:7px;color:#92bfce}`);
  const grid=element(box,"div");grid.className="ca-numbers";
  const fields={};
  for(const [key,label,min,max,step] of [
    ["edge","长边上限 (px)",384,1536,1],["visual","视觉 Token 上限",256,2048,1],
    ["words","目标词数上限",10,300,1],["tokens","输出 Token 上限",32,896,1],
    ["temperature","温度",0,1.5,.01],["top_p","Top P",.05,1,.01],
    ["repeat","重复惩罚",.8,1.5,.01],["seed","随机种子",0,2147483647,1]
  ]){
    const input=element(element(grid,"label",label),"input");
    Object.assign(input,{type:"number",min,max,step,required:true});
    input.name=key;fields[key]=input;
    input.oninput=detect;
  }
  const extra=element(box,"div");extra.className="ca-extra";
  const instruction=element(element(extra,"label","补充要求 · 中英文均可"),"input");
  Object.assign(instruction,{type:"text",maxLength:400,placeholder:"例如，区分两个人的动作，重点描述衣物层次和遮挡关系"});
  button(extra,"恢复默认",()=>{assign(initial);msg.textContent="已恢复默认值。保存参数或开始反推后写入节点。"});
  button(extra,"保存参数",()=>{save();msg.textContent="已写入 04 节点。保存工作流后，新打开时也会沿用。"},"primary");
  element(box,"small","精度预设调整前四项。视觉上限越高，耗时和显存占用可能越高。词数是提示目标，输出 Token 是硬限制。");
  const normalHeight=cv.style.height;
  function expand(open){
    box.hidden=!open;toggle.setAttribute("aria-expanded",String(open));
    toggle.classList.toggle("active",open);
    cv.style.height=open?"clamp(235px, 100vh - 580px, 590px)":normalHeight;
  }
  function detect(){
    preset.value=Object.keys(profiles).find(k=>Object.entries(profiles[k]).every(
      ([key,v])=>fields[key].valueAsNumber===v))||"manual";
  }
  function assign(opts){
    for(const [key,f] of Object.entries(fields))f.value=opts[key]??initial[key];
    focus.value=opts.focus;style.value=opts.style;
    if(!focus.value)focus.value=initial.focus;
    if(!style.value)style.value=initial.style;
    instruction.value=opts.instruction||"";detect();
  }
  preset.onchange=()=>{
    if(preset.value==="manual"){expand(true);fields.edge.focus();return}
    for(const [key,v] of Object.entries(profiles[preset.value]))fields[key].value=v;
  };
  focus.onchange=()=>{if(focus.value==="custom"){expand(true);instruction.focus()}};
  function save(){
    const opts={focus:focus.value,style:style.value,instruction:instruction.value.trim()};
    if(opts.focus==="custom"&&!opts.instruction){
      expand(true);instruction.focus();throw Error("请填写自定义反推要求。");
    }
    for(const [k,f] of Object.entries(fields)){
      if(!f.checkValidity()){
        expand(true);f.focus();throw Error(f.parentNode.textContent+" 需要填写 "+f.min+" 到 "+f.max+" 之间的值。");
      }
      opts[k]=f.valueAsNumber;
    }
    if(JSON.stringify(node.properties.atelierCaption)!==JSON.stringify(opts)){
      node.graph?.beforeChange?.();
      node.setProperty("atelierCaption",opts);
      node.graph?.afterChange?.();node.graph?.change();
    }
    return opts;
  }
  assign({...initial,...node.properties.atelierCaption});expand(focus.value==="custom");
  return {save,lock(v){box.disabled=v}};
}

export function encodeOptions(options){
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(options))));
}
