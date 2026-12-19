import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { controls, bindImageMasks } from "./controls.mjs?prompts=3";
import { normalizeSettings, settingsReadout } from "./sampling_settings.mjs";
import { upgradePromptWiring } from "./prompt_upgrade.mjs";
import { installVersionGuard } from "./versions.mjs";
import { syncInputImages } from "./handoff_inputs.mjs";
import { installVersionSidebar } from "./version_sidebar.mjs";

app.registerExtension({
  name: "CharacterAtelier.Native",
  beforeConfigureGraph(graph){upgradePromptWiring(graph)},
  loadedGraphNode(node){
    normalizeSettings(node);
  },
  refreshComboInNodes(){
    for(const n of (app.rootGraph||app.graph)?._nodes||[])normalizeSettings(n);
  },
  async afterConfigureGraph(){
    const graph=app.rootGraph||app.graph;
    bindImageMasks(graph,api);
    await syncInputImages(graph,api);
  },
  setup() {
    installVersionGuard(app,api);
    installVersionSidebar(app,api);
    // A link to an additional native workflow tab, only on explicit navigation.
    const choice = new URLSearchParams(location.search).get("atelier");
    if (!["01", "xixi", "molotov", "folds"].includes(choice)) return;
    setTimeout(async () => {
      try {
        let name = {xixi:"molotov",molotov:"molotov",folds:"褶皱控制","01":"01_SDXL_Detail"}[choice];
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
    const old = type.prototype.onNodeCreated;
    type.prototype.onNodeCreated = function (...args) {
      const result = old?.apply(this, args);
      controls(this, data.name, app, api);
      if(data.name==="AtelierSettings")settingsReadout(this,data,api,app);
      return result;
    };
  }
});
