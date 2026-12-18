import {drawCord} from "./cord.mjs";
import {necktie} from "./tie.mjs";
import {readPalette} from "./skin.mjs";
import {smartPicker,paintSelection,preview,png} from "./selection.mjs";

const widget=(n,k)=>n?.widgets?.find(w=>w.name===k);
const value=(n,k)=>widget(n,k)?.value;
function set(n,k,v) {
  const w=widget(n,k);
  if(!w)return;
  w.value=v;
  w.callback?.(v);
  n.graph?.change();
  n.setDirtyCanvas(true,true);
}
const find=(node,name)=>node.graph?._nodes.find(n=>n.type==="Atelier"+name);
function selectedModel(node){
  const field=(n,key)=>{
    const slot=n?.inputs?.findIndex(i=>i.name===key);
    return slot>=0?n.getInputNode(slot):null;
  };
  const settings=field(node,"模型名")||find(node,"Settings");
  const loader=field(settings,"模型");
  return value(loader,"模型")||value(settings,"模型")||"WAI Illustrious v17";
}
const source=n=>n.getInputNode(n.inputs.findIndex(i=>i.name==="原图"));
const fileURL=(api,file,type="input",subfolder="")=>api.apiURL("/view?"+new URLSearchParams({filename:file,type,subfolder}));
const presets={"胸针 · 蓝宝石":"badge","左袖 · 布料破损":"arm","右腿 · 去薄袜":"leg","红绳 · 绕双臂":"wrap","领带 · 缎面":"tie","领带 · 柔光":"soft"};
const asCanvas=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
const ctx=c=>c.getContext("2d",{willReadFrequently:true});
const image=async url=>{const i=new Image();i.src=url;await i.decode();return i};
const element=(p,tag,text)=>{const v=document.createElement(tag);if(text)v.textContent=text;p.append(v);return v};
function button(p,label,fn,cls=""){
  const b=element(p,"button",label);b.className=cls;
  b.onclick=async()=>{try{await fn(b)}catch(e){alert(e.message)}};
  return b
}
function panel(title){
  const d=element(document.body,"dialog");d.className="ca-native";
  element(d,"style",`.ca-native{color:#e9ebf5;background:#191c25;padding:16px;border:1px solid #434959;border-radius:15px;width:min(94vw,1580px);max-width:96vw;font:14px/1.6 'Microsoft YaHei',sans-serif;box-sizing:border-box;margin:auto}
.ca-native::backdrop{background:#080912ac}.ca-native header,.ca-native footer,.ca-native nav{display:flex;flex-wrap:wrap;align-items:center;gap:7px}.ca-native strong{margin-right:auto;font-size:17px}
.ca-native nav{margin:10px 0}.ca-native button,.ca-native select{font:inherit;color:#eeefff;border:1px solid #444957;padding:6px 11px;background:#2a2d38;border-radius:7px;cursor:pointer}.ca-native button:hover,.ca-native .active{background:#564691;border-color:#9d8be4}.ca-native .primary{background:#226453;border-color:#53a88b}.ca-native canvas{width:100%;height:62vh;border-radius:8px;display:block;background:repeating-conic-gradient(#363b49 0 25%,#2d313e 0 50%) 0/24px 24px;touch-action:none}.ca-native footer{margin-top:10px;color:#c3c7dc}.ca-native textarea{padding:10px;width:100%;min-height:100px;color:#eee;background:#222632;border:1px solid #454d64;font:inherit;box-sizing:border-box}.ca-native input{max-width:110px}.ca-native span{margin-right:auto}`);
  const head=element(d,"header");element(head,"strong",title);
  button(head,"关闭",()=>d.close());
  const bar=element(d,"nav"),cv=element(d,"canvas"),foot=element(d,"footer"),msg=element(foot,"span");
  d.onclose=()=>d.remove();d.showModal();
  d.addEventListener("keydown",e=>e.stopPropagation());
  return {d,head,bar,cv,foot,msg}
}
function viewport(ui,width,height,draw,focus) {
  const {cv,bar}=ui,g=cv.getContext("2d");
  let x=0,y=0,k=1,drag,space=false;
  const refresh=()=>{g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,cv.width,cv.height);
    g.save();g.translate(x,y);g.scale(k,k);draw(g,k,x);g.restore()};
  const fit=(box=[0,0,width,height])=>{const [a,b,w,h]=box;k=.96*Math.min(cv.width/w,cv.height/h);x=cv.width/2-(a+w/2)*k;y=cv.height/2-(b+h/2)*k;refresh()};
  const zoom=(m,a=cv.width/2,b=cv.height/2)=>{const t=Math.min(30,Math.max(.02,k*m))/k;
    x=a-(a-x)*t;y=b-(b-y)*t;k*=t;refresh()};
  button(bar,"全图",()=>fit());button(bar,"局部",()=>fit(focus()));button(bar,"−",()=>zoom(.8));button(bar,"＋",()=>zoom(1.25));
  button(bar,"1:1",()=>zoom(1/k));
  const pos=e=>[(e.offsetX-x)/k,(e.offsetY-y)/k];
  const resize=new ResizeObserver(()=>{cv.width=cv.clientWidth;cv.height=cv.clientHeight;fit(ui.initialView?.()??focus())});
  resize.observe(cv);ui.d.addEventListener("close",()=>resize.disconnect());
  cv.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?1.18:.85,e.offsetX,e.offsetY)};
  ui.d.addEventListener("keydown",e=>{if(e.code==="Space"&&!["INPUT","TEXTAREA"].includes(e.target.tagName)){e.preventDefault();space=true}});
  ui.d.onkeyup=e=>{if(e.code==="Space")space=false};
  cv.onpointerdown=e=>{
    cv.setPointerCapture(e.pointerId);
    drag={x:e.offsetX,y:e.offsetY,pan:e.button===1||space||ui.pan};
    if(!drag.pan)ui.start?.(pos(e),e);refresh()
  };
  cv.onpointermove=e=>{
    if(!drag)return;
    if(drag.pan){x+=e.offsetX-drag.x;y+=e.offsetY-drag.y;drag.x=e.offsetX;drag.y=e.offsetY}
    else ui.move?.(pos(e),e);
    refresh()
  };
  cv.onlostpointercapture=()=>{if(drag&&!drag.pan)ui.end?.();drag=null;refresh()};
  return refresh
}
function bounds(layer){
  const {width:w,height:h}=layer,d=ctx(layer).getImageData(0,0,w,h).data;
  let l=w,r=-1,t=h,b=-1;
  for(let i=0;i<w*h;i++)if(d[i*4+3]>100){const x=i%w,y=Math.floor(i/w);l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}
  if(r<0)return;
  const border=Math.max(35,Math.max(b-t,r-l)*.15);
  return [l-border,t-border,r-l+2*border,b-t+2*border]
}
function pack(layers,w,h) {
  const c=asCanvas(w,h),g=ctx(c),m=g.createImageData(w,h);
  layers.forEach((v,n)=>{
    const d=ctx(v).getImageData(0,0,w,h).data;
    for(let i=0;i<w*h;i++)m.data[4*i+n]=d[4*i+3]
  });
  for(let i=3;i<m.data.length;i+=4)m.data[i]=255;
  g.putImageData(m,0,0);return c.toDataURL().split(",")[1]
}
async function paint(node,api,auto=false){
  const id=value(source(node),"image");
  if(!id)throw Error("请连接到加载图像节点并选好原图。");
  const img=await image(fileURL(api,id)),w=img.width,h=img.height;
  if(w*h>25000000)throw Error("请使用 2500 万像素以内的立绘。");
  let base=presets[value(node,"方案")],mode="修改",overlay=true,stroke,stack=[];
  const data=value(node,"笔迹"),blank=()=>asCanvas(w,h);
  const layers=[blank(),blank(),blank(),blank()], [area,skin,ref,ink]=layers;
  const palette=["#ff374f","#ffa822","#06aa86"];
  const saved=layers.map(blank);
  let src,sk;
  if(base&&id==="Atelier_character.png"){
    const file=base==="soft"?"tie":base;
    src=new URL("./presets/"+file+".png",import.meta.url).href;
    sk=new URL("./presets/"+file+"-ink.png",import.meta.url).href
  }else if(!base&&data&&value(node,"方案")==="自己画选区"&&JSON.parse(data).id===id){
    const prev=JSON.parse(data);base=prev.base;
    src="data:image/png;base64,"+prev.m;
    if(prev.ink)sk="data:image/png;base64,"+prev.ink
  }else base="";
  if(src){
    const c=ctx(blank());c.drawImage(await image(src),0,0);const m=c.getImageData(0,0,w,h).data;
    for(let n=0;n<3;n++){
      const g=ctx(saved[n]);g.fillStyle=palette[n];g.fillRect(0,0,w,h);const l=g.getImageData(0,0,w,h);
      for(let i=0;i<w*h;i++)l.data[4*i+3]=m[4*i+n];
      g.putImageData(l,0,0)
    }
    if(sk)ctx(saved[3]).drawImage(await image(sk),0,0)
  }
  function pen(s){
    const {kind,pts,size,color}=s;
    if(kind==="智能"){paintSelection(s,layers,palette);return}
    if(kind==="重取"){ctx(ref).clearRect(0,0,w,h);return}
    if(kind==="清空"){layers.forEach(c=>ctx(c).clearRect(0,0,w,h));return}
    if(kind==="领带"){necktie(s,area,ink);return}
    if(kind==="绳索"){drawCord(area,ink,pts,size,color);return}
    for(const n of ({"橡皮":[0,1,2,3],"修改":[0],"新皮肤":[0,1],"取肤色":[2],"草图":[0,3]})[kind]){
      const g=ctx(layers[n]);g.save();if(kind==="橡皮")g.globalCompositeOperation="destination-out";
      g.lineJoin=g.lineCap="round";g.lineWidth=size;g.strokeStyle=palette[n]||color;
      g.beginPath();g.moveTo(...pts[0]);for(const p of pts)g.lineTo(...p);g.stroke();g.restore()
    }
  }
  const replay=()=>{layers.forEach((v,i)=>{ctx(v).clearRect(0,0,w,h);ctx(v).drawImage(saved[i],0,0)});stack.forEach(pen)};
  replay();
  const ui=panel("画选区 · 红色修改　橙色新皮肤　绿色取色并锁定"),{bar,foot,msg,d}=ui;
  let smart;
  ui.initialView=()=>smart?.active?[0,0,w,h]:null;
  const refresh=viewport(ui,w,h,(g,k)=>{
    g.drawImage(img,0,0);if(!overlay)return;
    for(const layer of layers){
      if(smart?.replace&&layer!==ref)continue;
      g.globalAlpha=layer===ink?1:.57;g.drawImage(layer,0,0)
    }
    smart?.draw(g,k);
  },()=>{
    const focus=smart?.focus;
    if(!focus)return bounds(area);
    if(Array.isArray(focus))return focus;
    const box=bounds(focus.mask);
    if(box){box[0]+=focus.x;box[1]+=focus.y}
    return box;
  });
  const tools={};
  for(const name of ["智能选区","修改","新皮肤","取肤色","草图","领带","绳索","橡皮","移动"]){
    tools[name]=button(bar,name,()=>{
      if(smart.active&&name==="智能选区")return;
      if(smart.active&&smart.marked)smart.take();
      mode=name;ui.pan=name==="移动";overlay=true;
      smart.activate(mode==="智能选区");
      for(const [key,b] of Object.entries(tools))b.classList.toggle("active",key===mode);
      if(mode==="领带")size.value=Math.round(Math.min(w,h)/36);
      if(mode==="绳索"){size.value=8;color.value="#bb1931"}
      if(mode==="取肤色")size.value=12;
      for(const el of [color,size,px])el.style.display=smart.active?"none":"";
      size.oninput();refresh()
    })
  }
  const color=element(bar,"input");color.type="color";color.value="#252333";color.title="草图和绳索颜色";
  const size=element(bar,"input");Object.assign(size,{type:"range",min:1,max:180,value:16});
  const px=element(bar,"label");size.oninput=()=>px.textContent=size.value+" px";size.oninput();
  const status=()=>{
    const r=ctx(ref).getImageData(0,0,w,h).data;
    const m=new Uint8Array(w*h);for(let i=0;i<m.length;i++)m[i]=r[4*i+3];
    msg.textContent="滚轮缩放 · 空格拖动 · 领带从结向下拖 · 橡皮擦除所有层";
    if(m.some(v=>v>127)){
      const c=ctx(blank());c.drawImage(img,0,0);
      try{const tones=readPalette(c.getImageData(0,0,w,h).data,m);
        msg.textContent="取色  "+tones.map(v=>"#"+v.map(n=>n.toString(16).padStart(2,"0")).join("")).join("   ")}
      catch(e){msg.textContent=e.message}
    }
  };
  const update=()=>{replay();status();refresh()};
  smart=smartPicker({ui,img,api,refresh,button,element,hasDrawing:!!src&&value(node,"方案")==="自己画选区",
    commit:s=>{stack.push(s);update()}});
  const undo=()=>{if(smart.active&&smart.marked){smart.undo();return}stack.pop();update()};
  button(foot,"原图 / 选区",()=>{overlay=!overlay;refresh()});button(foot,"撤销",undo);
  for(const kind of ["重取","清空"])button(foot,kind,()=>{if(kind==="清空")smart.clear();stack.push({kind});update()});
  d.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="z"){e.preventDefault();undo()}});
  ui.start=(p,e)=>{overlay=true;if(smart.active){smart.start(p,e);return}
    stroke={kind:mode,pts:[p,[p[0]+.01,p[1]]],size:+size.value,color:color.value};
    stack.push(stroke);pen(stroke)};
  ui.move=p=>{if(smart.active){smart.move(p);return}if(!stroke)return;stroke.pts.push(p);
    if(mode==="领带")replay();
    else pen({...stroke,kind:mode==="绳索"?"草图":mode,pts:stroke.pts.slice(-2)})};
  ui.end=()=>{if(smart.active){smart.end();return}
    if(stroke?.kind==="领带"&&stroke.pts.at(-1)[1]-stroke.pts[0][1]<stroke.size)stack.pop();
    stroke=null;update()};
  button(foot,"应用到节点",()=>{
    if(smart.active&&smart.marked)smart.take();
    if(!bounds(area))throw Error("请先画出修改区域。");
    if(!stack.length&&src){d.close();return}
    const reset=stack.findLastIndex(s=>s.kind==="清空"||s.op==="replace");
    if(reset>=0)base="";
    const active=stack.slice(reset+1);
    if(!base)base=active.some(s=>s.kind==="领带")?"tie":active.some(s=>s.kind==="绳索")?"wrap":"";
    const record={id,base,box:bounds(area),m:pack([area,skin,ref],w,h),ink:bounds(ink)?ink.toDataURL().split(",")[1]:""};
    set(node,"笔迹",JSON.stringify(record));set(node,"方案","自己画选区");
    if(active.some(s=>s.kind==="取肤色"))set(find(node,"Palette"),"来源","本图绿色取色");
    d.close()
  },"primary");
  tools[auto?"智能选区":"修改"].click();status()
}

const files={arm:"Skin_LeftSleeve.png",leg:"Skin_RightLeg.png",wrap:"Cord_Wrap.png",badge:"Sapphire.png",tie:"Tie_Satin_Clean.png",soft:"Tie_Soft_Clean.png"};
const keyOf=n=>presets[value(n,"方案")]||"custom";
async function visual(node,api){
  const brush=find(node,"Brush"),id=value(source(brush),"image");
  const job=keyOf(brush),stored=node.caOutput;
  const labels=[["原图",fileURL(api,id)]];
  if(stored)labels.push(["上次运行的成品",fileURL(api,stored.filename,stored.type,stored.subfolder)]);
  if(files[job]&&id==="Atelier_character.png"){
    labels.push(["示例成品",fileURL(api,files[job],"output","Character_Atelier")]);
    const dir="Character_Atelier/model_comparison";
    for(const [k,v] of Object.entries({anima:"Anima",wai:"WAI",noob:"NoobAI",pony:"Pony",sdxl:"Fabricated"})){
      const name=(job==="soft"?"tie":job)+"_"+k+".png";
      labels.push([v+" · 贴合",fileURL(api,name,"output",dir)]);
      if(k!=="anima")labels.push([v+" · 加强",fileURL(api,name,"output",dir+"/detail")])
    }
  }
  if(labels.length<2)throw Error("请先运行一次生成成品。");
  const ui=panel("原图与成品 · 运行前可查看随附示例的历史对照"),{bar,msg,foot,d,cv}=ui;
  function menu(index){
    const m=element(bar,"select");labels.forEach(([label],i)=>m.add(new Option(label,i)));
    m.value=index;m.onchange=load;return m
  }
  const left=menu(0),right=menu(1);let pair=false,split=.5,images=[],refresh,rev=0;
  const boxes={arm:[1226,665,218,275],leg:[906,815,415,1220],wrap:[920,510,555,350],tie:[1136,315,240,366],badge:[1329,395,164,184]};
  function focus(){
    if(job==="custom"&&value(brush,"方案")==="自己画选区"){
      const raw=value(brush,"笔迹");if(raw)return JSON.parse(raw).box
    }
    return boxes[job==="soft"?"tie":job]
  }
  async function load(){
    const token=++rev;
    try{
      const list=await Promise.all([left,right].map(m=>image(labels[m.value][1])));
      if(token!==rev)return;
      if(list[0].width!==list[1].width||list[0].height!==list[1].height)throw Error();
      images=list;
      msg.textContent="拖动分界线 · 空格平移 · 滚轮缩放";
      if(!refresh)refresh=viewport(ui,list[0].width,list[0].height,(g,k,x)=>{
        const line=(cv.width*(pair?.5:split)-x)/k;
        images.forEach((im,i)=>{g.save();g.beginPath();
          g.rect(i?line:-x/k,-100000,i?cv.width/k:line+x/k,200000);g.clip();
          g.drawImage(im,pair?(i?1:-1)*cv.width/(4*k):0,0);g.restore()});
        g.fillStyle="#e4d9ff";g.fillRect(line,-100000,2/k,200000)
      },focus);
      refresh()
    }catch{msg.textContent="图片缺失或尺寸不匹配，请重新选图或运行工作流。"}
  }
  ui.start=ui.move=(_,e)=>{split=Math.max(0,Math.min(1,e.offsetX/cv.width))};
  button(bar,"并排 / 滑动",()=>{pair=!pair;refresh()});
  button(foot,"保存右图",()=>{const a=document.createElement("a");a.href=labels[right.value][1];a.download="Atelier.png";a.click()});
  button(foot,"用右图继续改",async()=>{
    if(!images.length||!msg.textContent.startsWith("拖动"))return;
    if(!confirm("把右图设为新原图并清空笔迹和提示词？已保存的成品不受影响。"))return;
    const r=await fetch(labels[right.value][1]);if(!r.ok)throw Error("未找到右图。");
    const data=new FormData();data.append("image",await r.blob(),"Atelier_"+crypto.randomUUID()+".png");
    data.append("type","input");const u=await api.fetchApi("/upload/image",{method:"POST",body:data});
    if(!u.ok)throw Error("未能把成品复制到输入目录。");
    const name=(await u.json()).name,src=source(brush);
    const opts=widget(src,"image").options.values;
    if(Array.isArray(opts)&&!opts.includes(name))opts.push(name);
    set(src,"image",name);set(brush,"笔迹","");set(brush,"方案","自己画选区");
    const p=find(node,"Prompt"),t=find(node,"Palette"),s=find(node,"Settings");
    set(p,"目标描述","");set(p,"额外排除","");set(p,"内容","跟随示例");set(p,"使用方式","自动识别中英文");
    set(s,"肤色模式","跟随示例");set(s,"修改幅度",0);set(s,"先淡化旧部件","跟随示例");
    if(t?.caTone){set(t,"保存值",t.caTone);set(t,"来源","使用保存值")}
    node.caOutput=null;d.close();await paint(brush,api)
  },"primary");
  await load()
}
async function reversePrompt(node,api){
  const {d,bar,cv,foot,msg}=panel("图片反推 · 本机 Qwen 3.5");
  d.style.width="min(94vw,1040px)";
  cv.style.height="min(42vh,440px)";cv.style.cursor="crosshair";
  const ref=element(bar,"input");ref.type="file";ref.accept="image/*";ref.style.display="none";
  const active=find(node,"Brush");
  const id=active&&value(source(active),"image");
  const original=button(bar,"当前立绘",()=>load(fileURL(api,id),"当前立绘"));
  button(bar,"选择参考图",()=>ref.click());
  button(bar,"取消框选",()=>{rect=null;draw()});
  function menu(label,opts){
    const v=element(bar,"select");v.setAttribute("aria-label",label);
    for(const [key,name] of Object.entries(opts))v.add(new Option(name,key));
    return v;
  }
  const focus=menu("反推内容",{all:"整体描述",outfit:"服饰与配件",style:"画风与光影"});
  const style=menu("提示词格式",{tags:"英文标签",sentence:"英文短句"});
  if(selectedModel(node)==="Anima Base 1.0")style.value="sentence";
  const run=button(bar,"开始反推",describe,"primary");
  const answer=element(d,"textarea");answer.style.marginTop="10px";
  answer.placeholder="反推结果可编辑，确认后才会写入 04。";
  answer.setAttribute("aria-label","反推结果");
  d.append(foot);
  const g=cv.getContext("2d");
  let img,rect,anchor,filename,busy=false,seq=0,x=0,y=0,k=1;
  function draw(){
    cv.width=cv.clientWidth;cv.height=cv.clientHeight;
    if(!img)return;
    k=.97*Math.min(cv.width/img.width,cv.height/img.height);
    x=(cv.width-img.width*k)/2;y=(cv.height-img.height*k)/2;
    g.drawImage(img,x,y,img.width*k,img.height*k);
    if(rect){
      const [a,b,w,h]=rect,px=x+a*k,py=y+b*k;
      g.fillStyle="#090e1b99";g.beginPath();g.rect(0,0,cv.width,cv.height);
      g.rect(px,py,w*k,h*k);g.fill("evenodd");
      g.strokeStyle="#64f9eb";g.lineWidth=2;g.strokeRect(px,py,w*k,h*k);
    }
    if(!busy)msg.textContent=filename+"  ·  "+(rect?"只反推框内区域":"拖框反推局部，或直接反推整图");
  }
  const resize=new ResizeObserver(draw);resize.observe(cv);
  d.addEventListener("close",()=>resize.disconnect());
  const pos=e=>[Math.max(0,Math.min(img.width,Math.round((e.offsetX-x)/k))),
                Math.max(0,Math.min(img.height,Math.round((e.offsetY-y)/k)))];
  cv.onpointerdown=e=>{
    if(!img||busy)return;
    cv.setPointerCapture(e.pointerId);anchor=pos(e);rect=null;draw();
  };
  cv.onpointermove=e=>{
    if(!anchor)return;
    const [a,b]=anchor,[r,t]=pos(e);
    rect=[Math.min(a,r),Math.min(b,t),Math.abs(a-r),Math.abs(b-t)];draw();
  };
  cv.onlostpointercapture=()=>{
    anchor=null;if(rect&&Math.min(...rect.slice(2))<6)rect=null;draw();
  };
  function lock(v){
    busy=v;
    for(const el of bar.querySelectorAll("button,select"))el.disabled=v;
    original.disabled=v||!id;run.disabled=v||!img;answer.disabled=v;
  }
  async function load(url,name){
    const token=++seq;
    try{
      const next=await image(url);
      if(next.width*next.height>25000000)throw Error("请使用 2500 万像素以内的参考图。");
      if(token!==seq||!d.open)return;
      img=next;filename=name;rect=null;answer.value="";draw();
    }catch(e){msg.textContent="读取图片失败，请另选参考图。"}
    finally{if(token===seq)lock(false)}
  }
  ref.onchange=async()=>{
    const file=ref.files[0];if(!file)return;
    const url=URL.createObjectURL(file);
    try{await load(url,file.name)}finally{URL.revokeObjectURL(url);ref.value=""}
  };
  async function describe(){
    if(!img||busy)return;
    lock(true);msg.textContent="本机 Qwen 正在识图… 首次加载可能需要几十秒。";
    try{
      const query=new URLSearchParams({focus:focus.value,style:style.value});
      const body=await png(preview(img,rect||[0,0,img.width,img.height],768));
      const r=await api.fetchApi("/character_atelier/describe?"+query,{
        method:"POST",body,headers:{"Content-Type":"image/png"}});
      if(!r.ok)throw Error(r.status===404?"请重启 ComfyUI 后端加载反推功能。":(await r.text()).slice(0,160));
      answer.value=(await r.json()).text;
      msg.textContent="请核对颜色和细节。可编辑英文后填入上框，排除项保持原样。";
    }catch(e){msg.textContent=e.message}
    finally{lock(false)}
  }
  function apply(append){
    const text=answer.value.trim();
    if(busy||!text)throw Error("请等待反推完成或填写提示词。");
    const prev=append?value(node,"目标描述")?.trim():"";
    set(node,"目标描述",prev?prev+", "+text:text);d.close();
  }
  button(foot,"追加到目标",()=>apply(true));
  button(foot,"替换目标描述",()=>apply(false),"primary");
  lock(false);msg.textContent="请选择一张本地参考图。";
  if(id)await load(fileURL(api,id),"当前立绘");
}

async function promptOnly(node,api){
  const ui=panel("试写提示词 · 只运行本机文字模型"),{d,cv,msg,foot}=ui;cv.hidden=true;cv.style.display="none";
  const boxes=["正向","负向"].map(text=>{const l=element(d,"label",text),t=element(d,"textarea");t.setAttribute("aria-label",text);return t});
  d.append(foot);msg.textContent="正在转换。首次加载约需半分钟。";
  const k=find(node,"Brush");
  const base=value(k,"方案")==="自己画选区"&&value(k,"笔迹")&&JSON.parse(value(k,"笔迹")).base;
  const task=base?"draw_"+base:keyOf(k);
  const inputs={任务:task,模型名:selectedModel(node)};
  for(const key of ["内容","分级","目标描述","额外排除","使用方式"])inputs[key]=value(node,key);
  const prompt={1:{class_type:"AtelierPrompt",inputs},2:{class_type:"PreviewAny",inputs:{source:["1",0]}},3:{class_type:"PreviewAny",inputs:{source:["1",1]}}};
  try{
    // ComfyUI includes cached preview text in history only for identified clients.
    const req=await api.fetchApi("/prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt,client_id:crypto.randomUUID()})});
    const id=(await req.json()).prompt_id;if(!id)throw Error("无法提交提示词。");
    for(let n=0;n<450&&d.open;n++){
      await new Promise(r=>setTimeout(r,650));
      const result=(await(await api.fetchApi("/history/"+id)).json())[id];if(!result)continue;
      if(!result.outputs["2"]||!result.outputs["3"])throw Error(result.status.messages.find(m=>m[0]==="execution_error")?.[1].exception_message||"请填写描述。");
      boxes.forEach((b,i)=>b.value=result.outputs[i+2].text[0]);
      msg.textContent="可编辑两栏。应用会替换原文字并切到英文直通，保留当前模型前缀。";
      button(foot,"应用两栏",()=>{set(node,"目标描述",boxes[0].value);set(node,"额外排除",boxes[1].value);set(node,"使用方式","完整英文直通");d.close()},"primary");
      return
    }
    msg.textContent="等待超时，请检查队列。"
  }catch(e){msg.textContent=e.message}
}
export function controls(node,name,app,api){
  const btn=(text,fn)=>{const b=node.addWidget("button",text,null,async()=>{try{await fn()}catch(e){alert(e.message)}},{serialize:false});b.serialize=false};
  const onResult=run=>{const original=node.onExecuted;node.onExecuted=function(data){original?.call(this,data);run(data)}};
  if(name==="AtelierBrush"){
    const w=widget(node,"笔迹");
    if(w){w.type="hidden";w.hidden=true;w.computeSize=()=>[0,-4];if(w.inputEl)w.inputEl.style.display="none"}
    btn("智能选区 · 点选 / 框选",()=>paint(node,api,true));
    btn("画选区 · 取色 · 草图",()=>paint(node,api));
  }
  if(name==="AtelierPalette"){
    onResult(d=>node.caTone=d.tones?.[0]);
    btn("记住本次肤色",()=>{
      if(!node.caTone)throw Error("请先取色并运行一次。");
      localStorage.setItem("atelier_native_palette",node.caTone);set(node,"保存值",node.caTone)
    });
    btn("调用已记住的肤色",()=>{
      const t=localStorage.getItem("atelier_native_palette")||value(node,"保存值");
      if(!t)throw Error("请先取色并记住，或在保存值填入三个颜色代码。");
      set(node,"保存值",t);set(node,"来源","使用保存值")
    });
  }
  if(name==="AtelierPrompt"){
    const goal=widget(node,"目标描述")?.inputEl, negative=widget(node,"额外排除")?.inputEl;
    if(goal)goal.placeholder="目标描述 · 写中文、英文或从参考图反推。示例可留空。";
    if(negative)negative.placeholder="额外排除 · 可选，填写不希望出现的内容";
    btn("图片反推 · 原图 / 参考图",()=>reversePrompt(node,api));
    btn("只试提示词 · 可修改英文",()=>promptOnly(node,api));
  }
  if(name==="AtelierSave"){
    onResult(d=>node.caOutput=d.images?.[0]);
    btn("前后对比 · 用成品继续改",()=>visual(node,api));
  }
}
