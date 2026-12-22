// Keep private masks in ComfyUI user data. A filename alone is unsafe when
// an upload replaces an existing image. Identical files share one record.
const pending=new Map();
export const splitScheme="红蓝分区";
export const drawingScheme=scheme=>scheme===splitScheme?splitScheme:"自己画选区";
export const drawingScope=(scheme,scope)=>scheme===splitScheme?"red_blue_masks":scope;

export async function maskStore(api,id,folds=false,scope="masks"){
  if(!id)throw Error("请先选择立绘。");
  if(!globalThis.crypto?.subtle)throw Error("请用本机地址或 HTTPS 打开 ComfyUI 以保存蒙版。");
  const r=await api.fetchApi("/view?"+new URLSearchParams({filename:id,type:"input"}),{cache:"no-store"});
  if(!r.ok)throw Error("无法读取本图，未更改已保存的蒙版。");
  const hash=await crypto.subtle.digest("SHA-256",await r.arrayBuffer());
  const key=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
  const dir=folds?"fold_masks":scope;
  const path=draft=>"/userdata/"+encodeURIComponent("character_atelier/"+dir+"/"+key+(draft?".draft":"")+".json");
  async function read(draft=false){
    await pending.get(key);
    const res=await api.fetchApi(path(draft),{cache:"no-store"});
    if(res.status===404)return null;
    if(!res.ok)throw Error("读取本图蒙版失败。");
    const data=await res.json();
    if(data.version!==1||data.key!==key||!Number.isFinite(data.savedAt)||typeof data.record?.m!=="string"||
       !data.record.m||!Array.isArray(data.record.box)||data.record.box.length!==4||!data.record.box.every(Number.isFinite)){
      throw Error("本图蒙版记录不完整，已保留当前选区。");
    }
    return {...data.record,id,key,savedAt:data.savedAt};
  }
  async function save(record,draft=false){
    const savedAt=Date.now(),body=JSON.stringify({version:1,key,savedAt,record});
    const prior=pending.get(key);
    const write=(async()=>{
      if(prior)await prior.catch(()=>{});
      const response=await api.fetchApi(path(draft)+"?overwrite=true",{
        method:"POST",headers:{"Content-Type":"application/json"},body
      });
      if(!response.ok)throw Error("蒙版保存失败，请检查用户目录和剩余磁盘空间。");
      return {...record,key,savedAt};
    })();
    pending.set(key,write);
    try{return await write}finally{if(pending.get(key)===write)pending.delete(key)}
  }
  return {key,save,read};
}

export async function restoreMask(node,api,source,value,set,manual=false,switched=false,syncPalette,scope="masks"){
  const id=value(source(node),"image");
  if(!id)return;
  const original=value(node,"笔迹"),scheme=value(node,"方案");
  if(!manual&&scheme==="使用右键蒙版")return;
  if(!manual&&!switched&&scheme!==drawingScheme(scheme)&&!node.properties.restoreImageMask)return;
  const embedded=original&&JSON.parse(original);
  const store=await maskStore(api,id,node.type==="AtelierFoldCanvas",drawingScope(scheme,scope));
  const matches=embedded&&(embedded.key?embedded.key===store.key:embedded.id===id);
  // Preserve intentionally saved workflow snapshots. Switching images or using
  // the restore button explicitly loads the latest per-image version.
  if(!manual&&!switched&&matches&&embedded.id===id)return;
  const applied=await store.read();
  const draft=manual?await store.read(true):null;
  if(id!==value(source(node),"image")||original!==value(node,"笔迹")||scheme!==value(node,"方案"))return;
  let selected=applied;
  if(manual&&draft&&draft.savedAt>(applied?.savedAt||0)){
    if(confirm("有较新的编辑草稿。确定恢复草稿，取消则使用上次应用的蒙版。"))selected=draft;
  }
  if(!selected){
    if(manual)throw Error("没有找到这张原图的已应用蒙版。");
    if(matches){
      if(embedded.id!==id)set(node,"笔迹",JSON.stringify({...embedded,id}));
      return;
    }
    if(switched||embedded&&!matches){
      set(node,"笔迹","");set(node,"方案",drawingScheme(scheme));
    }
    return;
  }
  set(node,"笔迹",JSON.stringify(selected));set(node,"方案",drawingScheme(scheme));
  syncPalette?.(node,selected);
  if(manual)alert(selected===draft?"已恢复草稿。确认后在画笔窗口点「应用到节点」。":"已恢复本图的蒙版和草图。");
}
