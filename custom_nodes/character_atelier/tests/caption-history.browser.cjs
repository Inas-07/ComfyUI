// Run with node --test tests/caption-history.browser.cjs and Playwright on NODE_PATH.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");
const asset=name=>path.resolve(__dirname,"../web",name);

test("a generated crop can add selected terms to either prompt without changing the caption profile",async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1350,height:880}});
  page.setDefaultTimeout(5000);
  const errors=[],requests=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("dialog",async d=>{errors.push(d.message());await d.dismiss()});
  await page.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><body></body>"});
    if(/^\/[\w-]+\.mjs$/.test(url.pathname))
      return route.fulfill({path:asset(url.pathname.slice(1)),contentType:"text/javascript"});
    if(url.pathname==="/character_atelier/describe/v2"){
      const body=req.postDataBuffer();
      requests.push({size:[body.readUInt32BE(16),body.readUInt32BE(20)],
        settings:JSON.parse(Buffer.from(req.headers()["x-atelier-options"],"base64").toString())});
      return route.fulfill({json:{text:"black fabric, soft folds, light skin, Black_fabric"}});
    }
    if(url.pathname==="/view")return route.fulfill({path:asset("soft.png")});
    return route.abort();
  });
  await page.goto("http://localhost/");
  await page.evaluate(async()=>{
    const {controls,bindGenerationCaption}=await import("./controls.mjs");
    const img=await (await fetch("/view")).blob(),reader=new FileReader();
    const url=await new Promise(resolve=>{reader.onload=()=>resolve(reader.result);reader.readAsDataURL(img)});
    const graph={id:"w",change(){}};
    const api={user:"test",fetchApi:async(path,options)=>{
      if(path==="/character_atelier/versions")return Response.json({versions:[],pending:[
        {workflowId:"w",id:"run",kind:"xixi",primary:"1",inputs:[{node:"1",name:"input.png"}],images:[{name:"out.png"}]}]});
      if(path.startsWith("/jobs?"))return Response.json({jobs:[]});
      if(path.startsWith("/userdata/"))return Response.json({workflowId:"w",run:"run",save:20,
        items:{47:{type:"PreviewImage",images:[url]}}});
      return fetch(path,options);
    }};
    const addWidget=function(_,name,value,callback){const w={name,value,callback};this.widgets.push(w);return w};
    const input={widgets:[{name:"image",value:"input.png"}]};
    const brush={type:"AtelierAdapterBrush",inputs:[{name:"原图"}],getInputNode:()=>input};
    const prompt={type:"AtelierPrompt",id:5,graph,properties:{atelierCaption:{engine:"pixai"}},addWidget,
      setDirtyCanvas(){},widgets:[{name:"目标描述",value:"warm light"},{name:"额外排除",value:"seams"}]};
    const preview={type:"PreviewImage",id:47,graph,inputs:[{name:"images",link:2}],widgets:[],addWidget};
    const restore={type:"AtelierRestore",id:17,inputs:[{name:"局部",link:1}],
      getInputNode:()=>({outputs:[{links:[1,2]}]})};
    graph._nodes=[brush,prompt,preview,restore,{type:"AtelierSave",graph,id:20,caRun:"run"},{type:"AtelierSkinStage"}];
    controls(prompt,prompt.type,{},api);
    bindGenerationCaption(graph,{},api);
    bindGenerationCaption(graph,{},api);
    window.openCrop=()=>preview.widgets[0].callback();
    window.fields=()=>[...prompt.widgets.slice(0,2).map(w=>w.value),prompt.properties,preview.widgets.length];
  });
  const dialog=page.locator("dialog[open]");
  const click=name=>dialog.getByRole("button",{name,exact:true}).click();
  const answer=dialog.getByLabel("反推结果"),chips=dialog.locator(".ca-terms button");
  const state=(pos,neg)=>[pos,neg,{atelierCaption:{engine:"pixai"}},1];
  await page.evaluate(()=>openCrop());
  assert.equal(await dialog.getByText("反推选区",{exact:true}).isDisabled(),true);
  await click("全图");
  const b=await dialog.locator("canvas").boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2;
  await page.mouse.move(x-50,y-60);await page.mouse.down();await page.mouse.move(x+55,y+64);await page.mouse.up();
  const size=(await dialog.locator(".ca-readout").innerText()).match(/\d+/g).slice(0,2).map(Number);
  await click("反推选区");
  await chips.first().waitFor();
  assert.equal(requests.length,1);
  assert.deepEqual(requests[0].size,size);
  assert.equal(requests[0].settings.focus,"custom");
  assert.equal(await answer.inputValue(),"black fabric");
  assert.equal(await chips.count(),3);
  await chips.nth(1).click();
  assert.equal(await answer.inputValue(),"black fabric, soft folds");
  await chips.nth(1).click();
  await click("追加到反向");
  assert.deepEqual(await page.evaluate(()=>fields()),state("warm light","seams, black fabric"));
  await page.evaluate(()=>openCrop());
  assert.equal(await answer.inputValue(),"");
  await answer.fill("warm_light, fine shading");
  await click("追加到正向");
  assert.deepEqual(await page.evaluate(()=>fields()),state("warm light, fine shading","seams, black fabric"));
  await page.evaluate(()=>openCrop());
  await answer.fill("discard");await click("关闭");
  assert.deepEqual(await page.evaluate(()=>fields()),state("warm light, fine shading","seams, black fabric"));
  assert.deepEqual(errors,[]);
});

async function captionDialog(t){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1540,height:940}});
  page.setDefaultTimeout(5000);
  const server={source:"soft.png",response:"blue trim"};
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("dialog",async d=>{errors.push(d.message());await d.dismiss()});
  await page.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><body></body>"});
    if(/^\/[\w-]+\.mjs$/.test(url.pathname))
      return route.fulfill({path:asset(url.pathname.slice(1)),contentType:"text/javascript"});
    if(url.pathname==="/view")return route.fulfill({path:asset(server.source)});
    if(url.pathname==="/character_atelier/describe/v2"){
      server.submitted=req.postDataBuffer();
      return server.response===null?route.fulfill({status:500,body:"failed"}):route.fulfill({json:{text:server.response}});
    }
    return route.abort();
  });
  async function mount(){
    await page.goto("http://localhost/");
    await page.evaluate(async()=>{
      const {controls}=await import("./controls.mjs");
      const input={widgets:[{name:"image",value:"portrait.png"}]};
      const brush={type:"AtelierBrush",inputs:[{name:"原图"}],getInputNode:()=>input};
      const graph={id:"first",_nodes:[brush],change(){}};
      const api={user:"test",fetchApi:(...args)=>fetch(...args)};
      function make(id,type){
        const node={graph,id,type,properties:{},widgets:[{name:"目标描述",value:"old"}],
          setProperty(k,v){this.properties[k]=v},setDirtyCanvas(){},
          addWidget(_,name,value,callback){const w={name,value,callback};this.widgets.push(w);return w}};
        controls(node,type,{},api);
        return node;
      }
      window.nodes=[make(5,"AtelierPrompt"),make(53,"AtelierRegionGuide")];
    });
  }
  const dialog=page.locator("dialog.ca-native[open]");
  const open=(index=0)=>page.evaluate(i=>nodes[i].widgets.find(w=>w.name.startsWith("图片反推")).callback(),index);
  const click=name=>dialog.getByRole("button",{name,exact:true}).click();
  return {page,server,errors,mount,dialog,open,click};
}

test("C04 returns to the compact Qwen controls after switching caption models",async t=>{
  const {page,errors,mount,dialog,open,click}=await captionDialog(t);
  await mount();await open();
  const engine=dialog.getByLabel("反推模型"),focus=dialog.getByLabel("反推内容");
  const toggle=dialog.getByRole("button",{name:"反推参数"}),box=dialog.locator(".ca-caption-options");
  const format=dialog.getByLabel("ToriiGate 描述长度"),threshold=dialog.locator('[name="threshold"]');
  const height=()=>dialog.locator("canvas").evaluate(c=>c.style.height);
  const fullHeight=await height();
  assert.equal(await box.isVisible(),false);
  for(const model of ["torii","pixai","hybrid"]){
    await engine.selectOption(model);
    assert.equal(await box.isVisible(),true);
    assert.equal(await format.isVisible(),model!=="pixai");
    assert.equal(await threshold.isVisible(),model!=="torii");
    assert.equal(await focus.isVisible(),false);
    await engine.selectOption("qwen");
    assert.equal(await box.isVisible(),false);
    assert.equal(await toggle.getAttribute("aria-expanded"),"false");
    assert.equal(await height(),fullHeight);
    assert.equal(await focus.isVisible(),true);
    assert.equal(await format.isVisible(),false);
  }
  await toggle.click();
  assert.equal(await dialog.locator('[name="words"]').isVisible(),true);
  assert.equal(await threshold.isVisible(),false);
  await focus.selectOption("custom");
  const instruction=box.locator('input[type="text"]');
  await instruction.fill("show textures");
  await engine.selectOption("hybrid");await engine.selectOption("qwen");
  assert.equal(await instruction.isVisible(),true);
  assert.equal(await instruction.inputValue(),"show textures");
  await click("关闭");
  assert.deepEqual(await page.evaluate(()=>nodes[0].properties),{});
  assert.deepEqual(errors,[]);
});

test("C04 restores the last successful source, crop and response together",async t=>{
  const {page,server,errors,mount,dialog,open,click}=await captionDialog(t);
  const answer=dialog.getByLabel("反推结果"),canvas=dialog.locator("canvas");
  const readout=()=>dialog.locator(".ca-readout").innerText();
  const pixels=()=>canvas.evaluate(c=>c.toDataURL());
  const ready=()=>page.waitForFunction(()=>document.querySelector("dialog[open] textarea")?.disabled===false);
  const run=async()=>{await click("开始反推");await ready()};

  await mount();await open();
  assert.match(await readout(),/整图\s+144 × 147/);
  assert.equal(await answer.inputValue(),"");
  await dialog.locator("input[type=file]").setInputFiles(asset("leg-area.png"));await ready();
  await click("全图");
  const b=await canvas.boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2;
  await page.mouse.move(x-40,y-55);await page.mouse.down();await page.mouse.move(x+45,y+80);await page.mouse.up();
  const crop=await readout(),selected=await pixels();
  assert.match(crop,/选区/);
  await run();
  const {submitted}=server;
  assert.deepEqual([submitted.readUInt32BE(16),submitted.readUInt32BE(20)],crop.match(/\d+/g).slice(0,2).map(Number));
  assert.equal(await answer.inputValue(),"blue trim");
  await click("取消框选");await answer.fill("edited");await click("追加到目标");
  assert.equal(await page.evaluate(()=>nodes[0].widgets[0].value),"old, edited");
  assert.deepEqual(await page.evaluate(()=>Object.keys(nodes[0].properties)),["atelierCaption"]);

  await mount();await open();
  assert.equal(await readout(),crop);assert.equal(await pixels(),selected);
  assert.equal(await answer.inputValue(),"blue trim");
  await click("选区放大");await click("当前立绘");await ready();
  assert.match(await readout(),/整图/);assert.equal(await answer.inputValue(),"");
  server.response=null;await run();await click("关闭");
  await open(1);assert.equal(await answer.inputValue(),"");await click("关闭");
  await open();assert.equal(await readout(),crop);assert.equal(await answer.inputValue(),"blue trim");
  await click("当前立绘");await ready();
  server.response="full image";await run();
  const full=await pixels();
  await click("关闭");server.source="satin.png";
  await mount();await open();
  assert.equal(await pixels(),full);assert.equal(await answer.inputValue(),"full image");
  assert.match(await readout(),/整图/);await click("关闭");
  await page.evaluate(()=>{nodes[0].graph.id="second"});
  await open();assert.notEqual(await pixels(),full);assert.equal(await answer.inputValue(),"");
  await click("关闭");

  // A corrupt record must not place stale text or coordinates on the current portrait.
  await page.evaluate(async()=>{
    const {captionHistory}=await import("./caption_history.mjs");
    const blob=await (await fetch("/view")).blob();
    await captionHistory(nodes[0],"test").save({blob,name:"bad.png",rect:[140,140,80,80],text:"stale"});
  });
  await open();assert.match(await readout(),/整图/);assert.equal(await answer.inputValue(),"");
  await click("关闭");
  await page.evaluate(()=>{
    Object.defineProperty(window,"indexedDB",{value:undefined});
    nodes[0].graph._nodes=[];
  });
  await open();
  assert.equal(await dialog.getByRole("button",{name:"开始反推"}).isDisabled(),true);
  await dialog.locator("input[type=file]").setInputFiles(asset("soft.png"));await ready();
  server.response="temporary";await run();await click("关闭");
  await open();assert.equal(await answer.inputValue(),"temporary");assert.equal(await pixels(),full);
  assert.deepEqual(errors,[]);
});
