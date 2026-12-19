import {magneticLasso,polygonLasso} from "./magnet.mjs";
import {edgeRegions} from "./edge_regions.mjs";

// All coordinates are original image pixels until the bounded preview is made.
function canvas(w,h){
  return Object.assign(document.createElement("canvas"),{width:w,height:h});
}

// Drag between pixel boundaries in original image space, in either direction.
export function dragRect([x,y],[u,v],w,h,square=false){
  const dx=u-x,dy=v-y;
  const span=Math.max(Math.abs(dx),Math.abs(dy));
  const a=Math.min(square?span:Math.abs(dx),dx<0?x:w-x);
  const b=Math.min(square?span:Math.abs(dy),dy<0?y:h-y);
  const width=square?Math.min(a,b):a,height=square?Math.min(a,b):b;
  return [dx<0?x-width:x,dy<0?y-height:y,width,height];
}

function shapePath(g,tool,[x,y,w,h]){
  g.beginPath();
  if(tool==="椭圆")g.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2);
  else g.rect(x,y,w,h);
}

function shapeMask(tool,[x,y,w,h]){
  const mask=canvas(w,h),g=mask.getContext("2d");
  shapePath(g,tool,[0,0,w,h]);
  g.fillStyle="#3adbff";g.fill();
  return {mask,x,y};
}
export function preview(img,rect,limit=1024){
  const [x,y,w,h]=rect, k=Math.min(1,limit/Math.max(w,h));
  const c=canvas(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)));
  const g=c.getContext("2d");
  g.fillStyle="#dedede";g.fillRect(0,0,c.width,c.height);
  g.imageSmoothingQuality="high";
  g.drawImage(img,x,y,w,h,0,0,c.width,c.height);
  return c;
}
export function png(c){
  return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error("无法生成预览图。")),"image/png"));
}

function region(w,h,box){
  if(!box)return [0,0,w,h];
  const [x,y,r,b]=box;
  const m=Math.max(44,Math.round(Math.max(r-x,b-y)*.38));
  const l=Math.max(0,x-m),t=Math.max(0,y-m);
  return [l,t,Math.min(w,r+m)-l,Math.min(h,b+m)-t];
}

function candidate(img,channels,index,rect,pad){
  const c=canvas(channels.width,channels.height),g=c.getContext("2d");
  const d=g.createImageData(c.width,c.height);
  for(let i=0;i<d.data.length;i+=4){
    d.data[i]=58;d.data[i+1]=219;d.data[i+2]=255;d.data[i+3]=channels.data[i+index];
  }
  g.putImageData(d,0,0);
  return paddedMask(img,c,rect,pad);
}

function paddedMask(img,c,[x,y,w,h],pad){
  const mask=canvas(w+2*pad,h+2*pad),out=mask.getContext("2d");
  out.drawImage(c,pad,pad,w,h);
  if(pad){
    // A separable dilation covers outline pixels that SAM left out.
    const tmp=canvas(mask.width,mask.height),row=tmp.getContext("2d");
    for(let i=-pad;i<=pad;i++)row.drawImage(mask,i,0);
    for(let i=-pad;i<=pad;i++)out.drawImage(tmp,0,i);
  }
  if(img){
    out.globalCompositeOperation="destination-in";
    out.drawImage(img,pad-x,pad-y);
    out.globalCompositeOperation="source-over";
  }
  return {mask,x:x-pad,y:y-pad};
}

export function smartPicker({ui,img,api,refresh,commit,button,element,hasDrawing,layer}){
  const {d,cv,bar}=ui,w=img.width,h=img.height;
  const strip=element(d,"nav");bar.after(strip);
  strip.className="ca-smart";strip.style.display="none";
  element(d,"style",".ca-native .ca-smart{border:1px solid #305a68;border-radius:9px;background:#152a32;padding:8px 10px;margin:6px 0 10px}.ca-smart output{color:#8de6f3;flex-basis:100%;font-size:13px}.ca-native button:disabled{opacity:.5;cursor:default}.ca-smart input{accent-color:#61d5d7;vertical-align:middle}");
  const select=(title,options)=>{
    const v=element(strip,"select");v.setAttribute("aria-label",title);
    for(const [key,text] of Object.entries(options))v.add(new Option(text,key));
    return v;
  };
  const op=select("选区操作",{replace:"替换选区",add:"追加选区",remove:"减去选区"});
  if(hasDrawing)op.value="add";
  const engine=select("分块方式",{edge:"按边缘分块",sam:"SAM 轮廓"});
  if(!layer)engine.value="sam";
  const tolerance=element(strip,"label"),level=element(tolerance,"input"),threshold=element(tolerance,"b");
  Object.assign(level,{type:"range",min:3,max:75,value:22});
  level.setAttribute("aria-label","边缘容差");
  const polarity=select("标记类型",{add:"＋ 保留",remove:"− 排除"});
  const choice=select("候选遮罩",{0:"候选 1",1:"候选 2",2:"候选 3"});
  const range=element(strip,"label"),magnet=element(range,"input"),radiusText=element(range,"b");
  Object.assign(magnet,{type:"range",min:0,max:24,value:7});
  magnet.setAttribute("aria-label","套索吸附半径");
  const label=element(strip,"label"),slider=element(label,"input"),number=element(label,"b");
  Object.assign(slider,{type:"range",min:0,max:12,value:2});
  slider.setAttribute("aria-label","选区外扩像素");
  const back=button(strip,"撤回点",undo);
  button(strip,"重选",clear);
  const finish=button(strip,"闭合套索",()=>{
    if(layer)cv.focus({preventScroll:true});
    lasso.close();
  });
  const accept=button(strip,"采纳选区",take,"primary");
  const eraseButton=layer&&button(strip,"擦除选区内",erase,"am-erase-selection");
  if(eraseButton){
    eraseButton.title="只擦除青色预览覆盖的本层内容，保留选区外的笔迹（Delete）";
    eraseButton.setAttribute("aria-keyshortcuts","Delete");
  }
  const info=element(strip,"output");
  const help="单击目标或拖框 · 左键补选，右键排除 · 小配饰建议拖框 · 青色为预览";
  let regular="",drag=null;
  let on=false,lasso=null,shape=null,start=null,end=null,box=null,points=[],crop=null,channels=null,mask=null,rev=0,req=null,pending=false;
  function pathChanged(piece){
    shape=piece;mask=null;
    if(shape)update();else sync();
  }
  const magnetic=magneticLasso(img,ui.view,()=>+magnet.value,pathChanged);
  const polygon=polygonLasso(img,ui.view,pathChanged);
  function sync(){
    tolerance.style.display=regular||lasso||engine.value!=="edge"?"none":"";
    threshold.textContent=" 容差 "+level.value;
    number.textContent=" 外扩 "+slider.value+" px";
    radiusText.textContent=" 吸附 "+magnet.value+" px";
    finish.disabled=!lasso?.canClose;
    accept.disabled=!mask;back.disabled=lasso?!lasso.count:!points.length&&!box;
    if(eraseButton)eraseButton.disabled=!mask;
    choice.disabled=!channels;
    if(lasso===polygon&&!lasso.closed)info.textContent=lasso.count+" 个顶点 · "+
      (lasso.count>=3&&!lasso.canClose?"顶点在同一直线上，请补一个偏离直线的点。":
       "单击加点，右键撤点 · 至少 3 点后，点回起点、双击或 Enter 闭合 · Esc 取消");
    if(lasso===magnetic&&!lasso.closed)info.textContent=(lasso.count?lasso.count+" 个锚点 · ":"")+
      "单击起点，沿边移动或按住拖动 · 单击加点，右键撤点 · Alt 暂停吸附 · 双击或 Enter 闭合";
  }
  function clear(){
    rev++;req?.abort();req=null;pending=false;box=start=end=crop=channels=mask=null;
    lasso?.clear();shape=drag=null;
    points=[];choice.value="0";polarity.value="add";
    info.textContent=regular?"拖动左键画"+regular+" · 按住 Shift 画"+(regular==="矩形"?"正方形":"正圆")+" · 右键取消预览":help;
    sync();refresh();
  }
  function activate(tool){
    const wasPath=!!lasso;
    regular=tool==="矩形"||tool==="椭圆"?tool:"";
    lasso=tool==="磁力套索"?magnetic:tool==="多边形"?polygon:null;
    on=!!regular||!!lasso||tool==="智能选区";
    if(lasso||layer)slider.value=0;
    else if(wasPath)slider.value=2;
    engine.style.display=lasso||regular?"none":"";
    back.style.display=label.style.display=regular?"none":"";
    range.style.display=lasso===magnetic?"":"none";
    finish.style.display=lasso?"":"none";
    finish.textContent=lasso===polygon?"闭合多边形":"闭合套索";
    polarity.style.display=choice.style.display=lasso||regular?"none":"";
    back.textContent=lasso===polygon?"撤回顶点":lasso?"撤回锚点":"撤回点";
    strip.style.display=on?"flex":"none";ui.cursor=on?"crosshair":"";
    cv.style.cursor=ui.pan?"grab":ui.cursor;
    cv.style.height=on?"min(57vh, max(280px, 100vh - 348px))":"";
    clear();
  }
  function update(){
    if(shape||channels){
      mask=shape?paddedMask(lasso===polygon?null:img,shape.canvas,shape.rect,+slider.value):
        candidate(img,channels,+choice.value,crop,+slider.value);
      const a=mask.mask.getContext("2d").getImageData(0,0,mask.mask.width,mask.mask.height).data;
      let count=0;
      for(let i=3;i<a.length&&count<4;i+=4)if(a[i]>=128)count++;
      if(count<4)mask=null;
      if(mask&&layer)info.textContent=(lasso?(lasso===polygon?"多边形":"套索")+"已闭合，右键可重新打开。":"青色为候选，右键可排除。")+
        "点「采纳选区」执行所选操作，或点「橡皮」/ 按 Delete 擦除青色范围内的本层内容。";
      else if(lasso)info.textContent=mask?"已闭合。右键重新打开，可调外扩、采纳选区或直接应用到节点。":"未选中有效区域，请右键重新打开或重选。";
      else info.textContent=mask?"青色为候选。点「局部」放大，补点或右键排除，再采纳。也可直接应用到节点。":"未选中有效区域，请切换候选或重新拖框。";
    }
    sync();refresh();
  }
  magnet.oninput=sync;
  engine.onchange=()=>{sync();if(points.length||box)predict()};
  level.oninput=sync;
  level.onchange=()=>{if(points.length||box)predict()};
  slider.oninput=choice.onchange=op.onchange=update;
  function take(){applySelection(op.value)}
  function erase(){
    if(pending||!mask)return false;
    applySelection("remove");
    return true;
  }
  function applySelection(operation){
    if(pending)throw Error("智能选区正在计算，请稍候。");
    if(lasso&&!mask)throw Error("请先闭合"+(lasso===polygon?"多边形":"套索")+"，或点「重选」放弃这条路径。");
    if(!mask)throw Error("请先点选或框选目标，或点「重选」清除标记。");
    // Erasing is a one-shot action. Never stamp the preview first or change
    // the operation the user selected for the next region.
    const changed=commit({kind:"智能",...mask,op:operation});
    if(operation==="replace")op.value="add";
    // Clearing disables the clicked action. Keep keyboard undo in this panel.
    if(layer)cv.focus({preventScroll:true});
    clear();
    if(changed===false)info.textContent="选区内没有本层笔迹，蒙版未改动。";
    else if(operation==="remove")info.textContent="已擦除选区内的内容。可继续选区，或按 Ctrl + Z 撤销。";
    else info.textContent="选区已采纳。可继续点选、手动修边，最后点「应用到节点」。";
  }
  function undo(){
    if(lasso){lasso.undo();refresh();return}
    if(points.length)points.pop();else box=null;
    if(!box&&!points.length)clear();else predict();
  }
  function clip([x,y]){
    return [Math.max(0,Math.min(w-1,Math.round(x))),Math.max(0,Math.min(h-1,Math.round(y)))];
  }
  async function predict(){
    const token=++rev;req?.abort();req=new AbortController();
    const {signal}=req;
    pending=true;mask=channels=null;choice.value="0";
    info.textContent=engine.value==="edge"?"按像素边缘分块…":"正在本机识别轮廓… 首次加载需要一些时间。";sync();refresh();
    try{
      crop=region(w,h,box);
      const [x,y,cw,ch]=crop,view=preview(img,crop);
      const sx=view.width/cw,sy=view.height/ch;
      const coords=(a,b)=>[Math.min(view.width-1,Math.round((a-x)*sx)),Math.min(view.height-1,Math.round((b-y)*sy))];
      const hints={points:points.map(([a,b,z])=>[...coords(a,b),z]),box:box?[...coords(box[0],box[1]),...coords(box[2],box[3])]:null};
      if(engine.value==="edge"){
        const g=view.getContext("2d");g.clearRect(0,0,view.width,view.height);
        g.drawImage(img,x,y,cw,ch,0,0,view.width,view.height);
        const data=g.getImageData(0,0,view.width,view.height);
        channels=new ImageData(edgeRegions(data.data,view.width,view.height,hints.points,hints.box,+level.value),view.width,view.height);
        update();return;
      }
      const body=await png(view);
      if(token!==rev)return;
      const r=await api.fetchApi("/character_atelier/segment",{method:"POST",signal,body,
        headers:{"Content-Type":"image/png","X-Atelier-Hints":JSON.stringify(hints)}});
      if(!r.ok)throw Error(r.status===404?"请重启 ComfyUI 后端加载智能选区。":(await r.text()).slice(0,160));
      const result=await createImageBitmap(await r.blob());
      if(token!==rev){result.close();return}
      const g=view.getContext("2d");g.drawImage(result,0,0);result.close();
      channels=g.getImageData(0,0,view.width,view.height);
      update();
    }catch(e){
      if(token===rev)info.textContent=e.message;
    }finally{if(token===rev){pending=false;sync()}}
  }
  cv.oncontextmenu=e=>{if(on)e.preventDefault()};
  cv.ondblclick=e=>{if(lasso&&e.button===0)lasso.close(e.altKey)};
  d.addEventListener("keydown",e=>{
    if(regular&&mask&&e.key==="Escape"){e.preventDefault();clear();return}
    if(layer&&on&&mask&&e.key==="Delete"&&(!e.ctrlKey||d.closest(".am-peeking"))&&!e.altKey&&!e.metaKey&&
        !e.target.closest("input,select,textarea,[contenteditable]")){
      e.preventDefault();
      if(!e.repeat)erase();
      return;
    }
    if(!lasso?.count||e.target.tagName==="SELECT")return;
    if(e.key==="Escape")clear();
    else if(e.key==="Backspace"||e.key==="Delete")undo();
    else if(e.key==="Enter"&&!lasso.closed)lasso.close(e.altKey);
    else return;
    e.preventDefault();
  });
  d.addEventListener("close",()=>{rev++;req?.abort()});
  return {
    activate,clear,undo,take,erase,
    get active(){return on},
    get focus(){
      if(lasso?.count)return lasso.focus;
      if(box)return region(w,h,box);
      if(mask)return mask;
    },
    get marked(){return !!(box||points.length||lasso?.count||regular&&mask)},
    get replace(){return on&&op.value==="replace"&&!!(mask||lasso?.count)},
    hover(p,e){return lasso?.hover(p,e)},
    start(p,e){
      if(regular){
        if(e.button===2){clear();return}
        if(e.button!==0||p[0]<0||p[1]<0||p[0]>w||p[1]>h)return;
        start=p.map(Math.round);drag=null;
        return;
      }
      if(lasso){lasso.start(p,e);return}
      if(p[0]<0||p[1]<0||p[0]>=w||p[1]>=h)return;
      start=clip(p);end=null;
      start.push(e.button===2||e.altKey||polarity.value==="remove"?0:1);
    },
    move(p,e){
      if(regular&&start){
        drag=dragRect(start,p.map(Math.round),w,h,e.shiftKey);
        info.textContent=regular+" · "+drag[2]+" × "+drag[3]+" px";
      }else if(lasso)lasso.move(p,e);
      else if(start)end=clip(p);
    },
    end(){
      if(lasso){lasso.end();return}
      if(!start)return;
      if(regular){
        start=null;
        if(drag&&drag[2]&&drag[3])mask=shapeMask(regular,drag);
        drag=null;
        if(!mask){clear();return}
        info.textContent=regular+" · "+mask.mask.width+" × "+mask.mask.height+" px · 可重新拖选、采纳选区"+
          (layer?"或按 Delete 擦除范围内的本层内容。":"或右键取消。");
        sync();return;
      }
      const [a,b,l]=start,[r,t]=end||start;start=end=null;
      if(Math.abs(a-r)>=5&&Math.abs(b-t)>=5){
        box=[Math.min(a,r),Math.min(b,t),Math.max(a,r),Math.max(b,t)];
        points=[];polarity.value="add";
      }else{
        if(!l&&!box&&!points.length){info.textContent="请先用左键点中目标或拖框，然后再排除。";return}
        const [x,y,cw,ch]=region(w,h,box);
        if(a<x||b<y||a>=x+cw||b>=y+ch){info.textContent="标记离框太远，请在框附近补点或重新拖框。";return}
        if(points.length>=32){info.textContent="已达 32 个标记点，请采纳当前选区或重选。";return}
        points.push([a,b,l]);
      }
      predict();
    },
    draw(g,k){
      if(!on)return;
      g.save();
      if(drag){
        shapePath(g,regular,drag);
        g.fillStyle="rgba(58,219,255,.45)";g.fill();
        g.lineWidth=3/k;g.strokeStyle="#142331";g.stroke();
        g.setLineDash([6/k,4/k]);g.lineWidth=1.6/k;g.strokeStyle="#c9f8ff";g.stroke();
        g.restore();return;
      }
      if(mask){g.globalAlpha=.7;g.drawImage(mask.mask,mask.x,mask.y)}
      g.globalAlpha=1;g.lineWidth=1.8/k;
      if(lasso){lasso.draw(g,k);g.restore();return}
      const rect=start&&end?[...start.slice(0,2),...end]:box;
      if(rect){
        const [x,y,r,b]=rect;g.strokeStyle="#62ecff";g.setLineDash([7/k,4/k]);
        g.strokeRect(x,y,r-x,b-y);g.setLineDash([]);
      }
      for(const [x,y,l] of points){
        g.fillStyle=l?"#008267":"#cb3558";g.strokeStyle="white";
        g.beginPath();g.arc(x,y,6/k,0,Math.PI*2);g.fill();g.stroke();
        g.beginPath();g.moveTo(x-3/k,y);g.lineTo(x+3/k,y);
        if(l){g.moveTo(x,y-3/k);g.lineTo(x,y+3/k)}
        g.stroke();
      }
      g.restore();
    }
  };
}
