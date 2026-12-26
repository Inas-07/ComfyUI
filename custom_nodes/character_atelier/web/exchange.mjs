import {stageWorkflow,openLibrary,service,workflowKind,stageOf} from "./versions.mjs?rev=20261222.3";
import {brushTypes,keepAlpha,registerInputImage} from "./handoff_inputs.mjs?rev=20261226.2";
import {drawingScheme} from "./mask_store.mjs?rev=20261222";
const inbox=key=>"/userdata/"+encodeURIComponent("character_atelier/inbox/"+key+".json");
const ofType=(graph,type)=>graph?._nodes.find(n=>n.type===type);

export async function transferResult(api,row,index,dest){
  const targetStage=row.stage?dest:undefined;
  const transfer=await service(api,"transfer",{id:row.id,index,targetStage,
    carrySkin:row.stage==="skinGen"&&dest==="clothGen"});
  if(!targetStage)return {name:transfer};
  if(!transfer?.record?.m||transfer.record.id!==transfer.name)
    throw Error("没有收到所选版本的蒙版，已保留当前画布。请检查服务是否已更新。");
  return transfer;
}

// Apply the selection before the image callback can restore older per-file masks.
export function receiveResult(node,brush,carry,{widget,set,source}){
  const {name,record,edges,scope,fromKind}=carry;
  const stage=ofType(node.graph,"AtelierClothStage")||ofType(node.graph,"AtelierSkinStage");
  const input=source(brush),image=widget(input,"image");
  if(!image)throw Error("请将原图连接到加载图像节点。");
  registerInputImage(image,name);
  set(brush,"方案",stage?"红蓝分区":drawingScheme(widget(brush,"方案")?.value));
  set(brush,"笔迹",stage&&record?JSON.stringify(record):"");
  if(brush.type==="AtelierAdapterBrush"&&typeof carry.protectGreen==="boolean")
    set(brush,"保护绿色",carry.protectGreen);
  if(brush.type==="AtelierILSkinBrush"&&typeof carry.protectGreen==="boolean")
    set(ofType(node.graph,"AtelierILSkinComposite"),"保护绿色",carry.protectGreen);
  if(stage)set(stage,"手绘边缘",edges?JSON.stringify(edges):"");
  if(stage?.type==="AtelierClothStage"&&record)set(stage,"衣物范围",scope||"仅红蓝交叠");
  set(input,"image",name);
  if(fromKind==="layers")set(ofType(node.graph,"AtelierExtractLayer"),"提取方式",keepAlpha);
  node.caRun=null;node.caOutput=null;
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

export function setInput(graph,name,fromKind,carry={}){
  const brush=graph.nodes.find(n=>brushTypes.includes(n.type));
  const input=brush?.inputs.find(i=>i.name==="原图");
  const link=graph.links.find(l=>l[0]===input?.link);
  const load=graph.nodes.find(n=>n.id===link?.[1]);
  if(load?.type!=="LoadImage")throw Error("目标的原图没有连接到加载图像节点。");
  load.widgets_values[0]=name;
  const stage=graph.nodes.find(n=>["AtelierSkinStage","AtelierClothStage"].includes(n.type));
  const protect=carry.protectGreen??brush.widgets_values?.[2]??false;
  brush.widgets_values=[stage?"红蓝分区":drawingScheme(brush.widgets_values?.[0]),carry.record?JSON.stringify(carry.record):""];
  if(brush.type==="AtelierAdapterBrush")brush.widgets_values.push(protect);
  const paste=graph.nodes.find(n=>n.type==="AtelierILSkinComposite");
  if(paste&&typeof carry.protectGreen==="boolean")paste.widgets_values[6]=carry.protectGreen;
  if(stage){
    stage.widgets_values[stage.widgets_values.length-1]=carry.edges?JSON.stringify(carry.edges):"";
    if(carry.record&&stage.type==="AtelierClothStage")stage.widgets_values[0]=carry.scope||"仅红蓝交叠";
  }
  (brush.properties??={}).restoreImageMask=true;
  const extract=graph.nodes.find(n=>n.type==="AtelierExtractLayer");
  if(extract&&fromKind==="layers")extract.widgets_values[0]=keepAlpha;
  graph.id=crypto.randomUUID();
}


// Sidebar and save nodes share one handoff path, even on an empty canvas.
export function showVersions(app,api,{node,preferred,historyFirst=false}={}){
  async function send(row,index,dest,open){
    let target;
    const template=stageWorkflow(row,dest);
    if(open&&row.stage===dest&&row.graph){
      target=await service(api,"restore",{id:row.id});
    }else if(open){
      let graph=await api.getUserData("workflows/"+template+".json");
      if(graph.status===404&&dest==="xixi")graph=await api.getUserData("workflows/嘻嘻.json");
      if(!graph.ok)throw Error("找不到目标工作流，请在工作流根目录保留 "+template+".json");
      target=await graph.json();
    }
    const carry=await transferResult(api,row,index,dest);
    const {name}=carry;
    const saved=await api.fetchApi(inbox(dest),{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...carry,from:row.images[index].name,fromKind:row.kind,version:row.id,index,time:Date.now()})});
    if(!saved.ok)throw Error("文件已复制，但未能保存接收记录。");
    if(open){
      setInput(target,name,row.kind,carry);
      await app.loadGraphData(target,true,true,template+" · 续修 "+name.slice(8,16));
    }
  }
  return openLibrary({node,app,api,send,preferred,historyFirst});
}

export function exchangeControls({node,app,api,btn,onResult,fileURL,widget,set,source}){
  onResult(data=>{node.caRun=data.atelier_run?.[0]});
  btn("图像版本树 · 回看与续修",()=>showVersions(app,api,{node,historyFirst:true}));
  btn("选成品 · 留档 / 发送",()=>showVersions(app,api,{node,preferred:node.caRun}));
  btn("接收上次传图",async()=>{
    const brush=node.graph?._nodes.find(n=>brushTypes.includes(n.type));
    if(!brush)throw Error("接收需要当前工作流包含立绘选区节点。");
    const response=await api.fetchApi(inbox(stageOf(node)||workflowKind(node)),{cache:"no-store"});
    if(!response.ok)throw Error("尚未收到图片。请先在另一份工作流选一张成品并发送。");
    const carry=await response.json(),{name,from}=carry;
    if(!/^Atelier_[0-9a-f-]+\.png$/i.test(name)||!(await fetch(fileURL(api,name))).ok)
      throw Error("找不到上次发送的图片，请重新发送。");
    const input=source(brush),w=widget(input,"image");
    if(!w)throw Error("请将原图连接到加载图像节点。");
    if(w.value===name){alert("已是这张图。");return}
    if(!confirm("接收 "+from+"？将替换当前输入并切换到对应选区，原文件保留。"))return;
    receiveResult(node,brush,carry,{widget,set,source});
  });
}
