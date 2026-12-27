const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");

async function catalogPage(t){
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
    if(["/molotov_loras.js","/stage_loras.mjs","/lora_notes.mjs"].includes(url.pathname))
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
    window.api={async fetchApi(path,options){
      if(path.startsWith("/userdata/")){
        if(options.method==="POST")window.notes=options.body;
        return window.notes?new Response(window.notes):new Response(null,{status:404});
      }
      return Response.json({missing:[],items:[
        {name:"demo.safetensors",models:["WAI"],total:2},
        {name:"other.safetensors",models:["Anima"],total:3}
      ]});
    }};
    await import("/molotov_loras.js");
    await ext.afterConfigureGraph();
    window.toggle=model.widgets.find(w=>w.name==="LoRA 总开关");
    await model.widgets.find(w=>w.name==="本地 LoRA 库").callback();
  });
  return page;
}

test("the stage catalog selects rows directly and master bypass preserves their strengths",async t=>{
  const page=await catalogPage(t);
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

test("edit, search and clear notes without selecting files or changing the stack",async t=>{
  const page=await catalogPage(t);
  const edit=page.getByRole("button",{name:"备注 demo.safetensors"});
  const dialog=page.getByRole("dialog",{name:"LoRA 备注"});
  const name=dialog.getByLabel("备注名"),url=dialog.getByLabel("源下载地址");
  const save=dialog.getByRole("button",{name:"保存"});
  await edit.click();
  await name.fill("线稿 <b>细线</b>");
  await url.fill("javascript:alert(1)");
  await save.click();
  assert.match(await dialog.getByRole("alert").innerText(),/源下载地址/);
  await url.fill("https://example.org/models/1");
  await save.click();
  await page.getByRole("searchbox").fill("细线");
  await page.getByText("线稿 <b>细线</b>",{exact:true}).waitFor();
  assert.equal(await page.getByRole("link",{name:"打开来源"}).getAttribute("href"),"https://example.org/models/1");
  await edit.click();
  assert.equal(await name.inputValue(),"线稿 <b>细线</b>");
  await name.fill("");
  await url.fill("");
  await save.click();
  await page.getByText("没有匹配的文件").waitFor();
  assert.deepEqual(await page.evaluate(()=>[JSON.parse(notes).notes,stack.widgets.length,stack.mode]),[{},0,4]);
});

test("existing and new rows on a standalone loader use the current file without serializing notes",async t=>{
  const page=await catalogPage(t);
  await page.getByRole("button",{name:"关闭",exact:true}).click();
  await page.evaluate(()=>{
    window.LiteGraph={WIDGET_TEXT_COLOR:"#fff"};
    const ctx=document.createElement("canvas").getContext("2d");
    const loader={id:117,type:stack.type,widgets:[],addNewLoraWidget(lora){
      const row={
        value:{lora,on:false,strength:-.35,strengthTwo:.7},hitAreas:{lora:{}},
        draw(ctx){
          this.hitAreas.lora.bounds=[40,240];
          ctx.fillText(this.value.lora,40,10);
        }
      };
      this.widgets.push(row);
      return row;
    }};
    const existing=loader.addNewLoraWidget("demo.safetensors");
    ext.loadedGraphNode(loader);
    ext.nodeCreated(loader);
    const added=loader.addNewLoraWidget("other.safetensors");
    window.drawRow=row=>{
      const labels=[];
      ctx.fillText=text=>labels.push(text);
      row.draw(ctx,loader,405,0,20);
      return labels.filter(label=>label.trim());
    };
    window.testRows=[existing,added];
    drawRow(existing);
    existing.hitAreas.atelierNote.onClick();
  });
  await page.getByLabel("备注名").fill("线稿");
  await page.getByRole("button",{name:"保存"}).click();
  await page.getByRole("dialog",{name:"LoRA 备注"}).waitFor({state:"hidden"});
  const result=await page.evaluate(()=>{
    const [row,added]=testRows;
    const original=drawRow(row);
    const [x,width]=row.hitAreas.lora.bounds;
    const [left]=row.hitAreas.atelierNote.bounds;
    added.value.lora=row.value.lora;
    return [original,drawRow(added),x+width<left,row.value];
  });
  const label=["线稿 · demo.safetensors","备注"];
  assert.deepEqual(result,[label,label,true,{lora:"demo.safetensors",on:false,strength:-.35,strengthTwo:.7}]);
});
