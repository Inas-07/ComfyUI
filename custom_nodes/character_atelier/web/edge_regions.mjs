// Non-semantic seeded partitioning. A path must cross neither a strong local
// edge nor a large color change relative to its starting pixel.
export function edgeRegions(data,w,h,points,box,tolerance=22){
  const n=w*h,rgba=new Uint8ClampedArray(n*4);
  if(!Number.isInteger(n)||n<1||n>1024*1024||data.length!==n*4)throw Error("分块图尺寸无效。");
  const [left,top,right,bottom]=box||[0,0,w-1,h-1];
  const seeds=points.slice();
  if(box&&!seeds.some(p=>p[2])){
    let nearest=Infinity,center;
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      if(data[4*(y*w+x)+3]<24)continue;
      const d=(x-(left+right)/2)**2+(y-(top+bottom)/2)**2;
      if(d<nearest){nearest=d;center=[x,y,1]}
    }
    if(center)seeds.unshift(center);
  }
  if(!seeds.some(p=>p[2]&&data[4*(p[1]*w+p[0])+3]>=24))throw Error("请在不透明的图像内部点选。");
  // Negative seeds go first so ties are excluded, not added.
  seeds.sort((a,b)=>a[2]-b[2]);
  const queue=new Int32Array(n),owner=new Uint8Array(n);
  const delta=(i,j)=>Math.max(Math.abs(data[i]-data[j]),Math.abs(data[i+1]-data[j+1]),
    Math.abs(data[i+2]-data[j+2]),Math.abs(data[i+3]-data[j+3]));
  for(const [channel,limit] of [tolerance,tolerance*.55,tolerance*1.65].entries()){
    owner.fill(0);let head=0,tail=0;
    for(let j=0;j<seeds.length;j++){
      const [x,y]=seeds[j],u=y*w+x;
      if(x<left||x>right||y<top||y>bottom||owner[u]||data[4*u+3]<24)continue;
      owner[u]=j+1;queue[tail++]=u;
    }
    while(head<tail){
      const p=queue[head++],tag=owner[p],[sx,sy,on]=seeds[tag-1],x=p%w,y=(p/w)|0;
      if(on)rgba[4*p+channel]=255;
      for(let k=0;k<4;k++){
        if((k===0&&x<=left)||(k===1&&x>=right)||(k===2&&y<=top)||(k===3&&y>=bottom))continue;
        const q=p+(k===0?-1:k===1?1:k===2?-w:w);
        if(owner[q]||data[4*q+3]<24||delta(p*4,q*4)>limit||delta((sy*w+sx)*4,q*4)>limit*2.4)continue;
        owner[q]=tag;queue[tail++]=q;
      }
    }
  }
  for(let i=3;i<rgba.length;i+=4)rgba[i]=255;
  return rgba;
}
