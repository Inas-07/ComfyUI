import assert from "node:assert/strict";
import test from "node:test";
import {edgeTracer} from "../web/magnet.mjs";

function fixture(pixel){
  return edgeTracer(400,240,(x,y,w,h)=>{
    const a=new Uint8ClampedArray(w*h*4);
    for(let row=0;row<h;row++)for(let col=0;col<w;col++){
      const u=x+col,v=y+row;
      if(u>=0&&u<400&&v>=0&&v<240)a.set(pixel(u,v),(row*w+col)*4);
    }
    return a;
  });
}

test("find a curved contour across tile boundaries even when only alpha changes",()=>{
  const boundary=y=>128+Math.round(6*Math.sin(Math.PI*(y-80)/96));
  const edge=fixture((x,y)=>[0,0,0,x<boundary(y)?0:255]);
  const [sx,sy]=edge.snap([125,80],7);
  assert(Math.hypot(sx-125,sy-80)<=3&&Math.abs(sx-boundary(sy))<=1);
  const path=edge.trace([128,80],[128,176],9);
  assert.deepEqual(path.at(-1),[128,176]);
  assert(path.every(([x,y])=>Math.abs(x-boundary(y))<=1));
  assert.equal(path[47][0],134);
});
test("snap by color within the chosen radius and allow unsnapped straight lines",()=>{
  const edge=fixture(x=>x<256?[220,0,0,255]:[0,110,0,255]);
  assert.deepEqual(edge.snap([259,95],5),[256,95]);
  assert.deepEqual(edge.snap([259,95],2),[259,95]);
  assert.deepEqual(edge.snap([259,95],0),[259,95]);
  assert.deepEqual(edge.trace([259,100],[251,120],0),[[251,120]]);
});
test("flat areas preserve subpixel input and the image boundary is selectable",()=>{
  const edge=fixture(()=>[140,140,140,255]);
  assert.deepEqual(edge.snap([98.5,101.5],15),[98.5,101.5]);
  assert.deepEqual(edge.snap([2,53],7),[0,53]);
  assert.deepEqual(edge.snap([398,207],7),[400,207]);
  const a=edge.trace([400,240],[0,0],24);
  assert(a.every(([x,y])=>x>=0&&x<=400&&y>=0&&y<=240));
  assert.deepEqual(a.at(-1),[0,0]);
});
