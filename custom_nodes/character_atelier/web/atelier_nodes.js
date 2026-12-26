import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { upgradeILCannyGuide } from "./il_canny.mjs?rev=1";
import { controls, bindGenerationCaption, bindImageMasks, restorePreviews } from "./controls.mjs?rev=20261226.2";
import { installPreviewCache } from "./last_result.mjs?rev=20261223";
import { normalizeSettings, settingsReadout } from "./sampling_settings.mjs?rev=20261222";
import { upgradePromptWiring, fitSkinControls, upgradeILSkinReference, upgradeStageComposite, installPasteReadout, syncPasteControls } from "./prompt_upgrade.mjs?skin=6";
import { installVersionGuard } from "./versions.mjs?rev=20261222.3";
import { syncInputImages } from "./handoff_inputs.mjs?rev=20261226.2";
import { installVersionSidebar } from "./version_sidebar.mjs?rev=20261226.2";

let ilCannyCFG;
let stageCompositeAvailable=false;
const ilTypes=new Set(["AtelierILSkinBrush","AtelierILSkinReference","AtelierILSkinComposite"]);
const pasteNode=name=>name==="AtelierStageComposite"||name==="AtelierILSkinComposite";
app.registerExtension({
  name: "CharacterAtelier.Native",
  beforeConfigureGraph(graph){
    upgradePromptWiring(graph);
    fitSkinControls(graph);
    if(stageCompositeAvailable)upgradeStageComposite(graph);
    if(!ilTypes.size)upgradeILSkinReference(graph);
    if(ilCannyCFG!==undefined)upgradeILCannyGuide(graph,ilCannyCFG);
  },
  loadedGraphNode(node){
    normalizeSettings(node);
  },
  refreshComboInNodes(){
    for(const n of (app.rootGraph||app.graph)?._nodes||[])normalizeSettings(n);
  },
  async afterConfigureGraph(){
    const graph=app.rootGraph||app.graph;
    if(stageCompositeAvailable)for(const n of graph._nodes)if(pasteNode(n.type))syncPasteControls(n);
    bindImageMasks(graph,api);
    bindGenerationCaption(graph,app,api);
    await syncInputImages(graph,api);
    restorePreviews(graph,app,api);
  },
  setup() {
    installPreviewCache(app,api);
    installVersionGuard(app,api);
    installVersionSidebar(app,api);
    // A link to an additional native workflow tab, only on explicit navigation.
    const choice = new URLSearchParams(location.search).get("atelier");
    const split=/^(skinGen|clothGen)-(IL|ANIMA)$/.test(choice);
    if (!split&&!["01", "xixi", "molotov", "folds", "layers", "redblue", "skinGen", "clothGen"].includes(choice)) return;
    setTimeout(async () => {
      try {
        let name = {xixi:"molotov",molotov:"molotov",redblue:"molotov · 红蓝分区 824f70c6",folds:"褶皱控制",layers:"半透明分层","01":"01_SDXL_Detail",skinGen:"skinGen",clothGen:"clothGen"}[choice];
        if(split)name=choice;
        const path = choice === "01" ? "Character_Atelier/" + name : name;
        let res = await api.getUserData("workflows/" + path + ".json");
        if(res.status===404&&choice==="xixi"){
          name="嘻嘻";res=await api.getUserData("workflows/嘻嘻.json");
        }
        if (!res.ok) throw Error("请从工作流侧栏打开 " + path);
        await app.loadGraphData(await res.json(), true, true, name);
      } catch (error) {
        alert(error.message);
      }
    }, 1500);
  },
  async beforeRegisterNodeDef(type, data) {
    if (!data.name.startsWith("Atelier")) return;
    if(data.name==="AtelierILCannyGuide")ilCannyCFG=data.input?.required?.轮廓CFG?.[1]?.default;
    ilTypes.delete(data.name);
    if(data.name==="AtelierStageComposite")stageCompositeAvailable=!!data.input?.optional?.回贴模式;
    const old = type.prototype.onNodeCreated;
    type.prototype.onNodeCreated = function (...args) {
      const result = old?.apply(this, args);
      controls(this, data.name, app, api);
      if(data.name==="AtelierSettings")settingsReadout(this,data,api,app);
      if(pasteNode(data.name)&&stageCompositeAvailable)installPasteReadout(this);
      return result;
    };
  }
});
