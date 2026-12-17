// Separate sampling, guide construction and final colour correction.
// All buffers use unpremultiplied sRGB bytes. Masks are one byte per pixel.
const clip=(x,min=0,max=1)=>Math.min(max,Math.max(min,x));
const mix=(a,b,t)=>a+(b-a)*t;
const luma=(d,i=0)=>.25*d[i]+.625*d[i+1]+.125*d[i+2];
const quant=(sorted,t)=>sorted[Math.round(t*(sorted.length-1))];
function median(a){return quant(a.sort((x,y)=>x-y),.5)}
const byChannel=points=>[0,1,2].map(k=>median(points.map(p=>p[k])));

export function readPalette(rgba,selection){
  if(rgba.length!==selection.length*4)throw Error('取色区域和原图大小不一致。');
  const colors=[];
  for(let i=0;i<selection.length;i++){
    const k=4*i;
    if(selection[i]<128||rgba[k+3]<250)continue;
    const y=luma(rgba,k);
    if(y>8&&y<253)colors.push([rgba[k],rgba[k+1],rgba[k+2],y]);
  }
  if(colors.length<12)throw Error('请用绿色取色笔在原图皮肤上画几笔，避开透明处和纯白高光。');
  // Trim stray ink, cloth and speculars using the user's hue, never a fixed complexion.
  const mid=byChannel(colors),y0=median(colors.map(p=>p[3]));
  const dev=p=>Math.hypot(p[0]-p[1]-(mid[0]-mid[1]),p[2]-p[1]-(mid[2]-mid[1]));
  const limit=clip(median(colors.map(dev))*3.5,15,44);
  const clean=colors.filter(p=>dev(p)<=limit&&Math.abs(p[3]-y0)<66).sort((a,b)=>a[3]-b[3]);
  if(clean.length<12||clean.length<colors.length*.52)throw Error('取色混入过多杂色，请在同一角色皮肤内部重新取色。');
  const band=(start,end)=>byChannel(clean.slice(Math.floor(start*clean.length),Math.ceil(end*clean.length)));
  return [band(.02,.20),band(.38,.62),band(.80,.98)]
}
export function validPalette(p){
  return Array.isArray(p)&&p.length===3&&p.every(c=>Array.isArray(c)&&c.length===3&&
    c.every(n=>Number.isInteger(n)&&n>=0&&n<=255))
}
export function complexion(p){
  if(!validPalette(p))throw Error('缺少肤色，请在原图上取色或使用上次保存的肤色。');
  const [lo,mid,hi]=p.map(c=>luma(c));
  const dark=Math.min(lo,mid-12),bright=Math.max(hi,mid+8);
  const chroma=p.map(c=>c.map(v=>v-luma(c)));
  return {mid,bright,dark,rgb(y){
    const t=y<=mid?clip((y-dark)/(mid-dark)):1+clip((y-mid)/(bright-mid));
    const k=t>=1?1:0,shadow=clip((dark-y)/54),highlight=clip((y-bright)/(255-Math.min(bright,254)));
    return chroma[k].map((v,j)=>y+(mix(v,chroma[k+1][j],t-k)+[8,-3,-1][j]*shadow)*(1-highlight))
  }}
}

// Weighted, separable smoothing. Neither background RGB nor adjacent clothes
// can enter a masked pixel, even if the layer is almost transparent.
function smooth(values,mask,w,h,r){
  const n=w*h,temp=new Float32Array(n),out=new Float32Array(n);
  function pass(src,dst,rows,cols,dx,dy){
    for(let row=0;row<rows;row++){
      let sum=0,count=0;
      const start=row*dy;
      for(let col=-r;col<cols;col++){
        const i=start+col*dx,p=i+r*dx,q=i-(r+1)*dx;
        if(col+r<cols&&mask[p]){sum+=src[p];count++}
        if(col>r&&mask[q]){sum-=src[q];count--}
        if(col>=0&&mask[i])dst[i]=sum/count
      }
    }
  }
  pass(values,temp,h,w,1,w);pass(temp,out,w,h,w,1);
  return out
}

// Estimate changes in illumination along the limb independently of the
// cross-section. Ignore narrow occlusions such as straps when finding it.
export function skinGuide(source,mask,w,h,palette,kind){
  const tone=complexion(palette),out=new Uint8ClampedArray(source);
  if(mask.length!==w*h||source.length!==4*w*h)throw Error('肤色选区尺寸错误。');
  let x0=w,y0=h,x1=-1,y1=-1;
  const light=new Float32Array(w*h);
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const x=i%w,y=(i/w)|0;
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    light[i]=luma(source,i*4)
  }
  if(x1<x0)throw Error('请用橙色画出新露出的皮肤，绿色取色区会被锁定。');
  const horizontal=x1-x0>y1-y0,rows=horizontal?w:h,cols=horizontal?h:w;
  const idx=(row,col)=>horizontal?col*w+row:row*w+col;
  const width=Math.min(x1-x0+1,y1-y0+1),length=Math.max(x1-x0+1,y1-y0+1);
  const sheer=kind==='sheer',r=clip(Math.round(length/405),1,5);
  const levels=sheer?smooth(smooth(light,mask,w,h,r),mask,w,h,r):light;
  const stats=[],active=[];
  for(let a=0;a<rows;a++){
    const values=[];
    let l=cols,b=-1;
    for(let j=0;j<cols;j++)if(mask[idx(a,j)]>50){
      values.push(levels[idx(a,j)]);l=Math.min(j,l);b=j
    }
    if(!values.length)continue;
    values.sort((u,v)=>u-v);
    const q={a,l,b,low:quant(values,.1),high:quant(values,.85),count:values.length};
    stats[a]=q;active.push(q)
  }
  if(!active.length)throw Error('请涂实新皮肤选区。');
  const highs=active.map(s=>s.high).sort((a,b)=>a-b),base=quant(highs,.22),top=quant(highs,.9);
  const span=Math.max(35,top-base),extent=clip(Math.round(length*.065),6,110);
  for(const {a,l,b} of active){
    let high=0,low=0,num=0,center=0,diameter=0;
    for(let z=Math.max(0,a-extent);z<=Math.min(rows-1,a+extent);z++){
      const s=stats[z];if(!s)continue;
      const weight=(extent+1-Math.abs(z-a))*Math.sqrt(s.count);
      high+=s.high*weight;low+=s.low*weight;num+=weight
      center+=(s.l+s.b)*.5*weight;diameter+=(s.b-s.l+1)*weight;
    }
    high/=num;low/=num;
    for(let j=l;j<=b;j++){
      const i=idx(a,j),k=i*4;
      if(!mask[i])continue;
      const pos=(j-l+.5)/(b-l+1);
      let y;
      if(sheer){
        const lift=clip((high-base)/span);
        const gain=clip(42/Math.max(12,high-low),.63,1.42);
        const u=clip(.5+(j-center/num)/Math.max(b-l+1,diameter/num));
        const volume=(1-Math.pow(2*u-1,2))*clip(1-(high-low)/60);
        y=tone.mid-21+lift*(tone.bright-tone.mid+10)+(levels[i]-high)*gain+volume*19;
        y=Math.max(tone.mid-112,y);
      }else{
        // New tissue under opaque fabric: disregard the old folds and paint
        // a soft cylindrical guide. Darken the inner lip of the opening.
        const radius=clip(Math.round(width*.065),2,12);
        let edge=0;
        for(const [dx,dy] of [[0,-1],[-1,0],[1,0],[0,1]]){
          for(let step=1;step<=radius;step++){
            const x=i%w+dx*step,y=(i/w|0)+dy*step;
            if(x<0||y<0||x>=w||y>=h||mask[y*w+x]<96){
              edge=Math.max(edge,(1-step/(radius+1))*(dy<0?1:.6));break
            }
          }
        }
        y=tone.mid+5-26*Math.pow(Math.abs(2*pos-1),2)-38*edge
      }
      out.set(tone.rgb(y),k)
    }
  }
  return out
}

// Maintain skin midtones while keeping the sampler's shading and fine detail.
// For a tear, reject light threads, neutral fabric and ink inside the opening.
export function matchSkin(pixels,guide,mask,palette,kind){
  const tone=complexion(palette),sheer=kind==='sheer',diff=[];
  const affinity=(p,k)=>{
    if(sheer)return 1;
    const r=p[k]-p[k+1],b=p[k+2]-p[k+1];
    const c=tone.rgb(luma(p,k)),u=c[0]-c[1],v=c[2]-c[1],size=Math.hypot(u,v);
    const sim=size<5?1:clip(((r*u+b*v)/(size*size)-.14)*2.4);
    return sim*clip((luma(p,k)-tone.mid+113)/42)
  };
  for(let i=0;i<mask.length;i++){
    const k=i*4;
    if(mask[i]>=150&&affinity(pixels,k)>.65)diff.push(luma(guide,k)-luma(pixels,k))
  }
  const shift=diff.length?clip(median(diff),-36,36):0;
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const k=i*4,f=affinity(pixels,k);
    const y=luma(pixels,k)+shift;
    const rgb=tone.rgb(sheer?mix(luma(guide,k),y,.43):y);
    for(let c=0;c<3;c++)pixels[k+c]=mix(pixels[k+c],rgb[c],f*(sheer?.96:.94))
  }
  return pixels
}
