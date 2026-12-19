// Keep the inbox key stable across the workflow rename.
const workflows={folds:"褶皱控制",xixi:"molotov"};
const inbox=key=>"/userdata/"+encodeURIComponent("character_atelier/inbox/"+key+".json");
const ofType=(graph,type)=>graph?._nodes.find(n=>n.type===type);
const kind=graph=>ofType(graph,"AtelierFoldCanvas")?"folds":"xixi";
const labels={prompt:"提示词",sketch:"蒙版与草图",lineart:"Lineart Anime",softedge:"SoftEdge HED",warp:"局部变形"};

function getCrop(graph,widget){
  const brush=ofType(graph,"AtelierFoldCanvas")||ofType(graph,"AtelierBrush");
  if(!brush)return;
  const mode=widget(brush,"方案")?.value;
  if(mode==="白袖示例")return [1259,683,146,246];
  if(mode==="自己画选区"){
    try{return JSON.parse(widget(brush,"笔迹").value).box}catch{return}
  }
}

export function seedControls(node,btn,onResult,value,set){
  let last;
  onResult(d=>last=d.seeds?.[0]);
  const use=text=>{set(node,"种子列表",text);set(node,"模式","使用手填列表")};
  btn("按目标数量随机填入",()=>{
    const amount=Math.max(1,Math.min(16,Math.floor(value(node,"目标数量"))));
    const numbers=new Set();
    while(numbers.size<amount){
      const [x,y,z]=crypto.getRandomValues(new Uint16Array(3));
      numbers.add(x*4294967296+y*65536+z);
    }
    use([...numbers].join(", "));
  });
  btn("固定上次运行的种子",()=>{
    if(!last)throw Error("请先运行一次，再固定本次种子。");
    use(last);
  });
}

function setInput(graph,name){
  const brush=graph.nodes.find(n=>["AtelierFoldCanvas","AtelierBrush"].includes(n.type));
  const input=brush?.inputs.find(i=>i.name==="原图");
  const link=graph.links.find(l=>l[0]===input?.link);
  const load=graph.nodes.find(n=>n.id===link?.[1]);
  if(load?.type!=="LoadImage")throw Error("目标的原图没有连接到加载图像节点。");
  load.widgets_values[0]=name;
  brush.widgets_values=["自己画选区",""];
  brush.properties.restoreImageMask=true;
  graph.id=crypto.randomUUID();
}

export function exchangeControls({node,app,api,btn,onResult,element,button,panel,fileURL,widget,set,source}){
  let images=[];
  onResult(data=>images=data.images||[]);
  const view=im=>fileURL(api,im.filename,im.type,im.subfolder);
  async function send(im,dest,open){
    if(!im||!["output","temp"].includes(im.type))throw Error("请先选择本次运行生成的成品。");
    let graph=open?await api.getUserData("workflows/"+workflows[dest]+".json"):null;
    if(graph?.status===404&&dest==="xixi")graph=await api.getUserData("workflows/嘻嘻.json");
    if(open&&!graph.ok)throw Error("找不到目标工作流，请在工作流根目录保留 "+workflows[dest]+".json");
    const src=await fetch(view(im));if(!src.ok)throw Error("找不到选中的成品，请重新运行。");
    const form=new FormData(),file="Atelier_"+crypto.randomUUID()+".png";
    form.append("image",await src.blob(),file);form.append("type","input");
    const upload=await api.fetchApi("/upload/image",{method:"POST",body:form});
    if(!upload.ok)throw Error("复制到输入目录失败。");
    const {name}=await upload.json();
    if(!/^Atelier_[0-9a-f-]+\.png$/i.test(name))throw Error("输入文件名非预期，请在输入目录检查。");
    const saved=await api.fetchApi(inbox(dest),{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({name,from:im.filename,time:Date.now()})});
    if(!saved.ok)throw Error("文件已复制，但未能保存接收记录。");
    if(open){
      const target=await graph.json();
      setInput(target,name);
      await app.loadGraphData(target,true,true,workflows[dest]+" · 接力 "+name.slice(8,16));
    }
    return name;
  }
  btn("选成品 · 发送 / 跳转",()=>{
    if(!images.length)throw Error("请先运行工作流生成图片。");
    const {d,bar,cv,foot,msg}=panel("选择一张成品 · 发送到另一份工作流");
    cv.remove();d.style.width="min(96vw,1160px)";
    element(d,"style",".ca-transfer{display:grid;grid-template-columns:repeat(auto-fit,minmax(192px,1fr));gap:9px;max-height:61vh;overflow:auto}.ca-transfer button{min-width:0;text-align:left}.ca-transfer img{width:100%;height:200px;object-fit:contain;background:#393f48}.ca-transfer small{display:block;overflow-wrap:anywhere;color:#c0d0e1}.ca-transfer button.active{outline:2px solid #63dbb1}");
    const grid=element(d,"div");grid.className="ca-transfer";d.append(foot);
    const dest=element(bar,"select");dest.setAttribute("aria-label","发送到");
    for(const [key,title] of Object.entries(workflows))dest.add(new Option("发送到 "+title,key));
    dest.value=kind(node.graph)==="folds"?"xixi":"folds";
    const box=getCrop(node.graph,widget);
    if(box){
      const toggle=button(bar,"查看整图",()=>{
        const full=grid.classList.toggle("full");
        toggle.textContent=full?"放大局部":"查看整图";
      });
      element(d,"style",".ca-transfer:not(.full) img{display:none}.ca-transfer.full canvas{display:none}.ca-transfer canvas{height:215px;object-fit:contain;width:100%}.ca-transfer b{color:#aceddc;font-size:13px}");
    }
    element(bar,"span","复制完整 PNG。打开时新建接力副本，请在 02 选择新范围。");
    let selected;
    const choose=(im,i)=>{
      selected=im;
      [...grid.children].forEach((b,j)=>b.classList.toggle("active",i===j));
      msg.textContent="已选第 "+(i+1)+" 张 · "+im.filename;
    };
    images.forEach((im,i)=>{
      const b=button(grid,"",()=>choose(im,i));
      const img=element(b,"img");img.alt="第 "+(i+1)+" 张";
      if(box){
        const [x,y,w,h]=box;
        const cv=element(b,"canvas");cv.width=cv.height=400;
        img.onload=()=>{
          const side=Math.max(w,h);
          cv.getContext("2d").drawImage(img,x+(w-side)/2,y+(h-side)/2,side,side,0,0,400,400);
        };
        img.onerror=()=>{cv.style.display="none";img.style.display="block"};
      }
      img.src=view(im);
      const id=im.filename.match(/_(prompt|sketch|lineart|softedge|warp)_(\d+)_\d+_?\.png$/);
      if(id){
        element(b,"b",labels[id[1]]);
        element(b,"small","Seed  "+id[2]);b.title=im.filename;
      }else element(b,"small",im.filename);
    });
    choose(images[0],0);
    async function submit(open){
      for(const b of foot.querySelectorAll("button"))b.disabled=true;
      try{
        const key=dest.value;
        await send(selected,key,open);
        if(open)d.close();
        else msg.textContent="已传给「"+workflows[key]+"」。在其保存节点点「接收上次传图」。";
      }finally{for(const b of foot.querySelectorAll("button"))b.disabled=false}
    }
    button(foot,"只发送",()=>submit(false));button(foot,"发送并打开副本",()=>submit(true),"primary");
  });
  btn("接收上次传图",async()=>{
    const brush=ofType(node.graph,"AtelierFoldCanvas")||ofType(node.graph,"AtelierBrush");
    if(!brush)throw Error("接收需要当前工作流包含立绘选区节点。");
    const response=await api.fetchApi(inbox(kind(node.graph)),{cache:"no-store"});
    if(!response.ok)throw Error("尚未收到图片。请先在另一份工作流选一张成品并发送。");
    const {name,from}=await response.json();
    if(!/^Atelier_[0-9a-f-]+\.png$/i.test(name)||!(await fetch(fileURL(api,name))).ok)
      throw Error("找不到上次发送的图片，请重新发送。");
    const input=source(brush),w=widget(input,"image");
    if(!w)throw Error("请将原图连接到加载图像节点。");
    if(w.value===name){alert("已是这张图。");return}
    if(!confirm("接收 "+from+"？将替换当前输入并切换到对应选区，原文件保留。"))return;
    const opts=w.options.values;if(Array.isArray(opts)&&!opts.includes(name))opts.push(name);
    set(brush,"笔迹","");set(brush,"方案","自己画选区");set(input,"image",name);
    images=[];node.caOutput=null;
  });
}
