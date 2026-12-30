import {liveNavigation} from './live-navigation.mjs';
import {advancedText,voiceCommand} from './voice-guidance.mjs';
import {api,csrfFetch} from './common.mjs';

const previewText='Hello. I’m Atlas, your AI-generated route voice. When you’re ready, we’ll look at the journey ahead… one clear step at a time.';
export function navigationVoice({isActive,isFullscreen,onSettingsChange,weather,getUnits=()=>'imperial'}){
 const el=id=>document.getElementById(id);let route=null,generation=0,controller=null,audio=null,url=null,blocked=false;
 const browserAvailable=()=>!!window.speechSynthesis&&!!window.SpeechSynthesisUtterance;
 function status(text){el('gpsVoiceStatus').textContent=text;}
 let listening=null,microphone=false,liveAvailable=false,revision=0;
 let saves=Promise.resolve();
 const toggle=el('gpsMicToggle');
 const Recognizer=window.SpeechRecognition??window.webkitSpeechRecognition;
 function showMode(){
  toggle.disabled=!Recognizer&&!liveAvailable;
  toggle.textContent=microphone?'Disable microphone':'Enable microphone';
  toggle.setAttribute('aria-pressed',String(microphone));
  el('gpsVoiceInteraction').textContent=microphone?'Talk & listen':'Listen only';
  el('gpsVoiceAsk').hidden=el('gpsVoiceHelp').hidden=!microphone||!Recognizer;
  el('gpsLivePanel').hidden=!microphone||!liveAvailable;
 }
 function save(){
  const version=++revision;
  const body=JSON.stringify({microphone,engine:el('gpsVoiceMode').value,preset:el('gpsVoicePreset').value,voice:el('gpsVoice').checked});
  const label=el('gpsPreferenceStatus');
  label.textContent='Saving…';
  saves=saves.then(()=>api('/api/route/voice/settings',{method:'PUT',body}))
   .then(()=>{if(version===revision)label.textContent='Saved to your account';})
   .catch(()=>{if(version===revision)label.textContent='Save failed. Settings apply only here.';});
 }
 function setMic(enabled){
  microphone=enabled;
  if(!enabled){stopListening();live.end();}
  showMode();
  save();
  status(enabled?'Choose Voice command or Live to start listening.':'Microphone off. Spoken guidance is independent.');
 }
 function micUnavailable(){
  setMic(false);
  status('Microphone unavailable. Listen only mode is active.');
 }
 toggle.onclick=()=>setMic(!microphone);
 const live=liveNavigation({
  ready:()=>microphone&&isActive()&&isFullscreen()&&!document.hidden&&!el('gpsVoiceRepeat').disabled,
  reportId:()=>route?.report_id,weather,micUnavailable,
  beforeStart:()=>stop()
 });
 function stopListening(){
  if(!listening)return;
  const session=listening;
  listening=null;
  session.abort();
  el('gpsVoiceAsk').textContent='Voice command';
 }
 function readStatus(text){
  if(!isActive()||!isFullscreen()||document.hidden)return;
  stop();
  status(device(text)?'Trip status · device voice':text);
 }
 function stop(){live.pause(false);stopListening();generation++;controller?.abort();controller=null;if(audio){audio.pause();audio.removeAttribute('src');audio.load();audio=null;}if(url)URL.revokeObjectURL(url);url=null;window.speechSynthesis?.cancel();el('gpsVoiceMute').disabled=!isActive();}
 function device(text){if(!browserAvailable()){live.pause(false);return false;}const utterance=new SpeechSynthesisUtterance(text.slice(0,1200));utterance.rate=el('gpsVoicePreset').value==='atlas'?.94:1;window.speechSynthesis.cancel();const token=generation;
 utterance.onend=utterance.onerror=()=>{if(token===generation)live.pause(false);};
 live.pause(true);
 window.speechSynthesis.speak(utterance);el('gpsVoiceMute').disabled=false;return true;}
 async function speak(cue,preview=false){
  stop();if(!isFullscreen()||document.hidden||!preview&&!isActive())return;
  const issued=Date.now(),token=generation,valid=()=>token===generation&&isFullscreen()&&!document.hidden&&(preview||isActive());
  if(!preview)live.pause(true);
  const mode=el('gpsVoiceMode').value;
  if(getUnits()==='metric')cue={...cue,units:'metric'};
  const advanced=el('gpsVoicePreset').value==='advanced';
  if(advanced && (cue.cue==='preview'||route?.segments?.length)){
   cue={...cue,text:advancedText(cue,route?.segments)};
  }
  if(advanced && !preview && cue.max_age_ms<=3000 && device(cue.text)){
   status('Time-sensitive cue · device voice');
   return;
  }
  if(mode==='device'||blocked){status(device(cue.text)?mode==='device'?'Device voice':'Device fallback · Preview to retry GPT':'Speech unavailable on this device.');return;}
  if(cue.cue!=='preview'&&!Number.isSafeInteger(route?.report_id)){status(device(cue.text)?'Device fallback · saved route needed for GPT':'Load a saved route for GPT voice.');return;}
  controller=new AbortController();status('Preparing guidance audio…');el('gpsVoiceMute').disabled=false;
  try{
   if(!valid())return;
   const body={cue:cue.cue,preset:el('gpsVoicePreset').value,...(cue.cue==='preview'?{}:{report_id:route.report_id}),...(cue.cue==='turn'?{section_index:cue.section_index,distance_m:cue.distance_m}:cue.cue==='approach'?{distance_m:cue.distance_m}:{})};
   if(cue.units==='metric')body.units='metric';
   const response=await csrfFetch('/api/route/voice',{method:'POST',credentials:'same-origin',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   if(!response.ok)throw Error(response.status===429?'quota':'unavailable');
   if(!(response.headers.get('Content-Type')??'').startsWith('audio/'))throw Error('unavailable');
   const blob=await response.blob();if(!valid())return;if(!preview&&Date.now()-issued>(cue.max_age_ms??8000)){stop();status('Late voice cue skipped · follow the live display');return;}
   url=URL.createObjectURL(blob);audio=new Audio(url);audio.onended=()=>{if(token!==generation)return;stop();status('Voice ready · AI-generated voice');};
   audio.onerror=()=>{if(token===generation)stop();};
   live.pause(true);
   await audio.play();if(!valid()){if(token===generation)stop();return;}status('Speaking · AI-generated GPT voice');
  }catch(error){
   if(!valid()||error.name==='AbortError')return;
   if(!preview&&Date.now()-issued>(cue.max_age_ms??8000)){stop();status('Late voice cue skipped · follow the live display');return;}
   // Do not keep spending provider quota on each GPS fix after an outage or
   // autoplay rejection. A user preview/settings change explicitly retries GPT.
   stop();blocked=true;status(device(cue.text)?'Device fallback · Preview to retry GPT':error.message==='quota'?'Voice quota reached. Try later.':'Audio unavailable. Try Preview after enabling sound.');
  }
 }
 function reset(){save();live.end();stop();blocked=false;onSettingsChange();status(el('gpsVoiceMode').value==='device'?'Device voice selected':'Voice ready · AI-generated voice');}
 el('gpsVoiceMode').onchange=reset;el('gpsVoicePreset').onchange=reset;
 el('gpsVoicePreview').onclick=()=>{blocked=false;speak({cue:'preview',text:previewText},true);};
 el('gpsVoiceSummary').onclick=()=>{blocked=false;speak({cue:'summary',text:('Route overview. '+(route?.summary??'')).slice(0,1200)},true);};
 el('gpsVoiceMute').onclick=()=>{el('gpsVoice').checked=false;el('gpsVoice').dispatchEvent(new Event('change'));stop();status('Voice muted');};
 showMode();
 if(Recognizer){
  const ask=el('gpsVoiceAsk');
  ask.onclick=()=>{
   if(!microphone)return;
   if(listening){stopListening();status('Listening stopped');return;}
   if(!isActive()||!isFullscreen()||document.hidden||el('gpsVoiceRepeat').disabled){
    status('Start GPS and enable voice with a reliable position first.');
    return;
   }
   stop();
   const session=new Recognizer();
   listening=session;
   session.lang='en-US';
   session.continuous=false;
   session.onresult=event=>{
    if(session!==listening)return;
    const action=voiceCommand(event.results[0][0].transcript);
    stopListening();
    if(!isActive()||!isFullscreen()||document.hidden)return;
    const buttons={weather:'gpsVoiceWeather',risk:'gpsVoiceRisk',repeat:'gpsVoiceRepeat',status:'gpsVoiceTrip',overview:'gpsVoiceSummary',mute:'gpsVoiceMute'};
    if(!action){status('Try weather, risk score, repeat, trip status, overview or mute.');return;}
    const button=el(buttons[action]);
    if(button.disabled){status('That command is unavailable.');return;}
    button.click();
   };
   session.onerror=session.onend=event=>{
    if(session!==listening)return;
    listening=null;
    ask.textContent='Voice command';
    if(['not-allowed','service-not-allowed','audio-capture'].includes(event?.error)){micUnavailable();return;}
    status('Listening ended. Try again or use the buttons.');
   };
   ask.textContent='Cancel listening';
   status('Listening for one command…');
   try{session.start();}catch{session.onerror();}
  };
 }
 api('/api/route/voice/settings').then(({settings})=>{
  if(revision||!settings||isActive()||listening)return;
  el('gpsVoicePreset').value=settings.preset;
  el('gpsVoice').checked=settings.voice;
  if(!el('gpsVoiceMode').querySelector('option[value=gpt]').disabled)el('gpsVoiceMode').value=settings.engine;
  microphone=settings.microphone===true;
  showMode();
 }).catch(()=>{if(!revision)el('gpsPreferenceStatus').textContent='Saved settings unavailable.';});
 api('/api/route/voice').then(config=>{
  liveAvailable=!!(config.live&&window.RTCPeerConnection&&navigator.mediaDevices?.getUserMedia);
  if(!Recognizer&&!liveAvailable)microphone=false;
  showMode();
  if(!config.enabled){el('gpsVoiceMode').value='device';el('gpsVoiceMode').querySelector('option[value=gpt]').disabled=true;status('GPT voice is unavailable · device voice selected');}}).catch(()=>{status('GPT availability unknown · device fallback is available');});
 return {speak,stopListening,stopPlayback:stop,stop(){live.end();stop();},reset,readStatus,update:live.update,setRoute(value){live.end();stop();route=value;el('gpsVoiceSummary').disabled=!Number.isSafeInteger(route?.report_id);}};
}
