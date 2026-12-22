import {test} from "node:test";
import assert from "node:assert/strict";
import {edgeRegions} from "../web/edge_regions.mjs";
import {MaskLayer,scopeFor,splitPixel} from "../web/mask_layers.mjs";
import {maskStore,restoreMask} from "../web/mask_store.mjs";
import {dragRect} from "../web/selection.mjs";
import {stripeLayer,paintCoverage} from "../web/layer_peek.mjs";
import {outerAlpha,SeamMask,bridgePaintedEdges} from "../web/seam.mjs";

test("seam preview repairs short painted gaps but never skips a blank or crosses a row",()=>{
  const red=Uint8Array.of(255,41,0,0,0, 255,0,0,0,255);
  const orange=Uint8Array.of(0,0,29,60,255, 0,0,41,255,0);
  bridgePaintedEdges(red,orange,5,2);
  assert.deepEqual([...red],[255,255,0,0,0, 255,0,0,0,255]);
  assert.deepEqual([...orange],[0,0,255,255,255, 0,0,41,255,0]);
});

test("B02 green overlap releases only red/orange coverage for the live seam",()=>{
  const rgba=values=>Uint8ClampedArray.from(values.flatMap(a=>[0,0,0,a]));
  const layer=values=>({mask:{getContext:()=>({getImageData:()=>({data:rgba(values)})})}});
  const green=layer([255,255,255,255,255,0]);
  const seam={w:6,h:1,width:4,red:layer([255,0,91,0,255,255]),green,
    orange:layer([255,255,0,0,0,0]),original:()=>rgba([255,255,255,255,0,255]),
    manual:true,clip(){}};
  function read(){
    SeamMask.prototype.refreshSources.call(seam);
    return [[...seam.region.skin],[...seam.region.allowed]];
  }
  const locked=[[0,0,0,0,0,0],[0,0,0,0,0,255]];
  assert.deepEqual(read(),locked);
  green.allowOverlap=true;
  assert.deepEqual(read(),[[255,255,0,0,0,0],[0,0,91,0,0,255]]);
  green.allowOverlap=false;
  assert.deepEqual(read(),locked);
});

test("automatic seam is an outer strip with red permissions and a feathered limit",()=>{
  const red=new Uint8ClampedArray(15*15).fill(255),skin=new Uint8ClampedArray(15*15);
  const i=7*15+7;skin[i]=255;skin[i+1]=1;red[i+2]=0;
  const alpha=outerAlpha(15,15,red,skin,4,2);
  assert.equal(alpha[i],0);
  assert.equal(alpha[i+1],0);
  assert.equal(alpha[i+2],0);
  assert.equal(alpha[i-1],255);
  assert(alpha[i+3]>alpha[i+4]&&alpha[i+4]>0);
  assert.equal(alpha[i+5],0);
  assert.equal(outerAlpha(15,15,red,skin,4,0)[i+4],255);
  const absent=outerAlpha(15,15,red,new Uint8Array(225),4,2);
  assert(!absent.some(Boolean));
});

test("drag selections normalize direction, clip to image bounds and constrain both axes",()=>{
  assert.deepEqual(dragRect([42,31],[2,1],60,40),[2,1,40,30]);
  assert.deepEqual(dragRect([6,5],[90,-3],60,40),[6,0,54,5]);
  assert.deepEqual(dragRect([40,30],[25,22],60,40,true),[25,15,15,15]);
  assert.deepEqual(dragRect([40,30],[90,32],60,40,true),[40,30,10,10]);
  assert.deepEqual(dragRect([0,0],[60,40],60,40),[0,0,60,40]);
});

test("every overlap shows all and only its own colors with equal stripe widths",()=>{
  for(let bits=1;bits<=15;bits++){
    const counts=[0,0,0,0];
    for(let x=0;x<72;x++){
      const layer=stripeLayer(bits,x,3);
      assert.equal(layer,stripeLayer(bits,x+1,2));
      counts[layer]++;
    }
    const selected=[0,1,2,3].filter(i=>bits&(1<<i));
    for(let i=0;i<4;i++)assert.equal(counts[i],selected.includes(i)?72/selected.length:0);
  }
  assert.equal(stripeLayer(0,0,0),undefined);
});

test("incremental stripe edits refresh both sides of the outline and clear erased pixels",()=>{
  const w=41,h=27,bits=new Uint8Array(w*h).fill(3);
  const out=new Uint8ClampedArray(w*h*4),whole=[0,0,w,h];
  paintCoverage(bits,out,w,h,whole);
  function apply(box,value){
    const [l,t,r,b]=box;
    for(let y=t;y<b;y++)bits.fill(value,y*w+l,y*w+r);
    const updated=paintCoverage(bits,out,w,h,box);
    const reference=new Uint8ClampedArray(out.length);
    paintCoverage(bits,reference,w,h,whole);
    assert.deepEqual(out,reference);
    return updated;
  }
  assert.deepEqual(apply([10,8,17,15],7),[9,7,9,9]);
  assert.equal(out[4*(10*w+9)+3],240);
  apply([10,8,17,15],3);
  assert.equal(out[4*(10*w+9)+3],217);
  assert.deepEqual(apply([0,0,4,5],1),[0,0,5,6]);
  assert.equal(out[3],152);
  assert.deepEqual(apply([38,22,w,h],0),[37,21,4,6]);
  assert.deepEqual([...out.slice(-4)],[0,0,0,0]);
});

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

test("selection eraser clips padded coordinates and ignores misses without an undo step",()=>{
  const raster=(width,height,point)=>({width,height,getContext:()=>({
    getImageData(x,y,w,h){
      assert(x>=0&&y>=0&&x+w<=width&&y+h<=height);
      const data=new Uint8ClampedArray(w*h*4);
      const [u,v]=point;
      if(u>=x&&u<x+w&&v>=y&&v<y+h)data[((v-y)*w+u-x)*4+3]=255;
      return {data};
    }
  })});
  const history=[];
  const layer={mask:raster(30,200,[5,150]),add:s=>history.push(s)};
  const selection={kind:"智能",mask:raster(30,210,[8,154]),x:-3,y:-4,op:"remove"};
  const apply=s=>MaskLayer.prototype.applySelection.call(layer,s);
  assert.equal(apply({...selection,x:-30}),false);
  assert.equal(apply({...selection,x:-1}),false);
  assert.equal(history.length,0);
  assert.equal(apply(selection),true);
  assert.deepEqual(history,[selection]);
  layer.ink=raster(30,200,[7,150]);
  assert.equal(apply({...selection,x:-1}),true);
  assert.equal(history.length,2);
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
