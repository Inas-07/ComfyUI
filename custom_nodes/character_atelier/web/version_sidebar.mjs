import {action,createVersionTree,el,libraryEvents,loadLibraryStyle,service} from "./versions.mjs?rev=20261222.3";
import {showVersions} from "./exchange.mjs?rev=20261226.2";

const id="atelier-versions";

function mount(host,app,api){
  host.replaceChildren();
  const d=el(host,"section","av av-dock");
  d.setAttribute("aria-label","图像版本树");
  const head=el(d,"header");
  el(head,"strong","","图像版本树");
  const refresh=action(head,"刷新",()=>reload());
  const expand=action(head,"展开",()=>open());
  expand.title="打开完整版本树";
  const nav=el(d,"div","av-nav");
  const status=el(d,"div","av-side-status");
  status.setAttribute("role","status");
  let selected,waiting=false,timer,revision=0;
  const tree=createVersionTree({d,nav,api,sidebar:true,select:open,
    retry:async()=>{await service(api,"retry",{});await reload()}});
  function highlight(){
    for(const b of nav.querySelectorAll(".av-row"))
      b.setAttribute("aria-current",String(b.dataset.key===selected));
  }
  async function open(row){
    if(waiting)return;
    waiting=true;tree.hide();
    if(row){selected=row.id;highlight()}
    try{await showVersions(app,api,{preferred:selected})}
    finally{waiting=false}
  }
  async function reload(){
    const token=++revision;
    refresh.disabled=true;
    status.textContent="正在读取版本…";
    try{
      const data=await service(api);
      if(token!==revision)return;
      const scroll=nav.scrollTop;
      tree.render(data);highlight();
      nav.scrollTop=scroll;
      status.textContent="悬停预览 · 点击版本查看成品与续修";
    }catch(e){
      if(token===revision)status.textContent="读取失败，可点刷新重试。"+e.message;
    }finally{
      if(token===revision)refresh.disabled=false;
    }
  }
  function schedule(){
    clearTimeout(timer);
    timer=setTimeout(reload,350);
  }
  api.addEventListener("execution_success",schedule);
  libraryEvents.addEventListener("change",schedule);
  reload();
  return {d,destroy(){
    ++revision;
    clearTimeout(timer);
    api.removeEventListener("execution_success",schedule);
    libraryEvents.removeEventListener("change",schedule);
    tree.hide();d.remove();
  }};
}

export function installVersionSidebar(app,api){
  const manager=app.extensionManager;
  const tabs=manager?.sidebarTab;
  const owner=tabs?.registerSidebarTab?tabs:manager;
  if(!owner?.registerSidebarTab)return;
  const existing=tabs?.sidebarTabs||manager.getSidebarTabs?.()||[];
  if(existing.some(tab=>tab.id===id))return;
  loadLibraryStyle();
  let pane;
  owner.registerSidebarTab({
    id,type:"custom",icon:"av-branch-icon",title:"图像版本树",label:"版本树",tooltip:"图像版本树",
    render(host){
      if(pane?.d.parentElement===host)return;
      pane?.destroy();pane=mount(host,app,api);
    },
    destroy(){pane?.destroy();pane=undefined}
  });
}
