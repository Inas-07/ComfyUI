// Run with node --test tests/comparison-peek.browser.cjs and Playwright on NODE_PATH.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");

test("Ctrl + Backquote toggles B02 layers and both E06 layouts once per press",async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1360,height:850}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("dialog",async d=>{errors.push(d.message());await d.dismiss()});
  await page.route("**/*",route=>{
    const {pathname}=new URL(route.request().url());
    if(pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><body></body>"});
    if(/^\/[\w-]+\.mjs$/.test(pathname))
      return route.fulfill({path:path.resolve(__dirname,"../web",pathname.slice(1)),contentType:"text/javascript"});
    return route.abort();
  });
  await page.goto("http://localhost/");
  await page.evaluate(async()=>{
    const {controls}=await import("./controls.mjs");
    const png=(bg,paint)=>{
      const c=document.createElement("canvas");c.width=240;c.height=160;
      const g=c.getContext("2d");g.fillStyle=bg;g.fillRect(0,0,240,160);paint?.(g);
      return c.toDataURL();
    };
    const original=png("#202020"),output=png("#606060");
    const m=png("black",g=>{
      g.fillStyle="red";g.fillRect(60,40,50,80);
      g.fillStyle="#0f0";g.fillRect(110,40,30,80);
      g.fillStyle="blue";g.fillRect(150,40,30,80);
    }).split(",")[1];
    const manual=png("transparent",g=>{g.fillStyle="white";g.fillRect(62,40,20,80)}).split(",")[1];
    const source={widgets:[{name:"image",value:"a.png"}]},raw={name:"笔迹",value:""};
    const brush={type:"AtelierBrush",inputs:[{name:"原图"}],getInputNode:()=>source,
      widgets:[{name:"方案",value:"自己画选区"},raw],outputs:[{name:"衔接区"}]};
    const node={type:"AtelierSave",widgets:[],addWidget(_,name,value,callback){
      const w={name,value,callback};this.widgets.push(w);return w;
    }};
    brush.graph=node.graph={_nodes:[brush,node],change(){}};
    brush.setDirtyCanvas=()=>{};
    brush.addWidget=node.addWidget;
    const api={
      apiURL:url=>url.includes("type=input")?original:output,
      fetchApi:(url,opts)=>{
        if(url.startsWith("/userdata/")&&opts.method==="POST"){
          window.storedDrawing={path:decodeURIComponent(url),record:JSON.parse(opts.body).record};
          return new Response("ok");
        }
        if(!url.startsWith("/view?"))throw Error("unexpected request: "+url);
        return fetch(original);
      }
    };
    controls(node,node.type,{},api);
    controls(brush,brush.type,{},api);
    node.onExecuted({images:[{type:"output",filename:"b.png"}]});
    window.greenStage=({type,protect,ilSkin})=>{
      brush.type=ilSkin?"AtelierILSkinBrush":protect===undefined?"AtelierBrush":"AtelierAdapterBrush";
      brush.widgets=[brush.widgets[0],raw];
      const lock={name:"保护绿色",value:protect};
      if(!ilSkin&&protect!==undefined)brush.widgets.push(lock);
      brush.graph._nodes=[brush,node,{type}];
      if(ilSkin)brush.graph._nodes.push({type:"AtelierILSkinComposite",widgets:[lock]});
      else if(type==="AtelierSkinStage")brush.graph._nodes.push({type:"AtelierSkinReference"});
      controls(brush,brush.type,{},api);
      brush.widgets[0].value="红蓝分区";
      const overlap=png("black",g=>{
        g.fillStyle="red";g.fillRect(60,40,50,80);
        g.fillStyle="#f0f";g.fillRect(67,40,10,80);
        if(ilSkin)g.fillRect(95,40,10,80); // Also test red + green outside the blue band.
        g.fillStyle="blue";g.fillRect(150,40,30,80);
      }).split(",")[1];
      raw.value=JSON.stringify({version:2,id:"a.png",box:[0,0,240,160],m:overlap,seam:{mask:manual},allowGreenOverlap:true});
      return brush.widgets.find(w=>w.name.startsWith("分层编辑")).callback();
    };
    window.compareApplied=()=>node.widgets.find(w=>w.name.startsWith("前后对比")).callback();
    window.ilGuide=async()=>{
      const {guideJob}=await import("./stage_edges.mjs");
      const job=guideJob({
        1:{class_type:"LoadImage",inputs:{image:"a.png"}},
        3:{class_type:brush.type,inputs:{原图:["1",0],方案:brush.widgets[0].value,笔迹:raw.value}},
        8:{class_type:"AtelierSkinStage",inputs:{原图:["1",0],修改范围:["3",0],手绘边缘:"strokes"}},
        19:{class_type:"AtelierILSkinComposite",inputs:{保护绿色:brush.graph._nodes.at(-1).widgets[0].value}}
      },"8");
      return {keys:Object.keys(job),ink:JSON.parse(job[3].inputs.笔迹).m};
    };
    window.openComparison=mode=>{
      brush.widgets[0].value=mode==="split"?"红蓝分区":"自己画选区";
      if(mode==="split")brush.graph._nodes.push({type:"AtelierSkinReference"});
      const seam={width:18,fade:0,...(["manual","split"].includes(mode)?{mask:manual}:{})};
      raw.value=JSON.stringify({id:mode==="stale"?"other.png":"a.png",version:2,box:[0,0,240,160],m,seam});
      if(["editor","split"].includes(mode))return brush.widgets.find(w=>w.name.startsWith("分层编辑")).callback();
      return node.widgets.find(w=>w.name.startsWith("前后对比")).callback();
    };
  });
  const dialog=page.locator("dialog[open]"),canvas=dialog.locator(":scope > canvas, .am-pane:visible canvas");
  const click=name=>dialog.getByRole("button",{name,exact:true}).click();
  const toggle=()=>page.keyboard.press("Control+Backquote");
  const repeat=async()=>{
    await page.keyboard.down("Control");
    await page.keyboard.down("Backquote");
    await page.keyboard.down("Backquote");
    await page.keyboard.up("Control");
    await page.keyboard.up("Backquote");
  };
  const samples=pair=>canvas.evaluate((c,pair)=>{
    const g=c.getContext("2d"),k=.96*Math.min(c.width/240,c.height/160);
    return (pair?[.25,.75]:[.5]).map(center=>[45,72,87,100,130,165,190].map(u=>{
      const x=Math.round(c.width*center+(u-120)*k);
      const pixels=g.getImageData(x,Math.floor(c.height/2),1,24).data;
      // Grayscale inputs make the dominant channel identify each stripe.
      const colors=new Set();
      for(let i=0;i<pixels.length;i+=4){
        const [r,g,b]=pixels.subarray(i,i+3);
        if(r===g&&g===b)continue;
        colors.add(b>r&&b>g?"blue":g>r?"green":g>r/2?"orange":"red");
      }
      return [...colors].sort().join("+");
    }));
  },pair);
  const blank=Array(7).fill("");
  for(const mode of ["auto","manual","stale"]){
    await page.evaluate(m=>window.openComparison(m),mode);
    await click("全图");
    await page.keyboard.press("Backquote");
    assert.deepEqual(await samples(false),[blank]);
    await toggle();
    if(mode==="stale"){
      await dialog.getByText(/没有匹配的 B02 蒙版/).waitFor();
      assert.deepEqual(await samples(false),[blank]);
    }else{
      await dialog.getByText(/再按一次隐藏/).waitFor();
      const expected=["",mode==="manual"?"blue+red":"red","red",mode==="auto"?"blue+red":"red","orange","green",""];
      assert.deepEqual(await samples(false),[expected]);
      await click("并排 / 滑动");
      assert.deepEqual(await samples(true),[expected,expected]);
      await toggle();
      assert.deepEqual(await samples(true),[blank,blank]);
      await repeat();
      assert.deepEqual(await samples(true),[expected,expected]);
      await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
      assert.deepEqual(await samples(true),[expected,expected]);
    }
    await click("关闭");
  }
  await page.evaluate(()=>window.openComparison("editor"));
  await click("全图");
  const red=["","red","red","red","","",""];
  assert.deepEqual(await samples(false),[red]);
  await repeat();
  await dialog.getByText(/再按一次返回本层/).waitFor();
  assert.deepEqual(await samples(false),[["","red","red","blue+red","orange","green",""]]);
  await dialog.locator(".am-card").nth(1).click();
  await click("全图");
  assert.deepEqual(await samples(false),[["","red","red","blue+red","orange","green",""]]);
  await toggle();
  assert.deepEqual(await samples(false),[["","","","","orange","",""]]);
  await click("关闭");
  await page.evaluate(()=>window.openComparison("split"));
  assert.deepEqual(await dialog.locator(".am-card b").allTextContents(),["红色 · 重绘范围","蓝色 · 衣缘衔接","绿色 · 皮肤参考与保护"]);
  await dialog.locator(".am-card").nth(1).click();
  await click("全图");
  await toggle();
  assert.deepEqual(await samples(false),[["","blue+red","red","red","","green",""]]);
  await click("清空本层");
  assert.deepEqual(await samples(false),[["","red","red","red","","green",""]]);
  await click("撤销");
  assert.deepEqual(await samples(false),[["","blue+red","red","red","","green",""]]);
  await click("应用到节点");
  await dialog.waitFor({state:"hidden"});
  const saved=await page.evaluate(()=>window.storedDrawing);
  assert.match(saved.path,/red_blue_masks/);
  assert.ok(saved.record.seam.mask);
  assert.equal(saved.record.skinMatch,undefined);
  const cases=["AtelierSkinStage","AtelierClothStage"].flatMap(type=>[undefined,false,true].map(protect=>({type,protect})));
  for(const protect of [false,true])cases.push({type:"AtelierSkinStage",protect,ilSkin:true});
  for(const {type,protect,ilSkin} of cases){
    await page.evaluate(opts=>window.greenStage(opts),{type,protect,ilSkin});
    const overlap=ilSkin||protect===false;
    assert.equal(await dialog.locator(".am-card b").last().innerText(),
      ilSkin?"绿色 · 肤色参考":protect!==undefined?"绿色 · 原图参考":type==="AtelierSkinStage"?"绿色 · 皮肤参考与保护":"绿色 · 保护区");
    if(ilSkin){
      await dialog.locator(".am-card").last().click();
      assert.match(await dialog.locator(".am-pane:visible .am-opts").innerText(),/#81.*IP-Adapter.*#19.*回贴/);
    }
    await dialog.locator(".am-card").nth(1).click();
    await click("全图");
    await toggle();
    const expected=["",overlap?"blue+green+red":"green+red","red",ilSkin?"green+red":"red","","green",""];
    assert.deepEqual(await samples(false),[expected]);
    await click("应用到节点");
    await dialog.waitFor({state:"hidden"});
    const values=await page.evaluate(async()=>{
      const {record}=window.storedDrawing;
      async function sample(data,x){
        const img=new Image();img.src="data:image/png;base64,"+data;await img.decode();
        const c=document.createElement("canvas");c.width=240;c.height=160;
        const g=c.getContext("2d");g.drawImage(img,0,0);
        return [...g.getImageData(x,72,1,1).data];
      }
      return [await sample(record.m,72),await sample(record.seam.mask,72),await sample(record.seam.mask,64),record.allowGreenOverlap];
    });
    assert.deepEqual(values[0],[255,0,255,255]);
    assert.equal(values[1][3],overlap?255:0);
    assert.equal(values[2][3],255);
    assert.equal(values[3],undefined);
    if(ilSkin){
      const guide=await page.evaluate(()=>window.ilGuide());
      assert.deepEqual(guide.keys,["1","3","8","stageEdges","stageZones"]);
      assert.equal(guide.ink,await page.evaluate(()=>window.storedDrawing.record.m));
      await page.evaluate(()=>window.compareApplied());
      await click("全图");
      await toggle();
      await dialog.getByText(/再按一次隐藏/).waitFor();
      assert.deepEqual(await samples(false),[expected]);
      await click("关闭");
    }
  }
  assert.deepEqual(errors,[]);
});
