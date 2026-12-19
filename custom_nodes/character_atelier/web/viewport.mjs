// The layer editor imports this controller directly. Its position and zoom
// must not depend on the version of the helpers supplied by the node toolbar.
export function createViewport(button,ui,width,height,draw,focus){
  const {cv,bar,viewBar=bar}=ui,g=cv.getContext("2d");
  let x=0,y=0,k=1,drag,space=false;
  let frame=0;
  const refresh=()=>{
    if(frame){cancelAnimationFrame(frame);frame=0}
    g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,cv.width,cv.height);
    if(!width||!height)return;
    if(ui.keepVisible){
      const constrain=(v,s,limit)=>Math.min(limit-Math.min(42,s/2),Math.max(Math.min(42,s/2)-s,v));
      x=constrain(x,width*k,cv.width);y=constrain(y,height*k,cv.height);
    }
    g.save();g.translate(x,y);g.scale(k,k);draw(g,k,x,y);g.restore()};
  const fit=(box=[0,0,width,height])=>{
    const [a,b,w,h]=box;
    if(!w||!h||!cv.width||!cv.height)return;
    k=Math.min(32,.96*Math.min(cv.width/w,cv.height/h));
    x=cv.width/2-(a+w/2)*k;y=cv.height/2-(b+h/2)*k;refresh()
  };
  const zoom=(m,a=cv.width/2,b=cv.height/2)=>{const t=Math.min(32,Math.max(.01,k*m))/k;
    x=a-(a-x)*t;y=b-(b-y)*t;k*=t;refresh()};
  button(viewBar,"全图",()=>fit());
  const local=button(viewBar,ui.focusLabel||"局部",()=>fit(focus()));
  button(viewBar,"−",()=>zoom(.8));button(viewBar,"＋",()=>zoom(1.25));
  button(viewBar,"1:1",()=>zoom(1/k));
  const view={
    local,fit,refresh,get scale(){return k},
    setSize(w,h){width=w;height=h;drag=null;fit()},
    // Anchor the image in screen space. Different layer toolbars can move
    // the canvas even when its dimensions and scale stay the same.
    capture(){
      if(!sized)return;
      const r=cv.getBoundingClientRect();
      return {left:r.left+x,top:r.top+y,scale:k};
    },
    restore(view){
      space=false;
      resizeCanvas(view);
    }
  };
  // Pointer capture can put the cursor outside the element. Keep subpixel precision
  // until the tool converts canvas coordinates to source pixels.
  const screen=e=>{
    const r=cv.getBoundingClientRect();
    return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];
  };
  const pos=([a,b])=>[(a-x)/k,(b-y)/k];
  let sized=false;
  function resizeCanvas(view){
    if(!cv.clientWidth||!cv.clientHeight)return;
    const dx=cv.clientWidth-cv.width,dy=cv.clientHeight-cv.height;
    if(dx)cv.width=cv.clientWidth;
    if(dy)cv.height=cv.clientHeight;
    if(view){
      const r=cv.getBoundingClientRect();
      x=view.left-r.left;y=view.top-r.top;k=view.scale;
      refresh();
    }else if(sized&&ui.preserveView){x+=dx/2;y+=dy/2;refresh()}
    else fit(ui.initialView?.()??focus());
    sized=true;
  }
  const resize=new ResizeObserver(()=>resizeCanvas());
  const redraw=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;refresh()})};
  resize.observe(cv);ui.d.addEventListener("close",()=>{resize.disconnect();cancelAnimationFrame(frame)});
  cv.onwheel=e=>{e.preventDefault();if(!drag&&e.deltaY)zoom(e.deltaY<0?1.18:1/1.18,...screen(e))};
  ui.d.addEventListener("keydown",e=>{
    if(e.code==="Space"&&!["TEXTAREA","SELECT"].includes(e.target.tagName)&&
        !(e.target.tagName==="INPUT"&&e.target.type!=="range")){
      e.preventDefault();space=true
    }
  });
  ui.d.onkeyup=e=>{if(e.code==="Space")space=false};
  const resetSpace=()=>{space=false};
  window.addEventListener("blur",resetSpace);
  ui.d.addEventListener("close",()=>window.removeEventListener("blur",resetSpace));
  cv.onpointerdown=e=>{
    if(drag||!e.isPrimary)return;
    e.stopPropagation();
    const p=screen(e);
    if(e.button===1)e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:p[0],y:p[1],pan:e.button===1||space||ui.pan};
    if(!drag.pan)ui.start?.(pos(p),e);
    else {ui.leave?.();cv.style.cursor="grabbing"}
    refresh()
  };
  cv.onpointermove=e=>{
    if(!drag){
      if(!space&&ui.hover?.(pos(screen(e)),e))redraw();
      return;
    }
    if(e.pointerId!==drag.id)return;
    e.stopPropagation();
    const p=screen(e);
    if(drag.pan){x+=p[0]-drag.x;y+=p[1]-drag.y;drag.x=p[0];drag.y=p[1]}
    else ui.move?.(pos(p),e);
    redraw()
  };
  cv.onpointerleave=()=>{if(!drag&&ui.leave?.())redraw()};
  cv.onlostpointercapture=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!drag.pan)ui.end?.();
    else cv.style.cursor=ui.pan?"grab":ui.cursor||"";
    drag=null;refresh()
  };
  ui.view=view;
  return view;
}
