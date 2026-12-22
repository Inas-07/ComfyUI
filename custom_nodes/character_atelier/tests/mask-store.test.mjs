import {test} from "node:test";
import assert from "node:assert/strict";
import {maskStore,restoreMask} from "../web/mask_store.mjs";

function fixture(){
  const files=new Map(),images={a:"original",b:"second",copy:"original"};
  const api={async fetchApi(path,options){
    if(path.startsWith("/view?")){
      const name=new URL(path,"http://localhost").searchParams.get("filename");
      return new Response(images[name]);
    }
    const file=path.split("?")[0];
    if(options.method==="POST")files.set(file,options.body);
    return files.has(file)?new Response(files.get(file)):new Response("",{status:404});
  }};
  const n={image:"a",properties:{restoreImageMask:true},方案:"胸针 · 蓝宝石",笔迹:""};
  const restore=(switched=false)=>restoreMask(n,api,x=>x,(v,k)=>v[k],(v,k,a)=>v[k]=a,false,switched);
  return {api,images,n,restore};
}
const mask=(id,m)=>({id,m,box:[0,0,20,40],base:"",ink:""});

test("red/blue mode survives source changes without reading legacy orange records",async()=>{
  const {api,n,restore}=fixture();
  await (await maskStore(api,"a")).save(mask("a","legacy"));
  await (await maskStore(api,"a",false,"red_blue_masks")).save(mask("a","split"));
  n.方案="红蓝分区";
  await restore();assert.equal(JSON.parse(n.笔迹).m,"split");
  n.image="b";await restore(true);assert.equal(n.笔迹,"");assert.equal(n.方案,"红蓝分区");
  n.image="a";await restore(true);assert.equal(JSON.parse(n.笔迹).m,"split");
  n.方案="自己画选区";await restore(true);assert.equal(JSON.parse(n.笔迹).m,"legacy");
});

test("switching and renaming images restores the matching mask only",async()=>{
  const {api,n,images,restore}=fixture();
  await (await maskStore(api,"a")).save(mask("a","first"));
  await restore();assert.equal(JSON.parse(n.笔迹).m,"first");
  n.image="b";await restore(true);assert.equal(n.笔迹,"");
  await (await maskStore(api,"b")).save(mask("b","second"));
  await restore(true);assert.equal(JSON.parse(n.笔迹).m,"second");
  n.image="copy";await restore(true);
  const result=JSON.parse(n.笔迹);assert.equal(result.id,"copy");assert.equal(result.m,"first");
  images.copy="new file at same path";await restore();assert.equal(n.笔迹,"");
});
test("draft is separate, native mode and embedded masks survive loading",async()=>{
  const {api,n,restore}=fixture(),store=await maskStore(api,"a");
  n.笔迹=JSON.stringify(await store.save(mask("a","embedded")));n.方案="自己画选区";
  await store.save(mask("a","newer"));
  await store.save(mask("a","draft"),true);
  assert.equal((await store.read(true)).m,"draft");assert.equal((await store.read()).m,"newer");
  await restore();assert.equal(JSON.parse(n.笔迹).m,"embedded");
  n.方案="使用右键蒙版";n.笔迹="";await restore(true);assert.equal(n.方案,"使用右键蒙版");assert.equal(n.笔迹,"");
});
test("late responses cannot overwrite the next image",async()=>{
  const {api,n,restore}=fixture();
  await (await maskStore(api,"a")).save(mask("a","first"));
  const pending=restore();n.image="b";await pending;
  assert.equal(n.笔迹,"");
});
