import {test} from "node:test";
import assert from "node:assert/strict";
import {fitImage,zoomAt} from "../web/version_preview.mjs";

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
