import {createViewport} from "./viewport.mjs";
import {openEdgePath} from "./magnet.mjs?rev=20261222.4";
import {stageBrushTypes} from "./handoff_inputs.mjs?rev=20261226.2";

// Only the original, B02 and the CPU crop/guide enter a preview request.
export function guideJob(output,id){
  const stage=output[id],inputs=stage?.inputs;
  if(!["AtelierSkinStage","AtelierClothStage"].includes(stage?.class_type))throw Error("未找到分步选区节点。");
  const original=inputs.原图?.[0],brush=inputs.修改范围?.[0];
  if(output[original]?.class_type!=="LoadImage"||!stageBrushTypes.includes(output[brush]?.class_type)||
     output[brush].inputs.原图?.[0]!==original||output[brush].inputs.方案!=="红蓝分区"||!output[brush].inputs.笔迹)
    throw Error("请先在 02 选择红蓝分区，画好蒙版并应用。");
  const job={};
  for(const key of [original,brush,String(id)]){
    const {class_type,inputs}=output[key];
    job[key]={class_type,inputs:{...inputs}};
    for(const value of Object.values(inputs))
      if(Array.isArray(value)&&!Object.hasOwn(job,value[0]))throw Error("预览仅支持原图与分区节点直连。");
  }
  job[id].inputs.手绘边缘="";
  job.stageEdges={class_type:"AtelierEdgePreview",inputs:{images:[String(id),5],rect:[String(id),2]}};
  job.stageZones={class_type:"PreviewImage",inputs:{images:[String(id),6]}};
  return job;
}

async function preview(api,prompt,dialog){
  const r=await api.fetchApi("/prompt",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({prompt,client_id:crypto.randomUUID()})});
  const job=await r.json();
  if(!r.ok||!job.prompt_id)throw Error(job.error?.message||"无法读取自动控制图。");
  for(let i=0;i<450&&dialog.open;i++){
    await new Promise(f=>setTimeout(f,300));
    const row=(await(await api.fetchApi("/history/"+job.prompt_id)).json())[job.prompt_id];
    if(!row)continue;
    const rect=row.outputs?.stageEdges?.atelier_rect;
    if(!row.status?.completed||rect?.length!==4)
      throw Error(row.status?.messages?.find(m=>m[0]==="execution_error")?.[1].exception_message||"未找到裁切位置，请重启 ComfyUI。");
    return {rect,edge:row.outputs.stageEdges.images[0],zones:row.outputs.stageZones.images[0]};
  }
  if(dialog.open)throw Error("等待预览超时，请检查队列。");
}

export async function editStageEdges(node,app,api,helpers){
  const {panel,element,button,set,value,find,source,image,fileURL}=helpers;
  const brush=find(node,"Brush"),load=source(brush),name=value(load,"image"),ink=value(brush,"笔迹");
  const method=value(node,"边缘算法"),saved=value(node,"手绘边缘");
  const ui=panel("03  ·  编辑控制图　/　"+method),{bar,cv,foot,msg,d}=ui;
  msg.textContent="正在读取自动轮廓，只计算选区与控制图…";
  try{
    const output=(await app.graphToPrompt()).output;
    const job=guideJob(output,String(node.id));
    const result=await preview(api,job,d);
    if(!d.open)return;
    const from=im=>image(fileURL(api,im.filename,im.type,im.subfolder));
    const [src,edge,zones]=await Promise.all([image(fileURL(api,name)),from(result.edge),from(result.zones)]);
    if(!d.open)return;
    const [x,y,w,h]=result.rect;
    const data=saved?JSON.parse(saved):{};
    const maps=data.id===name&&data.size?.[0]===src.width&&data.size?.[1]===src.height?data.maps:{};
    let strokes=maps[method]||[],redo=[],drawing,erase=false,anchor=null,curve=false,peek,path;
    const raster=Object.assign(document.createElement("canvas"),{width:edge.width,height:edge.height});
    const g=raster.getContext("2d");
    const screen=element(bar,"select");
    for(const label of ["原图叠加","分区叠加","只看线稿"])screen.add(new Option(label,label));
    screen.setAttribute("aria-label","叠加方式");
    const slider=(title,min,max,start,step,parent=bar)=>{
      const label=element(parent,"label",title+" "),input=element(label,"input"),out=element(label,"small"," "+start);
      Object.assign(input,{type:"range",min,max,step,value:start});
      input.setAttribute("aria-label",title);
      input.oninput=()=>{out.textContent=" "+input.value;view.refresh()};
      return input;
    };
    const opacity=slider("叠加",0,1,.82,.05);
    const width=slider("原图笔宽",.5,18,1.5,.5);
    const paint=s=>{
      const sx=raster.width/w,sy=raster.height/h;
      g.strokeStyle=s.erase?"#000":"#fff";g.lineJoin=g.lineCap="round";
      g.lineWidth=s.width*(sx+sy)/2;g.beginPath();
      const p=s.points;
      g.moveTo((p[0][0]-x)*sx,(p[0][1]-y)*sy);
      if(p.length===1)g.lineTo((p[0][0]-x)*sx+.01,(p[0][1]-y)*sy);
      for(let i=1;i<p.length;i++)g.lineTo((p[i][0]-x)*sx,(p[i][1]-y)*sy);
      g.stroke();
    };
    function rebuild(){
      g.drawImage(edge,0,0);
      for(const s of strokes)paint(s);
      if(drawing)paint(drawing);
    }
    function draw(c,k){
      c.save();
      c.beginPath();c.rect(x,y,w,h);c.clip();
      c.fillStyle="#000";c.fillRect(x,y,w,h);
      if(peek?.active){
        // Work in the original image's frame even on the small garment crop.
        // Paint the guide last so the red/blue stripes never obscure a thin line.
        if(screen.selectedIndex!==2){
          c.globalAlpha=.32;c.drawImage(src,x,y,w,h,x,y,w,h);c.globalAlpha=1;
        }
        peek.draw(c);
        c.globalCompositeOperation="screen";
      }else if(screen.selectedIndex!==2){
        c.drawImage(screen.selectedIndex?zones:src,x,y,w,h,x,y,w,h);
        c.globalCompositeOperation="screen";c.globalAlpha=+opacity.value;
      }
      c.drawImage(raster,x,y,w,h);
      c.restore();
      path?.draw(c,k);
      if(anchor){
        c.globalAlpha=1;c.fillStyle="#ffae42";
        for(const [a,b] of anchor)c.fillRect(a-3/k,b-3/k,6/k,6/k);
      }
    }
    function commit(stroke){
      strokes.push(stroke);redo=[];drawing=null;rebuild();
    }
    function syncPath(){
      const count=path?.count||0;
      finish.disabled=count<2;
      cancel.disabled=!count;
      redoButton.disabled=!!count;
      undoButton.textContent=count?"撤回点":"撤销";
      if(path){
        const hint=path===magnetic?"单击或拖动沿原图吸附，Alt 暂停吸附":"单击添加折线顶点";
        msg.textContent=count+" 点 · "+hint+" · 右键撤点 · 双击或 Enter 完成，不自动闭合 · Esc 取消";
      }
    }
    function clearPath(){
      path.clear();syncPath();view.refresh();
    }
    function finishPath(){
      if(!path?.count)return true;
      if(path.count<2){
        msg.textContent="请再点一个端点，或按 Esc 取消本条线。";
        return false;
      }
      const points=path.points;
      if(points.length>50000){
        msg.textContent="单条线超过 5 万个采样点，请右键撤回末段，分几条绘制。";
        return false;
      }
      commit({width:+width.value,erase:false,points});
      clearPath();
      return true;
    }
    function pick(mode){
      const next=mode===3?magnetic:mode===4?polygon:null;
      if(path&&path!==next){
        if(path.count>=2&&!finishPath())return;
        path.clear();
      }
      anchor=null;erase=mode===1;curve=mode===2;path=next;
      modes.forEach((b,i)=>{
        b.classList.toggle("active",i===mode);
        b.setAttribute("aria-pressed",String(i===mode));
      });
      radius.parentElement.hidden=path!==magnetic;
      finish.hidden=cancel.hidden=!path;
      msg.textContent=curve?"依次点起点、弧度控制点、终点。切换工具可取消。":
        "在图上直接补线或擦除。滚轮缩放，中键平移。修线不改变回贴范围，超出蓝区请同步调整 02。";
      syncPath();view.refresh();
    }
    const tools=element(d,"nav");bar.after(tools);
    const modes=["画笔","橡皮","三点曲线","磁力套索","多边形"].map((label,i)=>button(tools,label,()=>pick(i)));
    const radius=slider("吸附半径 (px)",0,24,7,1,tools);
    const finish=button(tools,"完成线条",finishPath,"primary");
    const cancel=button(tools,"取消本条",clearPath);
    msg.style.flex="1 1 360px";
    cv.style.height="min(62vh, max(240px, 100vh - 290px))";
    const valid=p=>p[0]>=x&&p[1]>=y&&p[0]<x+w&&p[1]<y+h;
    const start=(p,e)=>{
      if(path){path.start(p,e);return}
      if(e.button!==0||!valid(p))return;
      const s={width:+width.value,erase,points:[p]};
      if(curve){
        (anchor??=[]).push(p);
        if(anchor.length<3)return;
        const [a,b,c]=anchor;
        s.points=Array.from({length:65},(_,i)=>a.map((v,j)=>{
          const t=i/64;return (1-t)**2*v+2*t*(1-t)*b[j]+t*t*c[j];
        }));
        anchor=null;
      }
      drawing=s;rebuild();
    };
    Object.assign(ui,{start,hover:(p,e)=>path?.hover(p,e),leave:()=>path?.leave(),
      move(p,e){
        if(path)path.move(p,e);
        else if(drawing&&!curve&&valid(p)){drawing.points.push(p);rebuild()}
      },
      end(){if(path)path.end();else if(drawing)commit(drawing)},cursor:"crosshair",
      focusLabel:"选区",keepVisible:true,preserveView:true});
    cv.style.cursor="crosshair";
    const view=createViewport(button,ui,src.width,src.height,draw,()=>[x,y,w,h]);
    const magnetic=openEdgePath(src,view,result.rect,syncPath,()=>+radius.value);
    const polygon=openEdgePath(src,view,result.rect,syncPath);
    cv.oncontextmenu=e=>{if(path)e.preventDefault()};
    cv.ondblclick=e=>{if(path&&e.button===0)finishPath()};
    peek=helpers.comparisonPeek(ui,brush,api,helpers,{id:name,original:src,refresh:view.refresh});
    screen.onchange=view.refresh;
    const undo=()=>{
      if(path?.count){path.undo();view.refresh();return}
      anchor=null;if(strokes.length)redo.push(strokes.pop());rebuild();view.refresh();
    };
    const restore=()=>{
      if(path?.count)return;
      anchor=null;if(redo.length)strokes.push(redo.pop());rebuild();view.refresh();
    };
    const undoButton=button(foot,"撤销",undo),redoButton=button(foot,"重做",restore);
    button(foot,"还原自动线稿",()=>{
      path?.clear();syncPath();anchor=null;redo=strokes.slice().reverse();strokes=[];rebuild();view.refresh();
    });
    d.addEventListener("keydown",e=>{
      if(e.ctrlKey&&["z","y"].includes(e.key.toLowerCase())){
        e.preventDefault();if(e.shiftKey||e.key.toLowerCase()==="y")restore();else undo();
      }else if(path?.count&&!e.isComposing&&e.target.tagName!=="SELECT"){
        if(e.key==="Escape")clearPath();
        else if(e.key==="Backspace"||e.key==="Delete")undo();
        else if(e.key==="Enter"&&e.target.tagName!=="BUTTON")finishPath();
        else return;
        e.preventDefault();
      }
    });
    button(foot,"应用到节点",()=>{
      if(value(load,"image")!==name||value(brush,"笔迹")!==ink||value(node,"边缘算法")!==method)
        throw Error("底图或选区已变化，请重新打开。");
      if(anchor)throw Error("请完成曲线或切换工具取消。");
      if(!finishPath())return;
      if(strokes.length)maps[method]=strokes;else delete maps[method];
      set(node,"手绘边缘",Object.keys(maps).length?JSON.stringify({id:name,size:[src.width,src.height],maps}):"");
      d.close();
    },"primary");
    rebuild();pick(0);
  }catch(err){msg.textContent=err.message;msg.style.color="#ffbf88"}
}
