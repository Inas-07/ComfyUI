// Radial inverse remap in original image coordinates, matching folds.warp.
// Only the patch around the destination of a drag needs to be recomputed.
export function displacement(stroke,w,h){
  const clip=([x,y])=>[Math.max(0,Math.min(w,x)),Math.max(0,Math.min(h,y))];
  return [...clip(stroke.pts[0]),...clip(stroke.pts.at(-1)),Math.max(1,stroke.size/2)];
}

export function warpEditor(img){
  const w=img.width,h=img.height;
  const preview=Object.assign(document.createElement("canvas"),{width:w,height:h});
  const g=preview.getContext("2d",{willReadFrequently:true});
  function apply(ctx,[a,b,x,y,r],base){
    const l=Math.max(0,Math.floor(x-r)),t=Math.max(0,Math.floor(y-r));
    const rw=Math.min(w,Math.ceil(x+r))-l,rh=Math.min(h,Math.ceil(y+r))-t;
    if(rw<=0||rh<=0)return;
    const fromX=Math.max(0,Math.floor(Math.min(a,x)-r-1)),fromY=Math.max(0,Math.floor(Math.min(b,y)-r-1));
    const sw=Math.min(w,Math.ceil(Math.max(a,x)+r+1))-fromX,sh=Math.min(h,Math.ceil(Math.max(b,y)+r+1))-fromY;
    const src=g.getImageData(fromX,fromY,sw,sh).data;
    const patch=ctx.createImageData(rw,rh);
    for(let j=0;j<rh;j++)for(let i=0;i<rw;i++){
      const u=l+i,v=t+j,f=Math.max(0,1-((u-x)**2+(v-y)**2)/(r*r))**2;
      const sx=Math.max(0,Math.min(sw-1,u-fromX+(a-x)*f));
      const sy=Math.max(0,Math.min(sh-1,v-fromY+(b-y)*f));
      const ix=Math.floor(sx),iy=Math.floor(sy),dx=sx-ix,dy=sy-iy;
      const p=(iy*sw+ix)*4,q=p+(ix+1<sw?4:0),row=iy+1<sh?4*sw:0;
      for(let c=0;c<4;c++){
        const s=p+c,z=q+c;
        patch.data[4*(j*rw+i)+c]=(1-dy)*((1-dx)*src[s]+dx*src[z])+dy*((1-dx)*src[s+row]+dx*src[z+row]);
      }
    }
    if(base)ctx.putImageData(patch,l,t);
    else{
      const tmp=Object.assign(document.createElement("canvas"),{width:rw,height:rh});
      tmp.getContext("2d").putImageData(patch,0,0);ctx.drawImage(tmp,l,t);
    }
  }
  return {
    rebuild(moves){
      g.clearRect(0,0,w,h);g.drawImage(img,0,0);
      for(const move of moves)apply(g,move,true);
    },
    draw(ctx,stroke,k){
      ctx.drawImage(preview,0,0);
      if(!stroke)return;
      const move=displacement(stroke,w,h);
      apply(ctx,move,false);
      ctx.beginPath();ctx.moveTo(move[0],move[1]);ctx.lineTo(move[2],move[3]);
      ctx.lineWidth=1.8/k;ctx.strokeStyle="#08ccd4";ctx.stroke();
    }
  };
}

export async function sleeveDemo(img,mask,ink){
  const res=await fetch(new URL("./fold_example.json",import.meta.url));
  if(!res.ok)throw Error("无法读取白袖示例。");
  const {mask:polygon,lines,moves}=await res.json();
  if(img.width!==1673||img.height!==2047)throw Error("请换回示例立绘或选择自己画选区。");
  const draw=(c,points)=>{
    c.beginPath();c.moveTo(...points[0]);for(const p of points.slice(1))c.lineTo(...p);
  };
  const m=mask.getContext("2d");m.fillStyle="#ff374f";draw(m,polygon);m.closePath();m.fill();
  const g=ink.getContext("2d");g.lineJoin=g.lineCap="round";g.lineWidth=3;g.strokeStyle="#6f6b86";
  for(const line of lines){draw(g,line);g.stroke()}
  return moves;
}
