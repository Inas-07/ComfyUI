import {reviewImages,localPreview} from "./version_preview.mjs?rev=20261222";

export const path="/character_atelier/versions";
export const workflows={folds:"褶皱控制",xixi:"molotov",layers:"半透明分层",skinGen:"skinGen",clothGen:"clothGen"};
const outputs={AtelierSave:"xixi",AtelierExchange:"folds",AtelierLayerSave:"layers"};
export const editorType=type=>Object.hasOwn(outputs,type);
export const workflowKind=node=>outputs[node.type]||"xixi";
export function stageOf(node){
  const stages=node?.graph?._nodes||[];
  if(stages.some(n=>n.type==="AtelierSkinStage"))return "skinGen";
  if(stages.some(n=>n.type==="AtelierClothStage"))return "clothGen";
}
export const asset=(api,row,index,input=false)=>api.apiURL(path+"/"+row.id+"/"+(input?"input":"output")+"/"+index);
export const primary=row=>row.inputs.findIndex(image=>image.node===row.primary);
export const stamp=row=>new Date(row.created).toLocaleString("zh-CN",{hour12:false,month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"});
export function stageWorkflow(row,dest){
  const family=["IL","ANIMA"].includes(row.family)?row.family:"";
  return workflows[dest]+(family&&["skinGen","clothGen"].includes(dest)?"-"+family:"");
}
const stageName=row=>stageWorkflow(row,row.stage||row.kind);
export const title=row=>row.title||stageName(row)+" · "+stamp(row);
export const libraryEvents=new EventTarget();

export async function service(api,action="",data){
  const r=await api.fetchApi(path+(action?"/"+action:""),data?{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)
  }:{cache:"no-store"});
  if(!r.ok)throw Error(r.status===404?"请重启后端加载图像版本库。":(await r.text()).slice(0,320));
  const result=await r.json();
  if(action==="commit"||action==="skip")libraryEvents.dispatchEvent(new Event("change"));
  return result;
}

// Siblings reference a specific output of their parent, never a mutable filename.
export function forest(versions){
  const nodes=new Map(versions.map(row=>[row.id,{row,children:[]}]));
  const roots=new Map();
  for(const node of nodes.values()){
    const {row}=node,parent=nodes.get(row.parent?.id);
    if(parent){parent.children.push(node);continue}
    const i=primary(row),image=row.inputs[i],key=image?.sha256||row.id;
    if(!roots.has(key))roots.set(key,{row,index:i,image,children:[]});
    roots.get(key).children.push(node);
  }
  return [...roots.values()];
}

export function currentRun(data,node,run=node.caRun){
  const kind=workflowKind(node),id=node.graph?.id;
  // A second tab or an API job can finish with the same workflow ID.
  // Once E06 has reported a run, never substitute another pending batch.
  if(run)return data.pending.find(r=>r.id===run&&r.kind===kind&&
    (!r.workflowId||!id||r.workflowId===id));
  if(!id)return;
  const matches=r=>r.kind===kind&&r.workflowId===id;
  const row=data.pending.find(matches);
  if(!row)return;
  if(data.versions.some(v=>matches(v)&&v.created>row.created))return;
  if(row.created<=(data.dismissed?.[row.workflowId||kind]||0))return;
  return row;
}

export async function viewedRun(api,app,data,node){
  if(node.caRun)return node.caRun;
  // ComfyUI can restore a tab's outputs without calling onExecuted again.
  // Receiving a new input explicitly clears caRun, leaving the old preview stale.
  const output=node.caRun===null?null:app.nodeOutputs?.[node.id];
  if(output?.atelier_run?.[0])return output.atelier_run[0];
  const graph=node.graph,kind=workflowKind(node);
  if(!graph?.id)return;
  const matches=r=>r.kind===kind&&r.workflowId===graph.id;
  const images=node.caRun===null?null:output?.images||node.images;
  if(images?.length&&images.every(im=>im.filename&&im.type==="output")){
    const rows=[...data.pending,...data.versions].filter(r=>matches(r)&&
      r.images?.length===images.length&&r.images.every((im,i)=>im.name===images[i].filename));
    if(rows.length===1)return rows[0].id;
  }
  // Compare snapshots only when a cold reopen would prompt for a batch
  // that may belong to another set of parameters under this workflow ID.
  if(!graph.serialize||!currentRun(data,node)||!data.versions.some(matches))return;
  const id=await service(api,"match",{kind,workflow:graph.serialize()});
  const draft=data.pending.find(r=>r.id===id);
  if(draft&&draft.created<=(data.dismissed?.[graph.id]||0))return;
  return id;
}

export function el(p,tag,cls="",text=""){
  const v=document.createElement(tag);
  if(cls)v.className=cls;
  if(text)v.textContent=text;
  p.append(v);
  return v;
}
export function action(parent,caption,fn,cls=""){
  const b=el(parent,"button",cls,caption);b.type="button";
  b.onclick=async()=>{
    if(b.disabled)return;
    b.disabled=true;
    try{await fn(b)}catch(e){alert(e.message)}finally{b.disabled=false}
  };
  return b;
}
export function loadLibraryStyle(){
  if(!document.querySelector("#atelier-versions-style")){
    const css=el(document.head,"link");css.id="atelier-versions-style";
    css.rel="stylesheet";css.href=new URL("./versions.css",import.meta.url).href;
  }
}
function sheet(caption,review=false){
  loadLibraryStyle();
  const d=el(document.body,"dialog","av"+(review?" av-review":""));
  d.setAttribute("aria-label",caption);
  const head=el(d,"header");
  el(head,"strong","",caption);
  el(head,"span","av-chip","本地 Git  /  atelier/image-versions");
  const close=action(head,"关闭",()=>d.close());
  d.addEventListener("keydown",e=>e.stopPropagation());
  d.onclose=()=>d.remove();
  d.showModal();
  return {d,head,close};
}
function form(parent,row){
  const f=el(parent,"div","av-fields");
  const input=el(f,"input");input.placeholder="版本名称（可选）";input.maxLength=120;
  input.setAttribute("aria-label","版本名称");
  const text=el(f,"textarea");text.rows=2;text.placeholder="注释（可选）";text.maxLength=4000;
  text.setAttribute("aria-label","版本注释");
  return ()=>({id:row.id,title:input.value,note:text.value});
}
function picture(parent,api,row,index,input=false){
  const im=el(parent,"img");im.alt=input?"输入原图":"成品 "+(index+1);
  im.loading="lazy";im.src=asset(api,row,index,input);return im;
}
async function decide(api,row,beforeRun){
  const {d,close}=sheet(beforeRun?"运行前 · 上一次成品要留档吗？":"留档后继续修图",true);
  const body=el(d,"div","av-review-body");
  const host=el(body,"section","av-review-view"),side=el(body,"aside","av-review-side");
  const items=row.images.map((image,i)=>({name:image.name,url:asset(api,row,i)}));
  el(side,"small","av-muted",stageName(row)+"　·　"+stamp(row));
  el(side,"h2","",(row.kind==="xixi"?"E06 最终成品":"本批成品")+" · "+items.length+" 张");
  const preview=reviewImages({dialog:d,host,side,items,crop:row.crop,el,action});
  if(row.kind==="xixi"&&items.length===1&&row.workflowId){
    // The temporary decode is optional. Never delay review or saving for it.
    localPreview(api,row).then(url=>{
      if(url&&d.open)preview.addReference(url);
    }).catch(error=>console.warn("无法读取同轮局部原图",error));
  }
  const fields=el(side,"div","av-review-fields");
  el(fields,"p","","整批留档");
  el(fields,"small","av-muted","保存全部成品、输入和工作流参数。");
  const values=form(fields,row);
  el(fields,"p","av-muted",beforeRun?"不留档只放弃版本记录，output 原文件保留。":"切换预览不改变已选的续修图片。");
  const foot=el(d,"footer");
  el(foot,"small","av-muted","滚轮缩放 · 拖动平移 · 双击切换原始尺寸"+(items.length>1?" · ← → 切换图片":""));
  let busy=false,answer=null;
  const done=new Promise(resolve=>d.addEventListener("close",()=>resolve(answer),{once:true}));
  d.oncancel=e=>{if(busy)e.preventDefault()};
  async function choose(save){
    if(busy)return;
    busy=true;close.disabled=true;foot.inert=true;
    try{
      answer=save?await service(api,"commit",values()):await service(api,"skip",{id:row.id});
      if(!save)answer=true;
      d.close();
    }finally{close.disabled=false;foot.inert=false;busy=false}
  }
  action(foot,beforeRun?"取消运行":"取消",()=>d.close());
  if(beforeRun)action(foot,"不留档，继续运行",()=>choose(false));
  action(foot,beforeRun?"留档并运行":"留档并续修",()=>choose(true),"av-primary");
  return done;
}

// Wrap the editor's run command, before beforeQueued() can change seeds.
// Plain prompt tests and workflows without an Atelier output remain untouched.
export function installVersionGuard(app,api){
  const original=app.queuePrompt;
  if(!original||original.atelierGuard)return;
  let choosing=false;
  async function queue(...args){
    const node=app.graph?._nodes?.find(n=>editorType(n.type)&&n.mode!==2&&n.mode!==4);
    const targets=args[2];
    if(!node||(targets?.length&&!targets.some(id=>String(id)===String(node.id))))
      return original.apply(this,args);
    if(choosing)return false;
    choosing=true;
    try{
      const data=await service(api);
      if(data.warnings?.length&&!confirm("上次留档准备失败。可在版本树中重试。仍要运行吗？"))return false;
      const run=await viewedRun(api,app,data,node);
      if(node.graph!==app.graph)return false;
      const row=currentRun(data,node,run);
      if(row&&!await decide(api,row,true))return false;
      if(node.graph!==app.graph)return false;
    }catch(e){
      if(!confirm("暂时无法检查留档。"+e.message+" 仍要运行吗？"))return false;
    }finally{choosing=false}
    return original.apply(this,args);
  }
  queue.atelierGuard=true;app.queuePrompt=queue;
}

export async function archiveCurrent(api,node,run=node.caRun){
  if(!run)return;
  const data=await service(api);
  const stored=data.versions.find(r=>r.id===run);
  if(stored)return stored;
  const draft=data.pending.find(r=>r.id===run);
  if(!draft)throw Error("本次成品暂未就绪或已放弃。可在版本树中查看已保存版本。");
  return decide(api,draft,false);
}

export function createVersionTree({d,nav,api,select,retry,sidebar=false}){
  const tip=el(d,"div","av-tooltip");
  const floating=sidebar&&typeof tip.showPopover==="function";
  if(floating)tip.popover="manual";
  else tip.hidden=true;
  const hide=()=>{
    if(floating){if(tip.matches(":popover-open"))tip.hidePopover()}
    else tip.hidden=true;
  };
  nav.addEventListener("scroll",hide);
  function tooltip(b,row,rootIndex){
    function show(){
      const root=rootIndex!==undefined;
      tip.replaceChildren();
      el(tip,"strong","",root?"原图 · "+row.inputs[rootIndex].name:title(row));
      el(tip,"small","",root?"续修起点":stageName(row)+" · "+row.images.length+" 张 · "+stamp(row));
      const strip=el(tip,"div","av-strip");
      if(root)picture(strip,api,row,rootIndex,true);
      else row.images.slice(0,6).forEach((_,i)=>picture(strip,api,row,i));
      if(!root&&row.images.length>6)el(tip,"small","","另有 "+(row.images.length-6)+" 张，点击查看全部");
      if(!root&&row.note)el(tip,"p","",row.note.slice(0,140));
      if(floating)tip.showPopover();
      else tip.hidden=false;
      const box=b.getBoundingClientRect();
      const host=floating?{left:0,top:0,width:innerWidth,height:innerHeight}:d.getBoundingClientRect();
      const right=box.right-host.left+6;
      const left=right+tip.offsetWidth<host.width?right:box.left-host.left-tip.offsetWidth-6;
      tip.style.left=Math.max(8,Math.min(left,host.width-tip.offsetWidth-8))+"px";
      tip.style.top=Math.max(8,Math.min(box.top-host.top,host.height-tip.offsetHeight-12))+"px";
    }
    b.addEventListener("mouseenter",show);b.addEventListener("mouseleave",hide);
    b.addEventListener("focus",show);b.addEventListener("blur",hide);
  }
  function treeNode(parent,branch){
    const {row,children=[]}=branch;
    const li=el(parent,"li"),b=action(li,"",()=>{hide();return select(row)},"av-row");
    b.dataset.key=row.id;b.setAttribute("aria-label",title(row));
    picture(b,api,row,0);
    const box=el(b,"div");
    el(box,"strong","",title(row));
    const edge=row.parent?"来自 #"+(row.parent.index+1)+"　":"";
    el(box,"small","",edge+stageName(row)+" · "+row.images.length+" 张");
    tooltip(b,row);
    if(children.length){
      const list=el(li,"ul","av-branches");
      for(const child of children)treeNode(list,child);
    }
  }
  function render(data){
    hide();
    const collapsed=new Set(Array.from(nav.querySelectorAll("details:not([open])"),n=>n.dataset.root));
    nav.replaceChildren();
    if(data.warnings?.length){
      el(nav,"p","av-warning","暂存失败 · "+data.warnings[0]);
      action(nav,"重试暂存",retry);
    }
    const section=el(nav,"details","av-inbox");
    section.dataset.root="pending";
    const compact=sidebar&&!nav.dataset.loaded&&data.pending.length>3&&data.versions.length;
    section.open=!compact&&!collapsed.has("pending");
    nav.dataset.loaded="true";
    el(section,"summary","","待留档　"+data.pending.length);
    if(data.pending.length){
      const pending=el(section,"ul","av-pending");
      for(const row of data.pending)treeNode(pending,{row});
    }else el(section,"p","av-muted","当前没有待处理的成品");
    el(nav,"h3","","续修树　"+data.versions.length+" 个版本");
    for(const root of forest(data.versions)){
      const details=el(nav,"details","av-root");
      details.dataset.root=root.image?.sha256||root.row.id;
      details.open=!collapsed.has(details.dataset.root);
      const summary=el(details,"summary");
      el(summary,"strong","",root.image?.name||"独立输入");
      if(root.image)tooltip(summary,root.row,root.index);
      const list=el(details,"ul","av-branches");
      for(const branch of root.children)treeNode(list,branch);
    }
    if(sidebar&&!data.versions.length)el(nav,"p","av-muted","留档后，版本会按原图归组显示。");
  }
  return {render,hide};
}

export function chooseVersion(data,node,focus){
  const all=[...data.pending,...data.versions];
  const requested=all.find(v=>v.id===focus);
  if(requested)return requested;
  if(!node)return data.versions[0]||data.pending[0];
  const stage=stageOf(node);
  return currentRun(data,node)||(stage&&all.find(v=>v.stage===stage))||
    data.pending.find(v=>v.kind===workflowKind(node))||all[0];
}

export async function openLibrary({api,app,node,send,preferred,historyFirst=false}){
  let data=await service(api);
  let focus=historyFirst?data.versions[0]?.id:preferred;
  if(!focus&&node)focus=await viewedRun(api,app,data,node);
  const {d,head,close}=sheet("图像版本树");
  const layout=el(d,"div","av-layout"),nav=el(layout,"aside","av-nav"),body=el(layout,"section","av-detail");
  const drafts=new Map(),picks=new Map();
  let current,locked=false,readFields;
  d.oncancel=e=>{if(locked)e.preventDefault()};
  async function work(fn){
    if(locked)return;
    locked=true;layout.inert=true;close.disabled=true;hide();
    try{await fn()}finally{close.disabled=false;layout.inert=false;locked=false}
  }
  const {render,hide}=createVersionTree({d,nav,api,select:show,
    retry:()=>work(async()=>{await service(api,"retry",{});await reload()})});
  function drawTree(focus){
    render(data);
    const row=chooseVersion(data,node,focus);
    if(row)show(row);
    else {
      current=null;body.replaceChildren();readFields=null;
      el(body,"h2","","还没有成品");
      el(body,"p","av-muted","运行工作流后，整批成品会出现在待留档列表里。");
    }
  }
  async function reload(id){
    data=await service(api);drawTree(id);
  }
  function show(row){
    hide();
    if(readFields&&current)drafts.set(current.id,readFields());
    readFields=null;current=row;
    const pending=!row.archived;
    for(const b of nav.querySelectorAll(".av-row")){
      b.setAttribute("aria-current",String(b.dataset.key===row.id));
      if(b.dataset.key===row.id){
        b.closest("details").open=true;
        b.scrollIntoView({block:"nearest",inline:"nearest"});
      }
    }
    body.replaceChildren();
    const top=el(body,"div","av-heading");
    const heading=el(top,"div");
    el(heading,"small","",stageName(row)+"　·　"+stamp(row)+"　·　"+row.images.length+" 张成品");
    el(heading,"h2","",pending?(row.legacy?"历史运行 · 待留档":"本次生成 · 待留档"):row.title);
    if(row.parent){
      const parent=data.versions.find(v=>v.id===row.parent.id);
      if(parent)action(heading,"来自「"+parent.title+"」第 "+(row.parent.index+1)+" 张",()=>{picks.set(parent.id,row.parent.index);show(parent)},"av-link");
    }
    const inputIndex=primary(row);
    if(inputIndex>=0){
      const source=el(top,"a","av-source");source.href=asset(api,row,inputIndex,true);
      source.target="_blank";source.rel="noopener";
      picture(source,api,row,inputIndex,true);el(source,"small","","原图");
    }
    const grid=el(body,"div","av-gallery");
    const foot=el(body,"div","av-bottom");
    let selected=picks.get(row.id)??0;
    const counter=el(foot,"div","av-count");
    const select=i=>{
      selected=i;picks.set(row.id,i);
      Array.from(grid.children).forEach((b,j)=>b.setAttribute("aria-pressed",String(j===i)));
      counter.textContent="选中第 "+(i+1)+" 张 · "+row.images[i].name;
      full.href=asset(api,row,i);
    };
    row.images.forEach((im,i)=>{
      const b=action(grid,"",()=>select(i),"av-tile");
      b.setAttribute("aria-label","选择第 "+(i+1)+" 张");b.title=im.name;
      const image=picture(b,api,row,i);
      if(row.crop){
        const [x,y,w,h]=row.crop,side=Math.max(w,h);
        const crop=el(b,"canvas");crop.width=crop.height=420;
        image.addEventListener("load",()=>crop.getContext("2d").drawImage(image,x+(w-side)/2,y+(h-side)/2,side,side,0,0,420,420));
        // The default layer crop hides the source image before layout. A
        // display:none lazy image cannot supply pixels to the canvas.
        if(row.kind==="layers")image.loading="eager";
      }
      const label=im.name.match(/_(prompt|sketch|lineart|softedge|warp)_(\d+)_\d+_?\.png$/);
      const method={prompt:"提示词",sketch:"草图",lineart:"Lineart",softedge:"SoftEdge",warp:"变形"};
      el(b,"small","","#"+(i+1)+(label?"　"+method[label[1]]+" · "+label[2]:""));
    });
    if(row.images.length===1)grid.classList.add("av-single");
    const tools=el(foot,"div","av-actions");
    const full=el(tools,"a","av-link","查看所选原图尺寸");full.target="_blank";full.rel="noopener";
    select(selected);
    if(row.crop){
      const local=row.kind==="layers";
      grid.classList.toggle("av-crop",local);
      action(tools,local?"查看整图":"查看局部",b=>{b.textContent=grid.classList.toggle("av-crop")?"查看整图":"查看局部"});
    }
    if(row.graph)action(tools,"打开当时的工作流副本",()=>work(async()=>{
      const graph=await service(api,"restore",{id:row.id});
      await app.loadGraphData(graph,true,true,stageName(row)+" · 快照 "+row.id.slice(0,8));
      d.close();
    }));
    if(row.seeds?.length)el(foot,"small","av-muted","实际种子　"+row.seeds.join(" / "));
    if(pending){
      readFields=form(foot,row);
      const saved=drafts.get(row.id);
      if(saved){foot.querySelector("input").value=saved.title;foot.querySelector("textarea").value=saved.note}
    }else el(foot,"p","av-note",row.note||"未填写注释");
    const actions=el(foot,"div","av-actions");
    if(pending){
      action(actions,"不留档",()=>work(async()=>{
        if(!confirm("放弃本批 "+row.images.length+" 张的版本记录？output 原文件保留。"))return;
        await service(api,"skip",{id:row.id});await reload();
      }));
      action(actions,"整批留档",()=>work(async()=>{
        await service(api,"commit",readFields());await reload(row.id);
      }),"av-primary");
    }else el(actions,"small","av-muted",row.revision?"Git · "+row.revision:"版本 · "+row.id.slice(0,8));
    const dest=el(actions,"select");dest.setAttribute("aria-label","发送到");
    const targets=row.stage==="skinGen"?["skinGen","clothGen"]:row.stage==="clothGen"?["clothGen"]:Object.keys(workflows);
    for(const key of targets)dest.add(new Option((row.stage===key?"继续 ":"发送到 ")+stageWorkflow(row,key),key));
    dest.value=row.stage||(row.kind==="xixi"?"folds":"xixi");
    const sendTo=open=>work(async()=>{
      const key=dest.value;
      if(pending)await service(api,"commit",readFields());
      try{await send(row,selected,key,open)}
      catch(e){if(pending)await reload(row.id);throw e}
      if(open)d.close();
      else {
        await reload(row.id);
        alert("已发给「"+workflows[key]+"」。在目标保存节点点「接收上次传图」。");
      }
    });
    action(actions,pending?"留档并只发送":"只发送",()=>sendTo(false));
    action(actions,pending?"留档并续修":"续修所选图片",()=>sendTo(true),"av-primary");
    if(row.stage)el(foot,"small","av-muted",row.stage==="skinGen"?
      "继续修皮肤时选 skinGen。皮肤定稿后选 clothGen。随图带入所选版本的蒙版和手绘边缘。":
      "继续修衣物时，保留所选版本的蒙版、手绘边缘和衣物范围。");
    el(foot,"small","av-muted",pending?"留档包含本批全部图片。续修只带选中的一张，其他图片随时可从树中选用。":"从同一版本重新选图可建立另一条分支。副本不会覆盖原工作流。");
  }
  action(head,"刷新",()=>work(()=>reload(current?.id)));
  drawTree(focus);
}
