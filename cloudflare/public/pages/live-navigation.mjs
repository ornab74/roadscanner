import {api} from './common.mjs';

export function liveNavigation({ready,reportId,beforeStart,weather,micUnavailable}){
 const button=document.getElementById('gpsLiveStart');
 const status=document.getElementById('gpsLiveStatus');
 const indicator=button.closest?.('details')?.querySelector('summary span');
 const description=status.textContent;
 const commands=document.getElementById('gpsVoiceAsk');
 let current=null;
 let context='';
 function end(message='Live conversation ended.'){
  const call=current;
  if(!call)return;
  current=null;
  clearTimeout(call.timer);
  call.controller.abort();
  call.stream?.getTracks().forEach(track=>track.stop());
  call.peer.close();
  call.output.pause();
  call.output.srcObject=null;
  commands.disabled=false;
  button.textContent='Start live conversation';
  button.setAttribute?.('aria-pressed','false');
  if(indicator)indicator.textContent='AI-generated';
  status.textContent=message+' '+description;
 }
 function sendProgress(){
  const call=current;
  if(call?.channel.readyState!=='open'||!context)return;
  const message=context+' Weather: '+(call.forecast??'unavailable');
  call.updated=Date.now();
  if(message===call.sent)return;
  try{
   call.channel.send(JSON.stringify({type:'session.thinking.append',delegation_id:null,content:message}));
  }catch{
   end('Live route updates interrupted.');
   return;
  }
  call.sent=message;
 }
 async function refreshWeather(){
  const call=current;
  if(!call||!weather)return;
  const forecast=await weather();
  if(current!==call||!forecast)return;
  call.forecast=forecast;
  sendProgress();
 }
 function update(text,immediate=false,areaChanged=false){
  context=text.slice(0,420);
  if(current&&areaChanged)current.forecast=null;
  if(current&&(areaChanged||immediate||Date.now()-current.updated>=10000)){
   sendProgress();
   refreshWeather();
  }
 }
 function pause(paused){
  if(!current)return;
  current.output.muted=paused;
  for(const track of current.stream?.getAudioTracks()??[])track.enabled=!paused;
 }
 button.onclick=async()=>{
  if(current){end();return;}
  const id=reportId();
  if(!ready()||!Number.isSafeInteger(id)){
   status.textContent='Enable voice and start GPS on a saved route with a reliable fix.';
   return;
  }
  beforeStart();
  const call={peer:new RTCPeerConnection(),output:new Audio(),controller:new AbortController(),updated:0};
  current=call;
  commands.disabled=true;
  button.textContent='End live conversation';
  button.setAttribute?.('aria-pressed','true');
  status.textContent='Connecting to Gleam…';
  const fail=()=>{if(current===call)end('Live conversation unavailable. Regular guidance continues.');};
  call.timer=setTimeout(fail,30000);
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true}});
   if(current!==call){stream.getTracks().forEach(track=>track.stop());return;}
   call.stream=stream;
   if(indicator)indicator.textContent='Mic on · connecting';
   if(!ready()){end();return;}
   const track=stream.getAudioTracks()[0];
   track.onended=()=>{if(current===call)micUnavailable();};
   call.peer.addTrack(track,stream);
   call.channel=call.peer.createDataChannel('oai-events');
   call.channel.onclose=fail;
   call.channel.onopen=()=>{
    if(current!==call)return;
    clearTimeout(call.timer);
    call.timer=setTimeout(()=>end('Five-minute conversation complete.'),300000);
    if(indicator)indicator.textContent='Mic on · Gleam';
    status.textContent='Gleam · microphone live. Ask about the proposed route.';
    sendProgress();
    refreshWeather();
   };
   call.peer.onconnectionstatechange=()=>{
    if(['failed','disconnected','closed'].includes(call.peer.connectionState))fail();
   };
   call.peer.ontrack=event=>{
    if(current!==call)return;
    call.output.srcObject=new MediaStream([event.track]);
    call.output.play().catch(fail);
   };
   await call.peer.setLocalDescription(await call.peer.createOffer());
   if(current!==call)return;
   const answer=await api('/api/route/voice/live',{method:'POST',signal:call.controller.signal,
    body:JSON.stringify({report_id:id,sdp:call.peer.localDescription.sdp})});
   if(current===call)await call.peer.setRemoteDescription({type:'answer',sdp:answer.sdp});
  }catch(error){
   if(current!==call)return;
   if(['NotAllowedError','NotFoundError','NotReadableError'].includes(error.name))micUnavailable();
   else fail();
  }
 };
 return {end,update,pause};
}
