// Keep private names and source URLs out of the workflow, prompt and model files.
const path = "/userdata/" + encodeURIComponent("character_atelier/lora-notes.json");
const key = file => file.replaceAll("\\", "/");

export function sourceUrl(value) {
  if (!/^https?:\/\//i.test(value)) return "";
  try {
    return new URL(value).href;
  } catch {
    return "";
  }
}

export function loraNotes(api, onChange) {
  let notes = new Map();
  let pending;

  async function read() {
    const res = await api.fetchApi(path,{cache:"no-store"});
    if (res.status === 404) return new Map();
    if (!res.ok) throw Error("读取 LoRA 备注失败，HTTP " + res.status);
    const data = await res.json().catch(() => null);
    if (data?.version !== 1 || !data.notes || typeof data.notes !== "object" || Array.isArray(data.notes) ||
        !Object.values(data.notes).every(n => typeof n?.name === "string" && typeof n.url === "string"))
      throw Error("LoRA 备注文件格式异常，已保留原文件。");
    return new Map(Object.entries(data.notes));
  }

  function update(next) {
    notes = next;
    onChange?.();
  }

  async function track(task) {
    pending = task;
    try { await task } finally { if (pending === task) pending = null }
  }

  function refresh() {
    return pending || track(read().then(update));
  }

  async function save(file, name, url) {
    name = name.trim();
    url = url.trim();
    if (url && !sourceUrl(url)) throw Error("源下载地址请填写完整的 http:// 或 https:// 链接。");
    // Merge with the latest user data, even when two workflow tabs edit different files.
    async function write() {
      const next = await read();
      if (name || url) next.set(key(file),{name,url});
      else next.delete(key(file));
      const res = await api.fetchApi(path+"?overwrite=true",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({version:1,notes:Object.fromEntries(next)})
      });
      if (!res.ok) throw Error("保存 LoRA 备注失败，HTTP " + res.status);
      update(next);
    }
    const locks = globalThis.navigator?.locks;
    return track((pending || Promise.resolve()).catch(() => {}).then(() =>
      locks ? locks.request(path,write) : write()));
  }

  return {get:file=>notes.get(key(file)),refresh,save};
}

function fitLabel(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  const chars = Array.from(text);
  let lo = 0, hi = chars.length;
  while (hi-lo > 1) {
    const mid = (lo+hi) >> 1;
    if (ctx.measureText(chars.slice(0,mid).join("")+"…").width <= width) lo = mid;
    else hi = mid;
  }
  return chars.slice(0,lo).join("")+"…";
}

// rgthree computes the filename area after laying out its toggle, info and strength controls.
// Reuse that area and its pointer dispatch, including after switching model/CLIP strength modes.
function decorate(row, notes, edit) {
  const areas = row?.hitAreas;
  if (!areas?.lora || areas.atelierNote || !row.draw) return;
  const button = areas.atelierNote = {
    bounds:[0,-1],
    onClick() { edit(row.value.lora); return true }
  };
  const draw = row.draw;
  // Only suppress the original text for drawing. Painting over it would leave ghost
  // letters on bypassed (translucent) nodes. Let rgthree update strengthTwo as usual.
  const values = new Proxy({},{
    get:(_,key) => key === "lora" ? " " : row.value[key],
    set:(_,key,value) => Reflect.set(row.value,key,value)
  });
  const view = new Proxy(row,{get:(target,key) => key === "value" ? values : target[key]});
  row.draw = function(ctx,node,width,y,height) {
    button.bounds = [0,-1];
    areas.lora.bounds = [0,0];
    const file = this.value?.lora;
    if (typeof file !== "string" || !file || file === "None") return draw.call(this,ctx,node,width,y,height);
    draw.call(view,ctx,node,width,y,height);
    const [x,space] = areas.lora.bounds;
    if (space <= 0) return;
    const note = notes.get(file);
    const label = note?.name ? note.name+" · "+file : file;
    const showButton = space >= 52;
    const end = x+space-(showButton ? 36 : 0);
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = LiteGraph.WIDGET_TEXT_COLOR;
    if (!this.value.on) ctx.globalAlpha = .5;
    ctx.fillText(fitLabel(ctx,label,end-x-4),x,y+height/2);
    ctx.restore();
    if (!showButton) return;
    areas.lora.bounds = [x,end-x-2];
    button.bounds = [end,36];
    ctx.save();
    ctx.globalAlpha = Math.max(ctx.globalAlpha,.65);
    ctx.textBaseline = "middle";
    ctx.fillStyle = note ? "#245b51" : "#364858";
    ctx.beginPath();
    ctx.roundRect(end,y+2,35,height-4,4);
    ctx.fill();
    ctx.fillStyle = note ? "#b5ffeb" : "#d4e8fa";
    ctx.font = '11px "Microsoft YaHei",sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("备注",end+17.5,y+height/2);
    ctx.restore();
  };
}

const installed = new WeakSet();
export function attachLoraNotes(node, notes, edit) {
  if (installed.has(node) || !node.addNewLoraWidget) return false;
  installed.add(node);
  for (const row of node.widgets || []) decorate(row,notes,edit);
  const add = node.addNewLoraWidget;
  node.addNewLoraWidget = function(...args) {
    const row = add.apply(this,args);
    decorate(row,notes,edit);
    return row;
  };
  return true;
}
