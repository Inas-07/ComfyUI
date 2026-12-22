// Keep the full source and its caption together, outside the exported workflow.
// A cropped preview cannot be used to adjust the selection on the next visit.
const temporary=new WeakMap();

function access(key,record){
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open("character_atelier.captions",1);
    open.onupgradeneeded=()=>open.result.createObjectStore("last");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      try{
        const tx=db.transaction("last",record?"readwrite":"readonly");
        const store=tx.objectStore("last");
        const request=record?store.put(record,key):store.get(key);
        tx.oncomplete=()=>resolve(request.result);
        tx.onabort=()=>reject(tx.error);
      }catch(error){reject(error)}
      finally{db.close()}
    };
  });
}

export function captionHistory(node,user){
  const key=JSON.stringify([user||"",node.graph?.id,node.type,node.id]);
  const persistent=node.graph?.id&&node.id!=null&&node.id!==-1;
  return {
    async read(){
      const entry=temporary.get(node);
      if(entry?.key===key)return entry.record;
      if(!persistent)return;
      try{return await access(key)}
      catch(error){console.warn("无法读取上次反推",error)}
    },
    async save(record){
      // Cover an immediate reopen and browsers with storage disabled or full.
      const entry={key,record};
      temporary.set(node,entry);
      if(!persistent)return false;
      try{
        await access(key,record);
        if(temporary.get(node)===entry)temporary.delete(node);
        return true;
      }catch(error){
        console.warn("上次反推仅在当前页面保留",error);
        return false;
      }
    }
  };
}

export function validCaption(record,width,height){
  if(typeof record.text!=="string"||!record.text.trim()||typeof record.name!=="string")return false;
  const {rect}=record;
  if(rect===null)return true;
  if(!Array.isArray(rect)||rect.length!==4||!rect.every(Number.isInteger))return false;
  const [x,y,w,h]=rect;
  return x>=0&&y>=0&&w>=2&&h>=2&&x+w<=width&&y+h<=height;
}
