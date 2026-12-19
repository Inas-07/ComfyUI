import {workflows,openLibrary,service} from "./versions.mjs";
import {registerInputImage} from "./handoff_inputs.mjs";
const inbox=key=>"/userdata/"+encodeURIComponent("character_atelier/inbox/"+key+".json");
const ofType=(graph,type)=>graph?._nodes.find(n=>n.type===type);
const kind=graph=>ofType(graph,"AtelierFoldCanvas")?"folds":"xixi";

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


// Sidebar and save nodes share one handoff path, even on an empty canvas.
export function showVersions(app,api,{node,preferred,historyFirst=false}={}){
  async function send(row,index,dest,open){
    let graph=open?await api.getUserData("workflows/"+workflows[dest]+".json"):null;
    if(graph?.status===404&&dest==="xixi")graph=await api.getUserData("workflows/嘻嘻.json");
    if(open&&!graph.ok)throw Error("找不到目标工作流，请在工作流根目录保留 "+workflows[dest]+".json");
    const name=await service(api,"transfer",{id:row.id,index});
    const saved=await api.fetchApi(inbox(dest),{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({name,from:row.images[index].name,version:row.id,index,time:Date.now()})});
    if(!saved.ok)throw Error("文件已复制，但未能保存接收记录。");
    if(open){
      const target=await graph.json();
      setInput(target,name);
      await app.loadGraphData(target,true,true,workflows[dest]+" · 续修 "+name.slice(8,16));
    }
  }
  return openLibrary({node,app,api,send,preferred,historyFirst});
}

export function exchangeControls({node,app,api,btn,onResult,fileURL,widget,set,source}){
  onResult(data=>{node.caRun=data.atelier_run?.[0]});
  btn("图像版本树 · 回看与续修",()=>showVersions(app,api,{node,historyFirst:true}));
  btn("选成品 · 留档 / 发送",()=>showVersions(app,api,{node,preferred:node.caRun}));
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
    registerInputImage(w,name);
    set(brush,"笔迹","");set(brush,"方案","自己画选区");set(input,"image",name);
    node.caRun=null;node.caOutput=null;
  });
}
