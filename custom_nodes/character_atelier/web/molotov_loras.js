import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { powerLoader, stageModels, upgradeStageLoras } from "./stage_loras.mjs";

const panels = new WeakMap();
const rows = node => node.widgets.filter(w => w.name?.startsWith("lora_"));
const current = state => state.picker.value;
const active = () => app.rootGraph || app.graph;
const group = (state, item) => state.stage ? "#"+state.stage.id : item.models.includes(state.data.anima) ? "G3" : "G2";

function inspect(state) {
  if (state.pending) return state.pending;
  state.pending = (async () => {
    try {
      const url = "/character_atelier/loras" + (state.model.type === "AtelierAnimaModel" ? "?family=anima" : "");
      const res = await api.fetchApi(url, {cache:"no-store"});
      if (!res.ok) throw Error(res.status === 404 ? "请重启一次 ComfyUI 加载本地检查服务" : "检查失败，HTTP " + res.status);
      const data = await res.json();
      const changed = JSON.stringify(data) !== JSON.stringify(state.data) || !!state.error;
      state.data = data;
      state.error = "";
      return changed;
    } catch (e) {
      state.error = e.message;
      return true;
    } finally {
      state.pending = null;
      updateLabel(state);
    }
  })();
  return state.pending;
}

function entries(state) {
  const {data, stacks} = state;
  const source = new Map(data.items.map(item => [item.name, item]));
  const present = new Map();
  for (const [key, node] of Object.entries(stacks)) {
    for (const row of rows(node)) {
      const name = row.value.lora;
      if (!name) continue;
      present.set(name,key);
      if (!source.has(name)) source.set(name,{name, models:[], reason:"文件已移走，工作流仍保留该行"});
    }
  }
  return [...source.values()].map(item => {
    const key = group(state,item);
    const added = present.get(item.name);
    const wrong = added && added !== key && item.models.length;
    let reason = wrong ? "已放入 " + added + "，应改用 " + key : item.reason;
    if (state.stage && !reason && !item.models.includes(current(state)))
      reason = "当前底模不匹配，可用底模为 " + item.models.join("、");
    const tab = reason ? "未通过" : item.models.includes(current(state)) ? "当前可用" : "其他底模";
    return {...item, key, added, reason, tab};
  });
}

function updateLabel(state) {
  const all = state.data ? entries(state) : [];
  const available = all.filter(item => item.tab === "当前可用");
  const count = available.filter(item => !item.added).length;
  const warnings = all.filter(item => item.added && item.reason).length;
  const label = state.error ? "LoRA 库 · 检查服务未连接" :
      !state.data ? "LoRA 库 · 正在检查" :
      "LoRA 库 · 可用 " + available.length + " · 未加入 " + count + (warnings ? " · 异常 " + warnings : "");
  if (label !== state.button.label) {
    state.button.label = label;
    state.master.setDirtyCanvas(true,true);
  }
}

// Only move the stock rows below an expanding stack, never a user's custom layout.
function fit(state, node) {
  const height = Math.max(node.size[1],node.computeSize()[1]);
  node.setSize([node.size[0],height]);
  if (state.stage) return;
  const {graph, stacks:{G2,G3}} = state;
  if (G2.pos[0] !== 1183 || G2.pos[1] !== 1280 || G2.pos[0] !== G3.pos[0] || G2.pos[1] >= G3.pos[1]) return;
  const gates = [59,60,61,62,63].map(id => graph.getNodeById(id));
  if (!gates.every(g => g?.flags.collapsed) || gates[0].pos[1] <= G3.pos[1]) return;
  const groups = graph._groups || [];
  const g = groups.find(x => x.id === 7 && x.title.startsWith("G"));
  const i = groups.find(x => x.id === 9 && x.title.startsWith("I"));
  if (!g || !i) return;
  const gap = G2.pos[1] + G2.size[1] + 58 - G3.pos[1];
  if (gap > 0) G3.pos[1] += gap;
  const offset = Math.ceil(G3.pos[1] + G3.size[1] + 64 - gates[0].pos[1]);
  if (offset <= 0) return;
  for (const id of [59,60,61,62,63,10,11,12,13,14,15,16,34,31,40,41,42,43,44,45,46,47,48,49,50,51]) {
    const n = graph.getNodeById(id);
    if (n) n.pos[1] += offset;
  }
  g.size[1] += offset;
  i.pos[1] += offset;
}

function choose(state, item, onChoose) {
  if (active() !== state.graph) return;
  const node = state.stacks[item.key];
  const previous = new Set(rows(node));
  state.graph.beforeChange?.();
  try {
    if (onChoose) onChoose(item.name);
    else node.addNewLoraWidget(item.name);
    const added = rows(node).find(w => !previous.has(w));
    if (added) {
      added.value = {...added.value, on:false, strength:0.7,
        strengthTwo:node.properties["Show Strengths"] === "Separate Model & Clip" ? 0.7 : null};
      fit(state,node);
    }
  } finally {
    state.graph.afterChange?.();
    node.setDirtyCanvas(true,true);
    updateLabel(state);
  }
}

function el(parent, tag, text, cls) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (cls) element.className = cls;
  parent.append(element);
  return element;
}
function action(parent, text, fn) {
  const b = el(parent,"button",text);
  b.type = "button";
  b.onclick = fn;
  return b;
}

async function show(state, target, onChoose, fallback) {
  if (state.dialog?.open) return;
  await inspect(state);
  if (active() !== state.graph || state.dialog?.open) return;
  if (state.error) return fallback && !state.stage ? fallback() : alert(state.error);
  const dialog = state.dialog = el(document.body,"dialog",null,"atelier-loras");
  dialog.setAttribute("aria-label","本地 LoRA 库");
  dialog.onclose = () => {dialog.remove(); state.render = null};
  dialog.addEventListener("keydown",e => e.stopPropagation());
  const head = el(dialog,"header");
  el(head,"strong",target ? target + " · 选择 LoRA" : "本地 LoRA 库");
  const refresh = action(head,"重新检查",async () => {
    refresh.disabled = true;
    await inspect(state);
    refresh.disabled = false;
    render();
  });
  action(head,"关闭",() => dialog.close());
  const status = el(dialog,"p");
  status.setAttribute("role","status");
  const search = el(dialog,"input");
  search.type = "search";
  search.placeholder = "搜索文件名或子目录";
  search.setAttribute("aria-label",search.placeholder);
  const bar = el(dialog,"nav");
  const list = el(dialog,"section");
  el(dialog,"footer",state.stage
    ? "加入后请在 LoRA 节点打开行首开关并调整强度。切换底模会关闭不匹配的行。触发词请填在 04。"
    : "自动检查 models/loras 及其子目录。仅验证权重结构，实际效果取决于训练底模和提示词。新增行默认关闭。");
  let tab = target && !state.stage ? "分组可用" : "当前可用";
  function render() {
    const all = entries(state);
    const model = current(state);
    const tabs = state.stage ? ["当前可用","未通过"] :
      target ? ["分组可用","未通过"] : ["当前可用","其他底模","未通过"];
    const visible = name => all.filter(item => name === "分组可用"
      ? !item.reason && item.key === target && (target === "G3" || model === state.data.anima || item.models.includes(model))
      : name === item.tab);
    status.textContent = state.error || ("当前底模　" + model +
      (state.data.missing.length ? "　无法读取 " + state.data.missing.join("、") : ""));
    bar.replaceChildren();
    for (const name of tabs) {
      const button = action(bar,name+" · "+visible(name).length,() => {tab=name; render()});
      button.setAttribute("aria-pressed",String(name === tab));
    }
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const results = visible(tab).filter(item => item.name.toLowerCase().includes(query));
    results.sort((a,b) => Number(!!a.added)-Number(!!b.added));
    if (state.error || !results.length) el(list,"p",state.error || "没有匹配的文件");
    else for (const item of results) {
      const row = el(list,"article");
      const body = el(row,"div");
      el(body,"b",item.name);
      const models = item.models.length === 5 && item.key === "G2" ? "SDXL" : item.models.join("、");
      const prefix = state.stage ? "" : item.key+" · "+models+" · ";
      const info = el(body,"small",item.reason || (prefix+item.total+" 组权重匹配"));
      info.title = item.models.join("、");
      if (item.reason) row.className = "unavailable";
      else if (item.added) el(row,"span","已加入 "+item.key);
      else action(row,target ? "选择" : "加入 "+item.key,() => {
        choose(state,item,onChoose);
        if (target) dialog.close();
        else render();
      });
    }
  }
  search.oninput = render;
  state.render = render;
  render();
  dialog.showModal();
  search.focus();
}

function watchStageModel(state) {
  const {picker, stage} = state;
  const original = picker.callback;
  let last = current(state);
  function checkRows() {
    if (!state.data || state.error || current(state) !== last) return;
    const allowed = new Set(state.data.items.filter(i => i.models.includes(last)).map(i => i.name));
    for (const row of rows(stage)) {
      if (row.value.on && !allowed.has(row.value.lora)) row.value.on = false;
    }
    updateLabel(state);
    stage.setDirtyCanvas(true,true);
  }
  picker.callback = function(...args) {
    const result = original?.apply(this,args);
    if (last !== current(state)) {
      last = current(state);
      if (!state.data || state.error) inspect(state).then(checkRows);
      else checkRows();
    }
    return result;
  };
}

function attach(graph) {
  const model = graph?.getNodeById(9);
  const stage = stageModels.includes(model?.type) &&
    graph._nodes.find(n => n.type === powerLoader && n.properties?.atelierStageLoras);
  const master = stage ? model : graph?.getNodeById(56);
  if (!stage && (model?.type !== "AtelierModelLoader" || !master?.properties?.atelierLoraCatalog)) return;
  const picker = model.widgets.find(w => w.name === "底模" || w.name === "模型");
  if (!picker) return;
  const stacks = stage
    ? {["#"+stage.id]:stage}
    : {G2:graph.getNodeById(57), G3:graph.getNodeById(58)};
  if (!Object.values(stacks).every(n => n?.addNewLoraWidget && n.showLoraChooser)) return;
  const saved = panels.get(master);
  if (saved && master.widgets.includes(saved.button)) return saved;
  const state = {graph,master,model,stage,picker,stacks};
  state.button = master.addWidget("button","本地 LoRA 库",null,() => show(state),{serialize:false});
  state.button.serialize = false;
  panels.set(master,state);
  if (stage) watchStageModel(state);
  for (const [key,node] of Object.entries(stacks)) {
    const original = node.showLoraChooser.bind(node);
    node.showLoraChooser = (event,callback) => show(state,key,callback,() => original(event,callback));
  }
  updateLabel(state);
  return state;
}

async function scan() {
  const state = attach(active());
  if (!state) return;
  const changed = await inspect(state);
  if (changed) state.render?.();
}

app.registerExtension({
  name:"CharacterAtelier.MolotovLoras",
  beforeConfigureGraph(graph) {
    if (window.LiteGraph?.registered_node_types?.[powerLoader]) upgradeStageLoras(graph);
  },
  setup() {
    const style = el(document.head,"link");
    style.rel = "stylesheet";
    style.href = new URL("./molotov_loras.css",import.meta.url).href;
    setInterval(() => { if (!document.hidden) scan() },15000);
    window.addEventListener("focus",scan);
  },
  afterConfigureGraph:scan,
  refreshComboInNodes:scan
});
