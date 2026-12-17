// Catmull-Rom paths let the same tool draw a precise preset or a freehand line.
// The mask includes breathing room for contact shadows outside the actual cord.
function curve(points){
  const nodes=[],last=points.length-1;
  for(let i=0;i<last;i++){
    const a=points[Math.max(0,i-1)],b=points[i],c=points[i+1],d=points[Math.min(last,i+2)];
    const steps=Math.ceil(Math.hypot(c[0]-b[0],c[1]-b[1])*1.6);
    for(let j=0;j<steps;j++){
      const t=j/steps,u=t*t,v=t*u;
      nodes.push([0,1].map(k=>b[k]+.5*((c[k]-a[k])*t+(2*a[k]-5*b[k]+4*c[k]-d[k])*u+
        (3*b[k]-a[k]-3*c[k]+d[k])*v)))
    }
  }
  nodes.push(points[last]);
  let distance=0;
  return nodes.map(([x,y],i)=>{
    const a=nodes[Math.max(i-1,0)],b=nodes[Math.min(i+1,nodes.length-1)];
    const dx=b[0]-a[0],dy=b[1]-a[1],r=Math.hypot(dx,dy)||1;
    distance+=Math.hypot(x-a[0],y-a[1]);
    return {x,y,nx:-dy/r,ny:dx/r,distance}
  })
}

function strand(area,sketch,points,width,color){
  if(points.length<2)return;
  const rows=curve(points);
  const mid=rows[rows.length>>1],direction=mid.ny+.28*mid.nx<0?1:-1;
  const path=(h=0,dy=0)=>{
    const p=new Path2D();
    for(const {x,y,nx,ny} of rows){
      p.lineTo(x+direction*h*width*nx,y+direction*h*width*ny+dy)
    }
    return p
  };
  const line=path(),mask=area.getContext('2d');
  mask.save();mask.strokeStyle='#ff374f';mask.lineJoin=mask.lineCap='round';
  mask.lineWidth=width*2.15+3;mask.stroke(line);mask.restore();
  const c=sketch.getContext('2d');
  c.save();c.lineCap=c.lineJoin='round';
  function stroke(p,tint,w){c.strokeStyle=tint;c.lineWidth=w;c.stroke(p)}
  for(const [amount,fade] of [[1.51,'14'],[1.32,'25'],[1.10,'67']]){
    stroke(path(0,width*.31),'#300d21'+fade,width*amount)
  }
  stroke(line,'#390f1f',width+1.7);stroke(line,color,width);
  stroke(path(-.24),'#29051991',width*.47);
  stroke(path(.075),'#ffb09342',width*.57);
  stroke(path(.25),'#ffedde75',width*.117);
  let next=width*.41;
  for(const {x,y,nx,ny,distance} of rows){
    if(distance<next)continue;
    next+=width*.74;
    c.save();c.translate(x,y);c.rotate(Math.atan2(-nx,ny));c.scale(width,width);
    c.scale(1,-direction);
    c.lineWidth=.092;c.strokeStyle='#3a0a208f';
    c.beginPath();c.moveTo(-.34,.45);c.bezierCurveTo(.04,.26,-.04,-.26,.34,-.45);c.stroke();
    c.strokeStyle='#ffe1b972';c.lineWidth=.079;
    c.beginPath();c.moveTo(.035,-.04);c.quadraticCurveTo(.12,-.31,.35,-.35);c.stroke();
    c.restore()
  }
  c.restore()
}

export const redCord='#bb1931';
export function drawCord(area,sketch,pts,width,color=redCord){
  // Resample a freehand stroke so pointer event frequency does not set the twist spacing.
  const control=[pts[0]];
  for(const p of pts.slice(1)){
    const q=control.at(-1);
    if(Math.hypot(p[0]-q[0],p[1]-q[1])>Math.max(width*.55,2))control.push(p)
  }
  if(control.at(-1)!==pts.at(-1))control.push(pts.at(-1));
  strand(area,sketch,control,width,color)
}

// Only drawn on the 1673 x 2047 bundled illustration. The coat hangs off the
// shoulders, so both turns end on the inner shirt sleeves.
export function drawWrap(area,sketch){
  const cord=(w,...p)=>strand(area,sketch,p,w,redCord);
  // The cuff on the left of the image comes forward under the clipboard.
  cord(8.1,[994,612],[989,615],[995,621],[1024,630],[1057,635],[1108,637],[1153,649],[1190,660],[1258,673],[1310,670],[1360,659],[1381,650],[1383,644],[1380,641]);
  cord(8.6,[1003,626],[999,629],[1011,635],[1040,642],[1070,645],[1105,648],[1153,660],[1188,670],[1244,682],[1299,683],[1354,676],[1381,666],[1384,659],[1381,656]);
  cord(7.7,[1011,639],[1009,643],[1024,650],[1060,655],[1106,660],[1155,671],[1189,675],[1251,675],[1305,671],[1353,669],[1383,679],[1385,674]);
  // Crossing turns over the two sleeves.
  cord(7.9,[990,615],[996,611],[1015,615],[1045,628],[1071,643],[1104,657],[1155,671],[1186,674]);
  cord(7.9,[1189,664],[1246,676],[1309,684],[1353,686],[1381,680],[1385,675]);
  // Loose ends, under the central lashing.
  cord(7.4,[1184,675],[1179,689],[1166,705],[1151,721],[1142,745],[1130,764],[1109,778]);
  cord(7.6,[1198,673],[1195,693],[1184,717],[1187,743],[1181,777],[1165,805],[1164,816]);
  // Two interlocking bights and the final turns.
  cord(8.1,[1174,656],[1186,649],[1203,650],[1214,660],[1210,676],[1192,686],[1175,682],[1166,669],[1174,656]);
  cord(8,[1172,657],[1185,670],[1205,681],[1219,676],[1215,661],[1199,657],[1183,673],[1174,688]);
  cord(7.7,[1189,649],[1182,659],[1178,672],[1178,682]);
  cord(7.8,[1197,649],[1190,660],[1186,675],[1186,684]);
  cord(7.3,[1204,653],[1198,663],[1195,675],[1195,684])
}
