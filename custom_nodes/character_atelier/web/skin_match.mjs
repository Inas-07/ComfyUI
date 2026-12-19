import {readPalette} from "./skin.mjs";

export const memoryKey="atelier_native_palette";
export const formatPalette=tones=>tones.map(rgb=>"#"+rgb.map(n=>n.toString(16).padStart(2,"0")).join("")).join(" ").toUpperCase();
export function validTones(text){
  const parts=String(text||"").trim().split(/\s+/);
  return parts.length===3&&parts.every(v=>/^#?[a-f\d]{6}$/i.test(v));
}

// Look for several adjoining patches with similar chroma and varying light.
// Only a suggestion: unusually colored skin or warm fabric can confuse it.
export function suggestSamples(pixels,w,h,edit){
  if(pixels.length!==4*w*h||edit.length!==4*w*h)throw Error("图像与选区尺寸不符。");
  const step=Math.max(3,Math.ceil(Math.max(w,h)/320));
  const cols=Math.floor(w/step),rows=Math.floor(h/step),cells=new Array(cols*rows);
  for(let row=1;row<rows-1;row++)for(let col=1;col<cols-1;col++){
    const x=col*step,y=row*step;
    let lo=256,hi=0,red=0,warm=0,light=0,ok=true;
    for(let j=y;j<y+step&&ok;j++)for(let i=x;i<x+step;i++){
      const k=(j*w+i)*4,r=pixels[k],g=pixels[k+1],b=pixels[k+2];
      const a=r-g,c=g-b,l=(2*r+5*g+b)/8;
      if(edit[k+3]||pixels[k+3]<250||l<38||l>248||a<6||a>99||
         r-b<7||r-b>Math.min(134,r*.68)||c< -9||c>a*.96+6){
        ok=false;break;
      }
      lo=Math.min(l,lo);hi=Math.max(l,hi);
      if(hi-lo>31){ok=false;break}
      red+=a;warm+=c;light+=l;
    }
    const count=step*step;
    if(ok)cells[row*cols+col]={x,y,u:red/count,v:warm/count,l:light/count};
  }
  let best=null,score=0;
  for(let k=0;k<cells.length;k++){
    if(!cells[k])continue;
    const queue=[k],group=[cells[k]];cells[k]=null;
    for(let p=0;p<queue.length;p++){
      const a=group[p],index=queue[p];
      for(const next of [index-cols,index+cols,index-1,index+1]){
        const b=cells[next];
        if(!b||Math.abs(a.l-b.l)>35||Math.hypot(a.u-b.u,a.v-b.v)>21)continue;
        queue.push(next);group.push(b);cells[next]=null;
      }
    }
    if(group.length<6||group.length>cells.length*.45)continue;
    group.sort((a,b)=>a.l-b.l);
    const span=group[Math.floor(group.length*.94)].l-group[Math.floor(group.length*.06)].l;
    if(span<6||span>104)continue;
    const y=group.reduce((sum,p)=>sum+p.y,0)/group.length;
    // Favor useful variation and upper-body samples, without ruling out a hand.
    const rank=Math.log1p(Math.min(160,group.length))*(1.55-y/h)*Math.min(1,span/15);
    if(rank>score){best=group;score=rank}
  }
  if(!best)return null;
  const samples=best.filter((p,i)=>i%Math.ceil(best.length/100)===0);
  const points=new Uint8Array(w*h);
  for(const {x,y} of samples){
    for(let j=y;j<y+step;j++)points.fill(255,j*w+x,j*w+x+step);
  }
  try{
    const tones=readPalette(pixels,points);
    return {samples,step,tones};
  }catch{return null}
}
