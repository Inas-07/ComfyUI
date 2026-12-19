import {test} from "node:test";
import assert from "node:assert/strict";
import {createViewport} from "../web/viewport.mjs";

test("first and repeat switches preserve the on-screen anchor across toolbars",t=>{
  const observers=[];
  const saved={window:globalThis.window,ResizeObserver:globalThis.ResizeObserver,cancelAnimationFrame:globalThis.cancelAnimationFrame};
  globalThis.window=new EventTarget();
  globalThis.cancelAnimationFrame=()=>{};
  globalThis.ResizeObserver=class{
    constructor(cb){observers.push(cb)}
    observe(){}
    disconnect(){}
  };
  t.after(()=>{for(const [k,v] of Object.entries(saved)){
    if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  }});
  function pane(top,height){
    const ctx={setTransform(){},clearRect(){},save(){},translate(){},scale(){},restore(){}};
    const cv={width:300,height:150,clientWidth:800,clientHeight:height,
      getContext:()=>ctx,getBoundingClientRect:()=>({left:150,top})};
    const ui={d:new EventTarget(),cv,preserveView:true};
    const view=createViewport(()=>({}),ui,1000,800,()=>{},()=>undefined);
    return {ui,view};
  }
  const a=pane(120,500),b=pane(192,390);
  observers[0]();
  a.view.fit([153,87,96,80]);
  const first=a.view.capture();
  b.view.restore(first);
  observers[1]();
  assert.deepEqual(b.view.capture(),first);
  b.view.fit([370,200,160,125]);
  const second=b.view.capture();
  assert.notDeepEqual(second,first);
  a.view.restore(second);
  observers[0]();
  assert.deepEqual(a.view.capture(),second);
  for(const {ui} of [a,b])ui.d.dispatchEvent(new Event("close"));
});
