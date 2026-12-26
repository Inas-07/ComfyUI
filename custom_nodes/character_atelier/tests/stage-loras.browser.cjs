const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");

test("the stage catalog selects rows directly and master bypass preserves their strengths",async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><body></body>"});
    if(url.pathname.startsWith("/scripts/")){
      const key=path.basename(url.pathname,".js");
      return route.fulfill({contentType:"text/javascript",body:`export const ${key}=window.${key};`});
    }
    if(["/molotov_loras.js","/stage_loras.mjs"].includes(url.pathname))
      return route.fulfill({contentType:"text/javascript",path:path.resolve(__dirname,"../web",url.pathname.slice(1))});
    return route.abort();
  });
  await page.goto("http://localhost/");
  await page.evaluate(async()=>{
    const picker={name:"模型",value:"WAI"};
    window.model={type:"AtelierStageModel",widgets:[picker],setDirtyCanvas(){},computeSize:()=>[405,166],
      size:[405,146],setSize(size){this.size=size},addWidget(type,name,value,callback){
        const w={name,value,callback};this.widgets.push(w);return w;
      }};
    window.stack={id:84,type:"Power Lora Loader (rgthree)",mode:4,properties:{atelierStageLoras:true},
      widgets:[],showLoraChooser(){},setDirtyCanvas(){},size:[405,192],computeSize(){return this.size},setSize(){},
      addNewLoraWidget(lora){this.widgets.push({name:"lora_"+this.widgets.length,value:{lora}})}};
    window.app={graph:{_nodes:[model,stack],getNodeById:id=>id===9?model:stack},
      registerExtension(ext){window.ext=ext}};
    window.api={fetchApi:async()=>Response.json({missing:[],items:[
      {name:"demo.safetensors",models:["WAI"],total:2},
      {name:"other.safetensors",models:["Anima"],total:3}
    ]})};
    await import("/molotov_loras.js");
    await ext.afterConfigureGraph();
    window.toggle=model.widgets.find(w=>w.name==="LoRA 总开关");
    await model.widgets.find(w=>w.name==="本地 LoRA 库").callback();
  });
  const master=page.getByRole("switch",{name:"LoRA 总开关"});
  const file=page.getByRole("switch",{name:"demo.safetensors"});
  assert.equal(await page.getByRole("switch").count(),2);
  assert.equal(await master.getAttribute("aria-checked"),"false");
  await file.click();
  assert.deepEqual(await page.evaluate(()=>[stack.mode,stack.widgets[0].value.on]),[4,true]);
  await master.click();
  assert.deepEqual(await page.evaluate(()=>[stack.mode,toggle.value]),[0,true]);
  await page.evaluate(()=>{stack.widgets[0].value.strength=-.35});
  await file.click();
  await file.click();
  await master.click();
  assert.deepEqual(await page.evaluate(()=>[stack.mode,toggle.value,stack.widgets.length]),[4,false,1]);
  await page.getByRole("button",{name:"关闭",exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>{
    toggle.callback(true);
    const {on,strength}=stack.widgets[0].value;
    return [stack.mode,on,strength];
  }),[0,true,-.35]);
});
