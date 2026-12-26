export async function versionHistory(api,row){
  const params=new URLSearchParams({status:"completed",workflow_id:row.workflowId,limit:20});
  const list=await api.fetchApi("/jobs?"+params,{cache:"no-store"});
  if(!list.ok)return;
  const job=(await list.json()).jobs.find(j=>j.create_time===row.created);
  if(!job)return;
  const history=await api.fetchApi("/history/"+encodeURIComponent(job.id),{cache:"no-store"});
  if(!history.ok)return;
  const run=(await history.json())[job.id];
  if(!run?.status?.completed)return;
  const nodes=run.prompt[2],outputs=run.outputs;
  const saved=Object.keys(outputs).find(id=>nodes[id]?.class_type==="AtelierSave"&&
    outputs[id].atelier_run?.[0]===row.id&&outputs[id].images?.[0]?.filename===row.images[0].name);
  if(saved)return {nodes,outputs,saved};
}

// Locate the preview fed by the same decoder as the saved image. Mask,
// ControlNet and guide previews also use PreviewImage, often in the same job.
export async function localPreview(api,row){
  const history=await versionHistory(api,row);
  if(!history)return;
  const {nodes,outputs,saved}=history;
  const upstream=(node,input)=>nodes[node?.inputs[input]?.[0]];
  const composite=upstream(nodes[saved],"images");
  if(!["AtelierComposite","AtelierStageComposite","AtelierILSkinComposite"].includes(composite?.class_type))return;
  let step=upstream(composite,"校色后");
  if(step?.class_type==="AtelierSkinMatch")step=upstream(step,"回贴前");
  if(step?.class_type==="AtelierRedFinish")step=upstream(step,"待处理");
  if(step?.class_type!=="AtelierRestore")return;
  const source=step.inputs["局部"];
  if(!Array.isArray(source))return;
  for(const [id,node] of Object.entries(nodes)){
    const link=node.inputs.images;
    if(node.class_type!=="PreviewImage"||link?.[0]!==source[0]||link[1]!==source[1])continue;
    const images=outputs[id]?.images;
    if(images?.length!==1||images[0].type!=="temp")continue;
    const {filename,subfolder=""}=images[0];
    return api.apiURL("/view?"+new URLSearchParams({type:"temp",filename,subfolder}));
  }
}

// Work in CSS pixels. Always zoom the actual output file, never a thumbnail.
export function fitImage(view,image,crop){
  const [w,h]=view,[iw,ih]=image;
  let left=0,top=0,right=iw,bottom=ih;
  if(Array.isArray(crop)&&crop.length===4&&crop.every(Number.isFinite)){
    const [x,y,a,b]=crop;
    if(a>0&&b>0&&x<iw&&y<ih&&x+a>0&&y+b>0){
      left=Math.max(0,x);top=Math.max(0,y);right=Math.min(iw,x+a);bottom=Math.min(ih,y+b);
    }
  }
  const k=Math.min(16,.97*w/(right-left),.97*h/(bottom-top));
  return {k,x:(w-(left+right)*k)/2,y:(h-(top+bottom)*k)/2};
}

export function zoomAt({x,y,k},scale,[u,v]){
  const next=Math.max(.005,Math.min(16,scale));
  return {x:u+(x-u)*next/k,y:v+(y-v)*next/k,k:next};
}

export function reviewImages({dialog,host,side,items,crop,el,action}){
  const bar=el(host,"div","av-review-bar");
  const stage=el(host,"div","av-review-stage");
  stage.tabIndex=0;stage.setAttribute("aria-label","成品预览，滚轮缩放，拖动平移");
  const notice=el(stage,"div","av-review-notice");
  const count=items.length;
  let index=0,photo,dimensions,transform,view,drag,mode="fit";
  const tools=[];
  const tool=(label,help,fn,parent=bar)=>{
    const b=action(parent,label,fn);
    b.title=help;b.setAttribute("aria-label",help);tools.push(b);
    return b;
  };
  let number,thumbs;
  if(count>1){
    const prev=action(bar,"←",()=>select(index-1));
    number=el(bar,"b","av-review-index");
    const next=action(bar,"→",()=>select(index+1));
    for(const [b,label] of [[prev,"上一张"],[next,"下一张"]]){
      b.title=label;b.setAttribute("aria-label",label);
    }
  }
  tool("全图","适应窗口",()=>fit("fit"));
  const cropButton=crop&&tool("重绘区","放大重绘区",()=>fit("crop"));
  tool("1:1","原始尺寸",()=>zoom(1));
  const zoomTools=el(bar,"div","av-zoom-tools");
  tool("−","缩小",()=>zoom(transform.k/1.25),zoomTools);
  const ratio=el(zoomTools,"output","av-zoom","—");
  tool("＋","放大",()=>zoom(transform.k*1.25),zoomTools);
  const expand=action(bar,"大图",toggleExpanded);
  expand.title="展开或收起大图，Esc 返回";
  expand.setAttribute("aria-pressed","false");
  const caption=el(side,"div","av-review-caption");
  const filename=el(caption,"b"),size=el(caption,"small");
  if(count>1){
    thumbs=el(side,"div","av-review-thumbs");
    items.forEach(({url,name},i)=>{
      const b=action(thumbs,"",()=>select(i));
      b.title=name;b.setAttribute("aria-label","预览第 "+(i+1)+" 张");
      const image=el(b,"img");image.alt="";image.loading="lazy";image.src=url;
      el(b,"span","",String(i+1));
    });
  }

  function draw(){
    if(!transform||!dimensions||!view||!photo)return;
    const {k}=transform;
    const bound=(p,length,span)=>{
      const keep=Math.min(40,span/2,length/2);
      return Math.min(span-keep,Math.max(keep-length,p));
    };
    transform.x=bound(transform.x,dimensions[0]*k,view[0]);
    transform.y=bound(transform.y,dimensions[1]*k,view[1]);
    photo.style.transform="translate("+transform.x+"px,"+transform.y+"px) scale("+k+")";
    ratio.textContent=(k<.1?(k*100).toFixed(1):Math.round(k*100))+"%";
  }
  function fit(value){
    mode=value;
    if(!dimensions||!view)return;
    transform=fitImage(view,dimensions,value==="crop"?crop:null);draw();
  }
  function zoom(scale,at){
    if(!transform||!view||!dimensions)return;
    mode="free";
    transform=zoomAt(transform,scale,at||view.map(v=>v/2));draw();
  }
  function toggleExpanded(){
    const on=dialog.classList.toggle("av-expanded");
    expand.textContent=on?"返回":"大图";
    expand.setAttribute("aria-pressed",String(on));
    stage.focus({preventScroll:true});
  }
  const observer=new ResizeObserver(()=>{
    const w=stage.clientWidth,h=stage.clientHeight;
    if(!w||!h)return;
    const old=view;view=[w,h];
    if(mode==="free"&&transform&&old){
      transform.x+=(w-old[0])/2;transform.y+=(h-old[1])/2;draw();
    }else fit(mode);
  });
  observer.observe(stage);
  function end(){
    if(drag&&stage.hasPointerCapture(drag.id))stage.releasePointerCapture(drag.id);
    drag=null;stage.classList.remove("av-dragging");
  }
  function select(i,reference){
    end();
    index=(i+count)%count;
    const item=reference||items[index];
    if(cropButton)cropButton.hidden=!!reference;
    if(thumbs){
      number.textContent=(index+1)+" / "+count;
      Array.from(thumbs.children).forEach((b,n)=>b.setAttribute("aria-pressed",String(n===index)));
      thumbs.children[index].scrollIntoView({block:"nearest",inline:"nearest"});
    }
    filename.textContent=item.name;filename.title=item.name;size.textContent="";
    for(const b of tools)b.disabled=true;
    ratio.textContent="—";notice.textContent="载入图片中…";notice.hidden=false;
    photo?.remove();
    const image=photo=el(stage,"img");
    image.alt=reference?item.name:"第 "+(index+1)+" 张成品";image.draggable=false;image.hidden=true;
    image.onload=()=>{
      if(photo!==image||!dialog.open)return;
      const w=image.naturalWidth,h=image.naturalHeight;
      const same=dimensions&&dimensions[0]===w&&dimensions[1]===h;
      dimensions=[w,h];size.textContent=w+" × "+h+" px";
      image.style.width=w+"px";image.style.height=h+"px";
      image.hidden=false;notice.hidden=true;
      for(const b of tools)b.disabled=false;
      if(same&&mode==="free")draw();
      else fit(mode==="crop"?"crop":"fit");
    };
    image.onerror=()=>{
      if(photo!==image||!dialog.open)return;
      notice.textContent=reference?"局部原图已失效或载入失败　":"成品载入失败　";
      action(notice,"重新载入",()=>select(index,reference));
      notice.hidden=false;
    };
    image.src=item.url;
  }
  const position=e=>{
    const rect=stage.getBoundingClientRect();
    return [e.clientX-rect.left,e.clientY-rect.top];
  };
  stage.addEventListener("wheel",e=>{
    e.preventDefault();e.stopPropagation();
    if(drag||photo.hidden||!transform)return;
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?stage.clientHeight:1);
    zoom(transform.k*Math.exp(Math.max(-.6,Math.min(.6,-delta*.002))),position(e));
  },{passive:false});
  stage.ondblclick=e=>{
    if(photo.hidden||!transform)return;
    if(mode==="fit")zoom(Math.abs(transform.k-1)<.02?2:1,position(e));
    else fit("fit");
  };
  stage.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||photo.hidden||!transform)return;
    stage.focus({preventScroll:true});
    stage.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX-transform.x,y:e.clientY-transform.y};
    stage.classList.add("av-dragging");
  };
  stage.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    mode="free";
    transform.x=e.clientX-drag.x;transform.y=e.clientY-drag.y;draw();
  };
  stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
    if(drag?.id===e.pointerId)end();
  };
  dialog.addEventListener("keydown",e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing||e.target.closest("input,textarea,select,[contenteditable]"))return;
    if(count>1&&["ArrowLeft","ArrowRight"].includes(e.key)){
      e.preventDefault();select(index+(e.key==="ArrowLeft"?-1:1));
    }
  });
  dialog.addEventListener("cancel",e=>{
    if(dialog.classList.contains("av-expanded")){e.preventDefault();toggleExpanded()}
  });
  dialog.addEventListener("close",()=>{observer.disconnect();end();photo=null},{once:true});
  select(0);
  return {addReference(url){
    const ref={url,name:"同轮局部原图 · 未校色、未回贴"};
    const note=el(caption,"small","av-muted","局部原图仅供对照，留档和续修使用 E06 最终成品。");
    note.hidden=true;
    let showRaw=false,previousMode;
    const toggle=action(bar,"查看局部原图",()=>{
      showRaw=!showRaw;
      if(showRaw)previousMode=mode;
      mode=showRaw?"fit":previousMode==="crop"?"crop":"fit";
      toggle.textContent=showRaw?"返回 E06 成品":"查看局部原图";
      note.hidden=!showRaw;
      select(0,showRaw?ref:null);
    });
    expand.before(toggle);
  }};
}
