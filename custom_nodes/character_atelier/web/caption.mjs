// Only explicit settings are saved with the prompt node, never the reference image.
const defaults={edge:768,visual:640,words:60,tokens:180,temperature:.1,top_p:.95,repeat:1.08,seed:178,threshold:.17,tag_count:60};
const profiles={
  fast:{edge:512,visual:384,words:35,tokens:112},
  balanced:{edge:768,visual:640,words:60,tokens:180},
  fine:{edge:1280,visual:1536,words:170,tokens:480}
};

// A small crop needs independent phrases that can go into either prompt.
// Leave the user's full-image model, instructions and last caption untouched.
export const detailOptions={
  ...defaults,...profiles.fast,engine:"qwen",focus:"custom",style:"tags",words:24,
  instruction:"Identify only the central visible object or material in this crop. Give 2 to 5 independent, short English phrases. Include its color with its name, distinctive texture or shape. Omit surrounding objects, people, body parts, backgrounds, style, positions, negations and explanations."
};

const terms=text=>text.split(/[,，\n]+/).map(s=>s.trim()).filter(Boolean);
const key=text=>text.toLowerCase().replace(/[_\s]+/g," ");

export function appendTerms(previous,text){
  const seen=new Set(terms(previous).map(key)),added=[];
  for(const term of terms(text)){
    if(seen.has(key(term)))continue;
    seen.add(key(term));added.push(term);
  }
  if(!added.length)return previous;
  const join=previous.trim()&&!/[,，\n]\s*$/.test(previous)?", ":"";
  return previous+join+added.join(", ");
}

export function termPicker({box,answer,button},text){
  box.replaceChildren();
  const choices=new Map();
  // Neighbouring colors and materials often appear after the main subject.
  // They should never all be excluded by a single click on the negative action.
  const candidates=terms(text);
  if(!candidates.length)throw Error("未识别到可用词组，请调整选区重试。");
  answer.value=candidates[0];
  function sync(){
    const selected=new Set(terms(answer.value).map(key));
    for(const [k,chip] of choices)chip.setAttribute("aria-pressed",String(selected.has(k)));
  }
  for(const term of candidates){
    const k=key(term);
    if(choices.has(k))continue;
    const chip=button(box,term,()=>{
      answer.value=chip.getAttribute("aria-pressed")==="true"?
        terms(answer.value).filter(t=>key(t)!==k).join(", "):appendTerms(answer.value,term);
      sync();
    });
    choices.set(k,chip);
  }
  answer.oninput=sync;
  sync();
}

export function captionControls({node,ui,element,button,menu,anima}){
  const {bar,d,msg,cv}=ui;
  const initial={engine:"qwen",focus:node.type==="AtelierRegionGuide"?"detail":"all",style:anima?"sentence":"tags",...defaults,instruction:""};
  const engine=menu("反推模型",{qwen:"Qwen 3.5 · 9B",torii:"ToriiGate 0.5",pixai:"PixAI Tagger 1.0",hybrid:"PixAI + ToriiGate"});
  const focus=menu("反推内容",{all:"整体描述",outfit:"服饰与配件",style:"画风与光影",
    detail:"局部细节",pose:"姿势与互动",adult:"成人向细节",custom:"自定义要求"});
  const style=menu("提示词格式",{tags:"英文标签",booru:"Danbooru 标签",sentence:"英文描述"});
  const preset=menu("反推精度",{fast:"快速",balanced:"均衡",fine:"精细",manual:"自定参数"});
  const format=menu("ToriiGate 描述长度",{short:"简洁描述",long:"详细描述"});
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
    ["repeat","重复惩罚",.8,1.5,.01],["seed","随机种子",0,2147483647,1],
    ["threshold","通用标签阈值",.01,.99,.01],["tag_count","最多标签数",1,150,1]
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
  const note=element(box,"small");
  function showEngine(){
    const qwen=engine.value==="qwen",pixai=engine.value==="pixai",combo=engine.value==="hybrid";
    const show=(el,yes)=>el.style.display=yes?"":"none";
    for(const el of [focus,style,preset,instruction.parentNode])show(el,qwen);
    show(format,!qwen&&!pixai);
    for(const [k,f] of Object.entries(fields)){
      const showField=k==="threshold"||k==="tag_count"?pixai||combo:k==="words"?qwen:k==="edge"||!pixai;
      show(f.parentNode,showField);f.disabled=!showField;
    }
    note.textContent=qwen?"精度预设调整前四项。视觉上限越高，耗时和显存占用可能越高。词数是提示目标，输出 Token 是硬限制。":
      pixai?"输出通用与画风标签，按置信度排序。降低通用阈值可增加候选。输入在本机按比例处理至 1008 像素。":
      (combo?"先由 PixAI 识别标签，再由 ToriiGate 参考标签生成英文描述。":"ToriiGate 使用专用描述格式，输出英文自然语言。");
  }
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
    engine.value=opts.engine;format.value=opts.format||"short";
    if(!engine.value)engine.value="qwen";
    if(!format.value)format.value="short";
    focus.value=opts.focus;style.value=opts.style;
    if(!focus.value)focus.value=initial.focus;
    if(!style.value)style.value=initial.style;
    instruction.value=opts.instruction||"";detect();showEngine();
  }
  engine.onchange=()=>{
    if(engine.value!=="qwen"&&fields.edge.valueAsNumber===768)fields.edge.value=1008;
    detect();showEngine();expand(true);
  };
  format.onchange=()=>{
    fields.tokens.value=format.value==="long"?600:220;detect();
  };
  preset.onchange=()=>{
    if(preset.value==="manual"){expand(true);fields.edge.focus();return}
    for(const [key,v] of Object.entries(profiles[preset.value]))fields[key].value=v;
  };
  focus.onchange=()=>{if(focus.value==="custom"){expand(true);instruction.focus()}};
  function save(){
    const opts={engine:engine.value,format:format.value,focus:focus.value,style:style.value,instruction:instruction.value.trim()};
    if(opts.engine==="qwen"&&opts.focus==="custom"&&!opts.instruction){
      expand(true);instruction.focus();throw Error("请填写自定义反推要求。");
    }
    for(const [k,f] of Object.entries(fields)){
      if(!f.checkValidity()){
        expand(true);f.focus();throw Error(f.parentNode.textContent+" 需要填写 "+f.min+" 到 "+f.max+" 之间的值。");
      }
      opts[k]=Number.isFinite(f.valueAsNumber)?f.valueAsNumber:defaults[k];
    }
    if(JSON.stringify(node.properties.atelierCaption)!==JSON.stringify(opts)){
      node.graph?.beforeChange?.();
      node.setProperty("atelierCaption",opts);
      node.graph?.afterChange?.();node.graph?.change();
    }
    return opts;
  }
  assign({...initial,...node.properties.atelierCaption});expand(focus.value==="custom"||engine.value!=="qwen");
  return {save,lock(v){box.disabled=v},name:()=>engine.selectedOptions[0].textContent};
}

export function encodeOptions(options){
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(options))));
}
