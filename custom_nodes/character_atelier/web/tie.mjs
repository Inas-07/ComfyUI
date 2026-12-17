export function necktie(s,area,sketch){
  const [x,y]=s.pts[0],length=Math.max(1,s.pts.at(-1)[1]-y),width=s.size;
  const d=new Path2D('M-5 0 Q-12 6 -13 32 C-18 104 -18 158 -23 218 L0 242 L23 218 Q17 126 13 32 Q11 11 5 0 Z');
  for(const layer of [area,sketch]){
    const c=layer.getContext('2d');c.save();c.translate(x,y);c.scale(width/46,length/242);
    c.lineJoin='round';
    if(layer===area){
      c.strokeStyle=c.fillStyle='#ff374f';c.lineWidth=10;c.fill(d);c.stroke(d);
    }else{
      const g=c.createLinearGradient(0,0,-8,242);
      for(const [offset,value] of [[0,'#18171e'],[.12,'#50505e'],[.27,'#828392'],[.39,'#595a69'],[.58,'#25242e'],[.88,'#343340'],[1,'#434353']])g.addColorStop(offset,value);
      c.fillStyle=g;c.fill(d);c.lineWidth=1.45;c.strokeStyle='#14131b';c.stroke(d);c.clip(d);
      for(const [color,path] of [
        ['#080812a0','M-3 -1 Q-7 20 -12 38 Q0 25 -1 3Z'],
        ['#04050eab','M1 -2 Q4 14 -2 36 Q11 27 5 0Z'],
        ['#bcbdd526','M-30 151 Q6 211 29 191 L24 223 Q-9 214 -30 151Z'],
        ['#f8f8ff33','M13 37 Q16 190 23 220 L26 210 L15 22Z']
      ]){c.fillStyle=color;c.fill(new Path2D(path))}
    }
    c.restore()
  }
}
