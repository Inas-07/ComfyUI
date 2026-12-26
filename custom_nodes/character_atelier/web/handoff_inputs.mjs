export const stageBrushTypes=["AtelierBrush","AtelierAdapterBrush","AtelierILSkinBrush"];
export const brushTypes=[...stageBrushTypes,"AtelierFoldCanvas","AtelierLayerBrush"];
export const keepAlpha="保留原图 Alpha";

// ComfyUI checks media against the combo at graph load, before a prompt is
// submitted. A new continuation file can be newer than that combo's options.
function choices(widget){
  const source=widget.options?.values;
  const values=typeof source==="function"?source(widget):source;
  return Array.isArray(values)?values:Object.keys(values||{});
}

// Call only for a confirmed upload, received image, or backend-listed file.
export function registerInputImage(widget,name){
  if(!widget?.options||!name)return;
  const values=choices(widget);
  if(!values.includes(name))widget.options.values=[...values,name];
}

export async function syncInputImages(graph,api){
  const nodes=graph?._nodes||[];
  if(!nodes.some(n=>brushTypes.includes(n.type)||["AtelierSave","AtelierExchange","AtelierLayerSave"].includes(n.type)))return;
  const missing=[];
  for(const n of nodes){
    if(n.type!=="LoadImage")continue;
    const widget=n.widgets?.find(w=>w.name==="image");
    const name=widget?.value;
    if(typeof name==="string"&&name&&!choices(widget).includes(name))missing.push({widget,name});
  }
  if(!missing.length)return;
  try{
    const res=await api.fetchApi("/object_info/LoadImage",{cache:"no-store"});
    if(!res.ok)throw Error("HTTP "+res.status);
    const spec=(await res.json()).LoadImage?.input?.required?.image;
    const files=Array.isArray(spec?.[0])?spec[0]:spec?.[1]?.options;
    if(!Array.isArray(files))throw Error("无法读取加载图像节点的图片列表");
    for(const {widget,name} of missing){
      if(widget.value===name&&files.includes(name))registerInputImage(widget,name);
    }
  }catch(error){
    // Leave the native missing-input checks intact on failure.
    console.warn("立绘续修 · 同步输入图片失败",error.message);
  }
}
