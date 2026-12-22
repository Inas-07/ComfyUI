// node --test tests/stage-edges.browser.cjs with playwright-core and CHROME_PATH.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright-core");

test("B03 open strokes follow the original image and survive reloading both stages",async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("dialog",async d=>{errors.push(d.message());await d.dismiss()});
  await page.route("**/*",r=>{
    const {pathname}=new URL(r.request().url());
    if(pathname==="/")return r.fulfill({contentType:"text/html",body:"<!doctype html><body></body>"});
    if(/^\/[\w-]+\.mjs$/.test(pathname))
      return r.fulfill({path:path.resolve(__dirname,"../web",pathname.slice(1)),contentType:"text/javascript"});
    return r.abort();
  });
  await page.goto("http://localhost/");
  await page.evaluate(async()=>{
    const {controls}=await import("./controls.mjs");
    const png=(width,height,paint)=>{
      const c=Object.assign(document.createElement("canvas"),{width,height});
      const g=c.getContext("2d");g.fillRect(0,0,width,height);paint?.(g);
      return c.toDataURL();
    };
    const src=png(320,240,g=>{
      g.fillStyle="white";
      for(let y=0;y<240;y++)g.fillRect(150+Math.round(5*Math.sin((y-60)*Math.PI/100)),y,170,1);
    });
    const guide=png(340,280),zones=png(320,240);
    const api={
      apiURL:url=>url.includes("type=input")?src:url.includes("edge.png")?guide:zones,
      fetchApi:async(url,options)=>{
        if(url==="/prompt"){
          if(JSON.parse(options.body).prompt[8].inputs.手绘边缘!=="")throw Error("Expected clean preview");
          return Response.json({prompt_id:"test"});
        }
        if(url!=="/history/test")throw Error(url);
        return Response.json({test:{status:{completed:true},outputs:{
          stageEdges:{atelier_rect:[70,40,170,140],images:[{filename:"edge.png",type:"temp"}]},
          stageZones:{images:[{filename:"zones.png",type:"temp"}]}
        }}});
      }
    };
    window.setupStage=type=>{
      const load={widgets:[{name:"image",value:"source.png"}]};
      const brush={type:"AtelierBrush",inputs:[{name:"原图"}],getInputNode:()=>load,widgets:[{name:"笔迹",value:"test"}]};
      const ink={name:"手绘边缘",value:""};
      const node={id:8,type,widgets:[ink,{name:"边缘算法",value:"Canny SDXL"}],
        graph:{_nodes:[brush],change(){}},setDirtyCanvas(){},
        addWidget(_,name,value,callback){const w={name,value,callback};this.widgets.push(w);return w}};
      const app={graphToPrompt:async()=>({output:{
        1:{class_type:"LoadImage",inputs:{image:"source.png"}},
        3:{class_type:"AtelierBrush",inputs:{原图:["1",0],方案:"红蓝分区",笔迹:"test"}},
        8:{class_type:type,inputs:{原图:["1",0],修改范围:["3",0],手绘边缘:ink.value}}
      }})};
      controls(node,type,app,api);
      window.openEditor=node.widgets.find(w=>w.name.startsWith("编辑边缘图")).callback;
      window.lines=()=>ink.value?JSON.parse(ink.value).maps["Canny SDXL"]:[];
    };
  });
  const dialog=page.locator("dialog[open]");
  const button=name=>dialog.getByRole("button",{name,exact:true});
  const canvas=dialog.locator("canvas");
  for(const type of ["AtelierSkinStage","AtelierClothStage"]){
    await page.evaluate(async type=>{setupStage(type);await openEditor()},type);
    await button("多边形").click();
    const box=await canvas.boundingBox(),k=.96*Math.min(box.width/170,box.height/140);
    const pos=(x,y)=>[box.x+box.width/2+(x-155)*k,box.y+box.height/2+(y-110)*k];
    const click=(x,y,opts)=>page.mouse.click(...pos(x,y),opts);
    const status=()=>dialog.locator("footer span").textContent();
    await click(90,60);
    await button("应用到节点").click();
    assert.match(await status(),/再点一个端点/);
    await page.keyboard.press("Escape");
    assert.match(await status(),/^0 点/);
    await click(90,60);await click(205,60);await click(205,156);
    await click(205,156,{button:"right"});
    assert.match(await status(),/^2 点/);
    await page.mouse.dblclick(...pos(205,156));
    assert.match(await status(),/^0 点/);
    await dialog.locator("select").selectOption({index:2});
    const brightness=(x,y)=>canvas.evaluate((c,[u,v])=>{
      const r=c.getBoundingClientRect();
      return c.getContext("2d").getImageData(u-r.left,v-r.top,1,1).data[0];
    },pos(x,y));
    assert(await brightness(120,60)>100);
    assert.equal(await brightness(147.5,108),0,"no closing diagonal");
    assert.equal(await brightness(170,90),0,"no fill");
    await page.keyboard.press("Control+z");
    assert.equal(await brightness(120,60),0);
    await page.keyboard.press("Control+y");
    assert(await brightness(120,60)>100);
    await button("磁力套索").click();
    await click(147,60);await click(148,160);
    await page.mouse.move(...pos(153,145));
    await page.keyboard.press("Enter");
    assert.match(await status(),/^0 点/);
    await page.keyboard.down("Alt");
    await click(147,75);await click(147,145);
    await page.keyboard.up("Alt");
    await button("完成线条").click();
    await page.mouse.move(...pos(152,60));await page.mouse.down();
    await page.mouse.move(...pos(152,160),{steps:18});await page.mouse.up();
    await button("应用到节点").click();
    const lines=await page.evaluate(()=>lines());
    assert.equal(lines.length,4);
    assert(lines.every(s=>s.width===1.5&&!s.erase));
    assert.deepEqual(lines[0].points.map(p=>p.map(Math.round)),[[90,60],[205,60],[205,156]]);
    for(const {points} of [lines[1],lines[3]]){
      assert(points.length>95);
      assert(Math.abs(points[0][1]-60)<1&&Math.abs(points.at(-1)[1]-160)<1);
      for(const [x,y] of points){
        const expected=150+5*Math.sin((y-60)*Math.PI/100);
        assert(Math.abs(x-expected)<1.6,`stroke ${lines.findIndex(s=>s.points===points)} at y=${y}, expected x near ${expected}, got ${x}`);
      }
    }
    assert.deepEqual(lines[2].points.map(p=>p.map(Math.round)),[[147,75],[147,145]]);
    await page.evaluate(()=>openEditor());
    await button("多边形").click();
    await click(100,70);await click(100,155);
    await button("画笔").click();
    await button("应用到节点").click();
    const saved=await page.evaluate(()=>lines());
    assert.equal(saved.length,5);
    assert.deepEqual(saved.slice(0,4),lines);
    assert.equal(saved[4].points.length,2);
  }
  // B02 shares the tracer and must still close its selection when returning to the start.
  const closed=await page.evaluate(async()=>{
    const {magneticLasso,polygonLasso}=await import("./magnet.mjs");
    const img=Object.assign(document.createElement("canvas"),{width:160,height:120});
    const view={scale:1};
    return [false,true].map(magnetic=>{
      let selection;
      const change=piece=>{selection=piece};
      const tool=magnetic?magneticLasso(img,view,()=>7,change):polygonLasso(img,view,change);
      for(const p of [[30,30],[110,30],[110,90],[32,32]]){
        tool.start(p,{button:0});tool.end();
      }
      return tool.closed&&selection.canvas.getContext("2d").getImageData(60,10,1,1).data[3]===255;
    });
  });
  assert.deepEqual(closed,[true,true]);
  assert.deepEqual(errors,[]);
});
