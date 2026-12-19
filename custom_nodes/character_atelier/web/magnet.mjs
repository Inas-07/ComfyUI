// Sample gradients at pixel boundaries. Cache only the tiles near the cursor.
export function edgeTracer(width,height,read){
  const size=128,tiles=new Map(),stride=Math.ceil((width+1)/size);
  let lastKey=-1,last;
  function tile(tx,ty){
    const key=ty*stride+tx;
    if(lastKey===key)return last;
    let edges=tiles.get(key);
    if(!edges){
      const d=read(tx*size-1,ty*size-1,size+1,size+1);
      edges=new Int16Array(size*size*2);
      for(let y=0;y<size;y++)for(let x=0;x<size;x++){
        const i=(y*(size+1)+x)*4,j=i+4*(size+1),out=(y*size+x)*2;
        let best=0;
        // The strongest RGB or alpha channel also sees equal-luma color edges.
        for(let c=0;c<4;c++){
          const a=d[i+c],b=d[i+c+4],u=d[j+c],v=d[j+c+4];
          const dx=b+v-a-u,dy=u+v-a-b,power=dx*dx+dy*dy;
          if(power>best){best=power;edges[out]=dx;edges[out+1]=dy}
        }
      }
      if(tiles.size>=64)tiles.delete(tiles.keys().next().value);
      tiles.set(key,edges);
    }
    lastKey=key;return last=edges;
  }
  function strength(x,y,nx,ny){
    if(x<0||y<0||x>width||y>height)return -100;
    const t=tile(Math.floor(x/size),Math.floor(y/size)),i=((y%size)*size+x%size)*2;
    const a=t[i],b=t[i+1];
    const gradient=nx==null?Math.sqrt(a*a+b*b):Math.abs(a*nx+b*ny);
    return Math.min(1,Math.max(0,(gradient-20)/240));
  }
  function snap([x,y],radius){
    let best=.035,point=[x,y];
    if(radius>0){
      const limit=radius*radius;
      for(let j=Math.max(0,Math.ceil(y-radius));j<=Math.min(height,y+radius);j++){
        for(let i=Math.max(0,Math.ceil(x-radius));i<=Math.min(width,x+radius);i++){
          const distance=(x-i)**2+(y-j)**2;
          if(distance>limit)continue;
          const score=strength(i,j)-.8*distance/limit;
          if(score>best){best=score;point=[i,j]}
        }
      }
    }
    return point;
  }
  // For each step along the chord, choose a lateral offset. Backtrack the
  // lowest-cost continuous seam through the band, fixing both endpoints.
  function trace(from,to,radius){
    const dx=to[0]-from[0],dy=to[1]-from[1],len=Math.hypot(dx,dy);
    if(!radius||len<2)return [to];
    const steps=Math.min(4096,Math.ceil(len)),nx=-dy/len,ny=dx/len;
    const r=Math.min(radius,Math.ceil(len/2)),cols=r*2+1;
    let prev=new Float32Array(cols),next=new Float32Array(cols);
    const via=new Int8Array((steps+1)*cols);
    prev.fill(Infinity);prev[r]=0;
    for(let s=1;s<=steps;s++){
      const x=from[0]+dx*s/steps,y=from[1]+dy*s/steps;
      const span=Math.min(s,steps-s,r);
      next.fill(Infinity);
      for(let offset=-span;offset<=span;offset++){
        const j=offset+r,px=Math.round(x+nx*offset),py=Math.round(y+ny*offset);
        if(px<0||py<0||px>width||py>height)continue;
        let cost=prev[j],dir=0;
        if(j>0&&prev[j-1]+.13<cost){cost=prev[j-1]+.13;dir=-1}
        if(j+1<cols&&prev[j+1]+.13<cost){cost=prev[j+1]+.13;dir=1}
        next[j]=cost+.42*(offset/r)**2-strength(px,py,nx,ny);
        via[s*cols+j]=dir;
      }
      const swap=prev;prev=next;next=swap;
    }
    const path=new Array(steps);
    let offset=0;
    for(let s=steps;s>0;s--){
      // An in-bounds rounded sample can still lie a fraction outside the image.
      const x=from[0]+dx*s/steps+nx*offset,y=from[1]+dy*s/steps+ny*offset;
      path[s-1]=[Math.max(0,Math.min(width,x)),Math.max(0,Math.min(height,y))];
      offset+=via[s*cols+offset+r];
    }
    path[steps-1]=to;
    return path;
  }
  return {snap,trace};
}

const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export function magneticLasso(img,view,radius,changed){
  const w=img.width,h=img.height;
  const scratch=document.createElement("canvas"),ctx=scratch.getContext("2d",{willReadFrequently:true});
  const edges=edgeTracer(w,h,(x,y,width,height)=>{
    scratch.width=width;scratch.height=height;
    ctx.drawImage(img,-x,-y);
    return ctx.getImageData(0,0,width,height).data;
  });
  return vertexPath(img,view,changed,{edges,radius});
}

export function polygonLasso(img,view,changed){
  return vertexPath(img,view,changed,null);
}

// Both tools share closure, undo and rasterization. Polygon vertices come
// exclusively from clicks; even the closing edge is a straight segment.
function vertexPath(img,view,changed,magnet){
  const w=img.width,h=img.height;
  let pins=[],parts=[],ghost=[],cursor,down,origin,closed=false;
  const clip=([x,y])=>[Math.max(0,Math.min(w,x)),Math.max(0,Math.min(h,y))];
  // A strong edge can move the first anchor several pixels from the mouse.
  // Let users return to either the visible pin or the original click.
  const nearStart=p=>pins.length>=3&&Math.min(distance(p,pins[0]),distance(p,origin))<=Math.min(16,10/view.scale);
  const step=()=>Math.min(36,Math.max(4,22/view.scale));
  function canClose(){
    if(pins.length<3)return false;
    if(magnet)return true;
    const [[x,y],[a,b]]=pins;
    return pins.some(([u,v])=>Math.abs((a-x)*(v-y)-(b-y)*(u-x))>1e-6);
  }
  function segment(a,b,free){
    return magnet&&!free?magnet.edges.trace(a,b,magnet.radius()):[b];
  }
  function preview(p,free){
    cursor=nearStart(p)?pins[0]:magnet&&!free?magnet.edges.snap(p,magnet.radius()):p;
    ghost=pins.length?segment(pins.at(-1),cursor,free):[];
  }
  function pin(){
    if(pins.length&&distance(pins.at(-1),cursor)<.65)return;
    if(pins.length)parts.push(ghost);
    pins.push(cursor);ghost=[];changed();
  }
  function close(free=false){
    if(closed||!canClose())return;
    const path=magnet?[pins[0],...parts.flat(),...segment(pins.at(-1),pins[0],free)]:pins;
    let x=w,y=h,right=0,bottom=0;
    for(const [a,b] of path){
      x=Math.min(x,Math.floor(a));y=Math.min(y,Math.floor(b));
      right=Math.max(right,Math.ceil(a));bottom=Math.max(bottom,Math.ceil(b));
    }
    if(right<=x||bottom<=y)return;
    const shape=document.createElement("canvas");
    shape.width=right-x;shape.height=bottom-y;
    const g=shape.getContext("2d");
    g.beginPath();g.moveTo(path[0][0]-x,path[0][1]-y);
    for(const [a,b] of path)g.lineTo(a-x,b-y);
    g.closePath();g.fillStyle="#3adbff";g.fill("evenodd");
    closed=true;ghost=[];cursor=down=null;
    changed({canvas:shape,rect:[x,y,shape.width,shape.height]});
  }
  function clear(){
    pins=[];parts=[];ghost=[];cursor=down=origin=null;closed=false;
  }
  function undo(){
    if(!closed){pins.pop();parts.pop()}
    closed=false;cursor=down=null;ghost=[];changed();
  }
  function follow(p,e,drag){
    if(closed||(!drag&&e.buttons))return false;
    if(!drag&&(p[0]<0||p[0]>w||p[1]<0||p[1]>h)){
      cursor=null;ghost=[];return true;
    }
    p=clip(p);preview(p,e.altKey);
    if(!magnet||!pins.length||nearStart(p))return true;
    const d=distance(pins.at(-1),p);
    // Hovering can follow a detected edge. In flat areas require a click or drag.
    if(d>=step()&&(drag||(!e.altKey&&d<step()*2&&cursor!==p)))pin();
    return true;
  }
  return {
    clear,undo,close,
    get count(){return pins.length},
    get canClose(){return canClose()&&!closed},
    get closed(){return closed},
    get focus(){
      if(!pins.length)return;
      let l=w,t=h,r=0,b=0;
      for(const [x,y] of pins){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
      const m=Math.max(36,Math.max(r-l,b-t)*.2);
      return [l-m,t-m,r-l+2*m,b-t+2*m];
    },
    start(p,e){
      if(e.button===2){undo();return}
      if(closed||e.button!==0||p[0]<0||p[1]<0||p[0]>w||p[1]>h)return;
      if(nearStart(p)){close(e.altKey);return}
      if(!magnet&&pins.length===2&&distance(p,pins[0])<.65)return;
      if(!pins.length)origin=p;
      down={free:e.altKey};preview(p,e.altKey);pin();
    },
    hover(p,e){return follow(p,e,false)},
    move(p,e){
      if(!down)return;
      down.free=e.altKey;down.last=clip(p);follow(p,e,true);
    },
    end(){
      if(magnet&&down?.last){
        if(nearStart(down.last))close(down.free);
        else if(cursor&&distance(cursor,pins.at(-1))>=2)pin();
      }
      down=null;
    },
    draw(g,k){
      if(closed)return;
      g.save();g.lineJoin=g.lineCap="round";
      function line(points,live){
        g.beginPath();g.moveTo(...points[0]);
        for(const p of points)g.lineTo(...p);
        g.lineWidth=3.5/k;g.strokeStyle="#10202e";g.stroke();
        g.lineWidth=1.7/k;g.strokeStyle=live?"#ffe69a":"#55f1ea";g.stroke();
      }
      if(pins.length){
        if(!magnet&&pins.length>=2&&cursor&&!nearStart(cursor)){
          g.save();g.beginPath();g.moveTo(...cursor);g.lineTo(...pins[0]);
          g.setLineDash([5/k,5/k]);g.strokeStyle="#bcf4ff";g.lineWidth=1.25/k;g.stroke();g.restore();
        }
        line([pins[0],...parts.flat()],false);
        if(ghost.length)line([pins.at(-1),...ghost],true);
      }
      function dot(p,r,color){
        g.beginPath();g.arc(...p,r/k,0,Math.PI*2);
        g.fillStyle=color;g.fill();g.lineWidth=1.4/k;g.strokeStyle="#10202e";g.stroke();
      }
      pins.forEach((p,i)=>dot(p,i?3:5,i?"#edffff":"#58eee9"));
      if(cursor){
        g.beginPath();g.arc(...cursor,nearStart(cursor)?9/k:5/k,0,Math.PI*2);
        g.lineWidth=1.6/k;g.strokeStyle="#ffe69a";g.stroke();
      }
      g.restore();
    }
  };
}
