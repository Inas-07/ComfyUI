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

export function skinPanel({ui,element,button,act,focusRef}){
  const bar=element(ui.d,"nav");ui.bar.after(bar);bar.className="ca-skin";
  element(ui.d,"style",`
.ca-native .ca-skin{background:#142e2c;border:1px solid #32635b;border-radius:9px;padding:9px 12px;gap:8px}
.ca-skin .ca-palette{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.ca-skin .ca-palette code{display:inline-flex;align-items:center;gap:5px;color:#ecf6f6;font:12px Consolas,monospace}
.ca-skin .ca-palette i{display:inline-block;width:23px;height:23px;border:1px solid #b8ceca7a;border-radius:5px}
.ca-skin output{color:#b6ede1;font-size:13px;flex-basis:100%}.ca-skin b{color:#ffb65e}.ca-skin em{color:#57dfb4;font-style:normal}
.ca-skin .ca-switch{display:flex;gap:8px;align-items:center}.ca-skin .ca-switch input{accent-color:#5bdab5}
`);
  element(bar,"b","左键 · 新皮肤");
  element(bar,"em","右键 · 取色并保护");
  const tab=element(bar,"label");tab.className="ca-switch";
  const single=element(tab,"input");single.type="checkbox";tab.append("左键改为取色");
  const buttons={};
  for(const name of ["自动取色","清除参考","记住肤色","使用记忆肤色"]){
    buttons[name]=button(bar,name,()=>act(name));
  }
  const locate=button(bar,"查看取色区",focusRef);
  const swatches=element(bar,"div");swatches.className="ca-palette";
  const info=element(bar,"output");info.setAttribute("aria-live","polite");
  bar.style.display="none";
  return {
    show(active){bar.style.display=active?"flex":"none";if(!active)single.checked=false},
    reference(e){return e.button===2||e.shiftKey||single.checked},
    update(text,message,hasRef){
      info.textContent=message;
      locate.disabled=!hasRef;
      buttons["记住肤色"].disabled=!validTones(text);
      swatches.replaceChildren();
      if(!validTones(text))return;
      text.trim().split(/\s+/).forEach((tone,i)=>{
        const code=element(swatches,"code");code.title=["暗部","中间色","亮部"][i];
        const hex="#"+tone.replace("#","").toUpperCase();
        element(code,"i").style.background=hex;code.append(hex);
      });
    }
  };
}
