import {test} from "node:test";
import assert from "node:assert/strict";
import {edgeRegions} from "../web/edge_regions.mjs";
import {scopeFor,splitPixel} from "../web/mask_layers.mjs";
import {maskStore,restoreMask} from "../web/mask_store.mjs";

function flood(bytes,seeds,box=null){
  const rgba=Uint8ClampedArray.from(bytes.flatMap(x=>x==null?[0,0,0,0]:[x,x,x,255]));
  const result=edgeRegions(rgba,bytes.length,1,seeds,box,20);
  return [0,1,2].map(i=>bytes.map((_,x)=>Number(result[x*4+i]>0)));
}

test("edge selection stops at outlines and transparent gaps without object labels",()=>{
  const [a,b,c]=flood([112,112,130,161,171,null,171],[[0,0,1]]);
  assert.deepEqual(a,[1,1,1,0,0,0,0]);
  assert.deepEqual(b,[1,1,0,0,0,0,0]);
  assert.deepEqual(c,[1,1,1,1,1,0,0]);
  assert.throws(()=>flood([null,null],[[0,0,1]]));
});

test("box limits the fill, negative marks remove nearby pixels",()=>{
  assert.deepEqual(flood([55,55,55,55,55],[],[1,0,3,0])[0],[0,1,1,1,0]);
  assert.deepEqual(flood([55,55,55,55,55],[[0,0,1],[4,0,0]])[0],[1,1,0,0,0]);
});

test("v1 orange stays editable without duplicating its red permission, v2 keeps explicit overlap",()=>{
  assert.deepEqual(splitPixel(255,255,10,undefined),[0,255,10]);
  assert.deepEqual(splitPixel(255,255,10,2),[255,255,10]);
  for(const r of [0,1,127,255])for(const g of [0,1,127,255]){
    const [a,b]=splitPixel(r,g,40,1);
    assert.equal(Math.max(a,b),Math.max(r,g));
  }
});

test("standalone and combined masks restore separately for identical image bytes",async()=>{
  const data=new Map();
  const api={fetchApi:async(path,options)=>{
    if(path.startsWith("/view?"))return new Response("same source");
    const key=path.split("?")[0];
    if(options.method==="POST")data.set(key,options.body);
    return new Response(data.get(key)||"",{status:data.has(key)?200:404});
  }};
  const nodes=["AtelierBrush","AtelierRedMask","AtelierOrangeMask","AtelierGreenMask"];
  for(const type of nodes){
    const store=await maskStore(api,"a",false,scopeFor(type));
    await store.save({version:2,m:type,box:[0,0,2,2]});
  }
  for(const type of nodes){
    const n={type,image:"a",方案:"自己画选区",笔迹:""};
    await restoreMask(n,api,x=>x,(v,k)=>v[k],(v,k,x)=>v[k]=x,false,true,null,scopeFor(type));
    assert.equal(JSON.parse(n.笔迹).m,type);
  }
});
