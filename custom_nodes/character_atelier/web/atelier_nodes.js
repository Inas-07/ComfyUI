import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { controls, bindImageMasks } from "./controls.mjs";

app.registerExtension({
  name: "CharacterAtelier.Native",
  afterConfigureGraph(){
    bindImageMasks(app.graph,api);
  },
  setup() {
    // A link to an additional native workflow tab, only on explicit navigation.
    const choice = new URLSearchParams(location.search).get("atelier");
    if (!["01", "xixi", "folds"].includes(choice)) return;
    setTimeout(async () => {
      try {
        const name = {xixi:"嘻嘻",folds:"褶皱控制","01":"01_SDXL_Detail"}[choice];
        const path = choice === "01" ? "Character_Atelier/" + name : name;
        const res = await api.getUserData("workflows/" + path + ".json");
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
      return result;
    };
  }
});
