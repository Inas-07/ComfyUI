// Run with node --test tests/caption-history.browser.cjs and Playwright on NODE_PATH.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");
const asset=name=>path.resolve(__dirname,"../web",name);

test("C04 restores the last successful source, crop and response together",async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1540,height:940}});
  page.setDefaultTimeout(5000);
  let source="soft.png",response="blue trim",submitted;
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("dialog",async d=>{errors.push(d.message());await d.dismiss()});
  await page.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><body></body>"});
    if(/^\/[\w-]+\.mjs$/.test(url.pathname))
      return route.fulfill({path:asset(url.pathname.slice(1)),contentType:"text/javascript"});
    if(url.pathname==="/view")return route.fulfill({path:asset(source)});
    if(url.pathname==="/character_atelier/describe/v2"){
      submitted=req.postDataBuffer();
      return response===null?route.fulfill({status:500,body:"failed"}):route.fulfill({json:{text:response}});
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
  response=null;await run();await click("关闭");
  await open(1);assert.equal(await answer.inputValue(),"");await click("关闭");
  await open();assert.equal(await readout(),crop);assert.equal(await answer.inputValue(),"blue trim");
  await click("当前立绘");await ready();
  response="full image";await run();
  const full=await pixels();
  await click("关闭");source="satin.png";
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
  response="temporary";await run();await click("关闭");
  await open();assert.equal(await answer.inputValue(),"temporary");assert.equal(await pixels(),full);
  assert.deepEqual(errors,[]);
});
