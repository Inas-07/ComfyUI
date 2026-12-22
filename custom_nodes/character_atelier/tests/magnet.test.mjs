import assert from "node:assert/strict";
import test from "node:test";
import {edgeTracer,openEdgePath,polygonLasso} from "../web/magnet.mjs";

test("B03 keeps the last clicked endpoint even near the first, with no closing or fill",()=>{
  const path=openEdgePath({width:400,height:240},{scale:1},[60,40,120,100],piece=>assert.equal(piece,undefined));
  const click=p=>{path.start(p,{button:0});path.end()};
  click([21,90]);
  assert.equal(path.count,0);
  const points=[[70,50],[140,50],[150,120],[72,52]];
  for(const p of points)click(p);
  path.hover([92,130],{buttons:0});
  path.close();
  assert.equal(path.canClose,false);
  assert.equal(path.closed,false);
  assert.deepEqual(path.points,points);
  path.start([70,80],{button:2});path.end();
  assert.deepEqual(path.points,points.slice(0,-1));
  path.undo();
  const line=path.points;
  path.clear();
  assert.deepEqual(line,points.slice(0,2));
  assert.deepEqual(path.points,[]);
});

test("a polygon only adds vertices on clicks, ignoring drag samples and hover",()=>{
  const tool=polygonLasso({width:400,height:240},{scale:1},()=>{});
  const left={button:0},right={button:2};
  tool.start([22,15],left);
  tool.move([112,85],left);tool.move([220,36],left);tool.end();
  tool.hover([129,72],left);
  assert.equal(tool.count,1);
  for(const p of [[102,15],[202,15]]){
    tool.start(p,left);tool.end();
  }
  assert.equal(tool.count,3);
  assert.equal(tool.canClose,false);
  tool.close();
  assert.equal(tool.closed,false);
  tool.start([202,130],left);tool.end();
  assert.equal(tool.count,4);
  assert.equal(tool.canClose,true);
  tool.start([202,130],right);tool.end();
  assert.equal(tool.canClose,false);
  tool.clear();
  assert.equal(tool.count,0);
});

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
