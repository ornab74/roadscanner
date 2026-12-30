export function navigationDisplay(panel){
 const byId=id=>document.getElementById(id);
 const wake=byId('gpsWake');
 const compact=byId('gpsCompact');
 const float=byId('gpsFloat');
 const note=byId('gpsDisplayNote');
 let active=false,lock=null,revision=0,popup=null;
 const supportsWake=!!navigator.wakeLock?.request;
 wake.parentElement.hidden=!supportsWake;
 float.hidden=!window.documentPictureInPicture?.requestWindow;
 float.disabled=true;
 function release(){
  revision++;
  const previous=lock;
  lock=null;
  previous?.release().catch(()=>{});
 }
 async function syncWake(){
  release();
  if(!active||!supportsWake||!wake.checked||document.hidden)return;
  const ticket=revision;
  try{
   const next=await navigator.wakeLock.request('screen');
   if(ticket!==revision){await next.release();return;}
   lock=next;
   note.textContent='Screen kept awake. Locking the phone pauses GPS.';
   next.addEventListener('release',()=>{
    if(lock!==next)return;
    lock=null;
    note.textContent='Screen lock released by device. Keep the planner visible.';
   });
  }catch{
   if(ticket===revision)note.textContent='Keep awake unavailable. Keep the screen on manually.';
  }
 }
 wake.onchange=()=>{
  note.textContent='Keep the planner visible. Screen lock pauses GPS.';
  syncWake();
 };
 function compactView(small){
  panel.classList.toggle('nav-compact',small);
  compact.setAttribute('aria-pressed',String(small));
  panel.scrollTop=0;
 }
 compact.onclick=()=>compactView(!panel.classList.contains('nav-compact'));
 if(window.matchMedia?.('(max-width:800px), (max-height:530px)').matches)compactView(true);
 function refresh(){
  if(!popup||popup.closed)return;
  for(const id of ['gpsSignal','gpsTurnDistance','gpsInstruction','gpsRoadName','gpsRemaining','gpsRisk']){
   popup.document.getElementById(id).textContent=byId(id).textContent;
  }
 }
 function close(){
  popup?.close();
  popup=null;
  float.textContent='Float';
 }
 float.onclick=async()=>{
  if(popup){close();return;}
  if(!active)return;
  const main=document.querySelector('.planner-content');
  const native=!!document.fullscreenElement;
  if(native)main.classList.add('app-fullscreen');
  try{
   const win=await window.documentPictureInPicture.requestWindow({width:380,height:230});
   if(!active||document.hidden){win.close();return;}
   popup=win;
   const doc=win.document;
   doc.title='QRoadScan guidance';
   doc.body.className='nav-floating';
   const style=doc.createElement('link');
   style.rel='stylesheet';
   style.href=new URL('/pages/planner.css',location.origin).href;
   doc.head.append(style);
   for(const id of ['gpsSignal','gpsTurnDistance','gpsInstruction','gpsRoadName','gpsRemaining','gpsRisk']){
    const node=doc.createElement('div');
    node.id=id;
    doc.body.append(node);
   }
   float.textContent='Close float';
   win.addEventListener('pagehide',()=>{if(popup===win){popup=null;float.textContent='Float';}});
   refresh();
  }catch{
   note.textContent='Floating window unavailable. Try Compact view.';
  }finally{
   if(native&&document.fullscreenElement)main.classList.remove('app-fullscreen');
  }
 };
 return {
  start(){
   active=true;
   float.disabled=false;
   syncWake();
  },
  refresh,
  stop(){
   active=false;
   float.disabled=true;
   close();
   release();
   note.textContent='Keep the planner visible. Screen lock pauses GPS.';
  }
 };
}
