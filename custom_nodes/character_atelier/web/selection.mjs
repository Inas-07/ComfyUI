// All coordinates are original image pixels until the bounded preview is made.
function canvas(w,h){
  return Object.assign(document.createElement("canvas"),{width:w,height:h});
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
  const [x,y,w,h]=rect;
  const c=canvas(channels.width,channels.height),g=c.getContext("2d");
  const d=g.createImageData(c.width,c.height);
  for(let i=0;i<d.data.length;i+=4){
    d.data[i]=58;d.data[i+1]=219;d.data[i+2]=255;d.data[i+3]=channels.data[i+index];
  }
  g.putImageData(d,0,0);
  const mask=canvas(w+2*pad,h+2*pad),out=mask.getContext("2d");
  out.drawImage(c,pad,pad,w,h);
  if(pad){
    // A separable dilation covers outline pixels that SAM left out.
    const tmp=canvas(mask.width,mask.height),row=tmp.getContext("2d");
    for(let i=-pad;i<=pad;i++)row.drawImage(mask,i,0);
    for(let i=-pad;i<=pad;i++)out.drawImage(tmp,0,i);
  }
  out.globalCompositeOperation="destination-in";
  out.drawImage(img,pad-x,pad-y);
  out.globalCompositeOperation="source-over";
  return {mask,x:x-pad,y:y-pad};
}

export function paintSelection(s,layers,palette){
  const {mask,x,y,op,target}=s;
  if(op==="replace"){
    // Keep the user's protected color samples, including remote ones.
    for(const i of [0,1,3])layers[i].getContext("2d").clearRect(0,0,layers[i].width,layers[i].height);
  }
  for(const i of op==="remove"?[0,1,3]:target==="skin"?[0,1]:[0]){
    const g=layers[i].getContext("2d");
    g.save();
    if(op==="remove"){
      g.globalCompositeOperation="destination-out";
      g.drawImage(mask,x,y);
    }else{
      const color=canvas(mask.width,mask.height),brush=color.getContext("2d");
      brush.drawImage(mask,0,0);brush.globalCompositeOperation="source-in";
      brush.fillStyle=palette[i];brush.fillRect(0,0,mask.width,mask.height);
      g.drawImage(color,x,y);
    }
    g.restore();
  }
}

export function smartPicker({ui,img,api,refresh,commit,button,element,hasDrawing}){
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
  const target=select("写入图层",{edit:"修改 · 红",skin:"新皮肤 · 橙"});
  const polarity=select("标记类型",{add:"＋ 保留",remove:"− 排除"});
  const choice=select("候选遮罩",{0:"候选 1",1:"候选 2",2:"候选 3"});
  const label=element(strip,"label"),slider=element(label,"input"),number=element(label,"b");
  Object.assign(slider,{type:"range",min:0,max:12,value:2});
  slider.setAttribute("aria-label","选区外扩像素");
  const back=button(strip,"撤回点",undo);
  button(strip,"重选",clear);
  const accept=button(strip,"采纳选区",take,"primary");
  const info=element(strip,"output");
  const help="单击目标或拖框 · 左键补选，右键排除 · 小配饰建议拖框 · 青色为预览";
  let on=false,start=null,end=null,box=null,points=[],crop=null,channels=null,mask=null,rev=0,req=null,pending=false;
  function sync(){
    number.textContent=" 外扩 "+slider.value+" px";
    accept.disabled=!mask;back.disabled=!points.length&&!box;
    choice.disabled=!channels;target.disabled=op.value==="remove";
  }
  function clear(){
    rev++;req?.abort();req=null;pending=false;box=start=end=crop=channels=mask=null;
    points=[];choice.value="0";polarity.value="add";info.textContent=help;sync();refresh();
  }
  function activate(flag){
    on=flag;strip.style.display=flag?"flex":"none";cv.style.cursor=flag?"crosshair":"";
    cv.style.height=flag?"min(57vh, max(280px, 100vh - 348px))":"";
    clear();
  }
  function update(){
    if(channels){
      mask=candidate(img,channels,+choice.value,crop,+slider.value);
      const a=mask.mask.getContext("2d").getImageData(0,0,mask.mask.width,mask.mask.height).data;
      let count=0;
      for(let i=3;i<a.length&&count<4;i+=4)if(a[i]>=128)count++;
      if(count<4)mask=null;
      info.textContent=mask?"青色为候选。点「局部」放大，补点或右键排除，再采纳。也可直接应用到节点。":"未选中有效区域，请切换候选或重新拖框。";
    }
    sync();refresh();
  }
  slider.oninput=choice.onchange=op.onchange=update;
  function take(){
    if(pending)throw Error("智能选区正在计算，请稍候。");
    if(!mask)throw Error("请先点选或框选目标，或点「重选」清除标记。");
    commit({kind:"智能",...mask,target:target.value,op:op.value});
    if(op.value==="replace")op.value="add";
    clear();info.textContent="选区已采纳。可继续点选、手动修边，最后点「应用到节点」。";
  }
  function undo(){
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
    info.textContent="正在本机识别轮廓… 首次加载需要一些时间。";sync();refresh();
    try{
      crop=region(w,h,box);
      const [x,y,cw,ch]=crop,view=preview(img,crop);
      const sx=view.width/cw,sy=view.height/ch;
      const coords=(a,b)=>[Math.min(view.width-1,Math.round((a-x)*sx)),Math.min(view.height-1,Math.round((b-y)*sy))];
      const hints={points:points.map(([a,b,z])=>[...coords(a,b),z]),box:box?[...coords(box[0],box[1]),...coords(box[2],box[3])]:null};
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
  return {
    activate,clear,undo,take,
    get active(){return on},
    get focus(){
      if(box)return region(w,h,box);
      if(mask)return mask;
    },
    get marked(){return !!(box||points.length)},
    get replace(){return on&&op.value==="replace"&&!!mask},
    start(p,e){
      if(p[0]<0||p[1]<0||p[0]>=w||p[1]>=h)return;
      start=clip(p);end=null;
      start.push(e.button===2||e.altKey||polarity.value==="remove"?0:1);
    },
    move(p){if(start)end=clip(p)},
    end(){
      if(!start)return;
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
      if(mask){g.globalAlpha=.7;g.drawImage(mask.mask,mask.x,mask.y)}
      g.globalAlpha=1;g.lineWidth=1.8/k;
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
