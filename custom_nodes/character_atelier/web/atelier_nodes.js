import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { controls } from "./controls.mjs";

app.registerExtension({
  name: "CharacterAtelier.Native",
  setup() {
    // A link to an additional native workflow tab, only on explicit navigation.
    if (new URLSearchParams(location.search).get("atelier") !== "01") return;
    setTimeout(async () => {
      try {
        const name = "01_SDXL_Detail";
        const res = await api.getUserData("workflows/Character_Atelier/" + name + ".json");
        if (!res.ok) throw Error("请从工作流侧栏打开 Character_Atelier / " + name);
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
