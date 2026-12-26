import {test} from "node:test";
import assert from "node:assert/strict";
import {fitImage,zoomAt,localPreview} from "../web/version_preview.mjs";

test("raw reference must come from the same job, E06 file and local image link",async()=>{
  const row={id:"run",workflowId:"portrait",created:101,images:[{name:"final.png"}]};
  const node=(class_type,inputs)=>({class_type,inputs});
  const nodes={
    guide:node("PreviewImage",{images:["guide-source",0]}),
    other:node("PreviewImage",{images:["decode",1]}),
    local:node("PreviewImage",{images:["decode",0]}),
    restore:node("AtelierRestore",{局部:["decode",0]}),
    color:node("AtelierSkinMatch",{回贴前:["restore",0]}),
    merge:node("AtelierComposite",{校色后:["color",0]}),
    save:node("AtelierSave",{images:["merge",0]})
  };
  const preview=filename=>({images:[{type:"temp",filename}]});
  const outputs={guide:preview("guide.png"),other:preview("other.png"),local:preview("local.png"),
    save:{atelier_run:["run"],images:[{filename:"final.png",type:"output"}]}};
  const history={job:{status:{completed:true},prompt:[1,"job",nodes],outputs}};
  const api={
    apiURL:path=>path,
    fetchApi:async path=>{
      if(path.startsWith("/jobs?")){
        assert.equal(new URLSearchParams(path.split("?")[1]).get("workflow_id"),row.workflowId);
        return {ok:true,json:async()=>({jobs:[{id:"newer",create_time:102},{id:"job",create_time:101}]})};
      }
      assert.equal(path,"/history/job");
      return {ok:true,json:async()=>history};
    }
  };
  assert.equal(await localPreview(api,row),"/view?type=temp&filename=local.png&subfolder=");
  nodes.merge=node("AtelierStageComposite",{校色后:["restore",0],羽化占比:0,外扩像素:5});
  assert.equal(await localPreview(api,row),"/view?type=temp&filename=local.png&subfolder=");
  nodes.merge=node("AtelierILSkinComposite",{校色后:["restore",0],保护绿色:true});
  assert.equal(await localPreview(api,row),"/view?type=temp&filename=local.png&subfolder=");
  for(const change of [{id:"another"},{created:104},{images:[{name:"wrong.png"}]}]){
    assert.equal(await localPreview(api,{...row,...change}),undefined);
  }
  delete outputs.local;
  assert.equal(await localPreview(api,row),undefined);
  delete history.job;
  assert.equal(await localPreview(api,row),undefined);
});

test("a full portrait fits without distortion or clipping",()=>{
  const {k,x,y}=fitImage([900,600],[1500,2000]);
  assert(k>0&&1500*k<=900&&2000*k<=600);
  assert.equal(x+750*k,450);
  assert.equal(y+1000*k,300);
});

test("crop focus uses source pixels, clips at the edge and ignores invalid rectangles",()=>{
  const view=[900,600],size=[1500,2000];
  const full=fitImage(view,size);
  const {k,x,y}=fitImage(view,size,[1400,1900,300,180]);
  assert(k>full.k);
  assert.equal(x+1450*k,450);
  assert.equal(y+1950*k,300);
  for(const invalid of [null,[],[4,5,0,1],[0,10,160,NaN],[1600,2100,100,100]]){
    assert.deepEqual(fitImage(view,size,invalid),full);
  }
});

test("zoom preserves the source point under the pointer, including at zoom limits",()=>{
  const initial={k:.25,x:13,y:-25};
  for(const scale of [0,.5,1,3,20]){
    const {k,x,y}=zoomAt(initial,scale,[200,120]);
    assert(k>0&&k<=16);
    assert(Math.abs((200-x)/k-(200-initial.x)/initial.k)<1e-7);
    assert(Math.abs((120-y)/k-(120-initial.y)/initial.k)<1e-7);
  }
});
