import test from 'node:test';
import assert from 'node:assert/strict';
import {navigationVoice} from '../cloudflare/public/pages/navigation-voice.mjs';

async function fixture(post,SpeechRecognition,settings=null,getUnits){
 const saved=Object.fromEntries(['document','window','fetch','Audio','SpeechSynthesisUtterance'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 const nodes=new Map(),audio=[],device=[];
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:id==='gpsVoiceMode'?'gpt':'atlas',checked:true,setAttribute(){},disabled:false,textContent:'',querySelector:()=>({disabled:false})});return nodes.get(id);};
 globalThis.document={hidden:false,getElementById:node};globalThis.window={SpeechRecognition,speechSynthesis:{cancel(){},speak(u){device.push(u.text);}},SpeechSynthesisUtterance:function(){}};
 globalThis.SpeechSynthesisUtterance=function(text){this.text=text;};
 globalThis.Audio=class{constructor(){audio.push(this);}pause(){this.paused=true;}removeAttribute(){}load(){}async play(){this.played=true;}};
 let requests=0;
 globalThis.fetch=async(path,options={})=>{
  if(path==='/api/route/voice/settings')return Response.json({settings});
  if(path==='/api/home/csrf')return Response.json({csrf_token:'fixture'});
  if(options.method==='POST'){requests++;return post(JSON.parse(options.body));}
  return Response.json({enabled:true});
 };
 const speaker=navigationVoice({getUnits,isActive:()=>!settings,isFullscreen:()=>true,onSettingsChange(){}});speaker.setRoute({report_id:12,summary:'Fixture'});
 await new Promise(resolve=>setImmediate(resolve));
 return {speaker,audio,device,node,requests:()=>requests,close(){speaker.stop();for(const [key,descriptor] of Object.entries(saved)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}}};
}
const clip=()=>new Response(new Uint8Array([73,68,51]),{headers:{'Content-Type':'audio/mpeg'}});
const cue={cue:'turn',section_index:1,distance_m:100,text:'Proposed left turn.',max_age_ms:1000};
test('unit selection applies to the next voice request without sending a text field',async()=>{
 const calls=[];
 let units='imperial';
 const f=await fixture(body=>{calls.push(body);return clip();},null,null,()=>units);
 try{
  await f.speaker.speak(cue);
  units='metric';
  f.speaker.stopPlayback();
  assert.equal(calls.length,1);
  await f.speaker.speak(cue);
  assert.deepEqual(calls[0],{cue:'turn',preset:'atlas',section_index:1,report_id:12,distance_m:100});
  assert.deepEqual(calls[1],{...calls[0],units:'metric'});
 }finally{f.close();}
});
test('late cloud cues are discarded instead of speaking obsolete turn distances',async()=>{
 const now=Date.now;let time=0;Date.now=()=>time;
 const f=await fixture(()=>{time=2000;return clip();});
 try{await f.speaker.speak(cue);assert.equal(f.audio.length,0);assert.match(f.node('gpsVoiceStatus').textContent,/Late voice cue skipped/);}finally{f.close();Date.now=now;}
});
test('stopping while cloud speech is pending prevents delayed playback',async()=>{
 let finish;const f=await fixture(()=>new Promise(resolve=>{finish=resolve;}));
 try{const pending=f.speaker.speak(cue);await new Promise(resolve=>setImmediate(resolve));f.speaker.stop();finish(clip());await pending;assert.equal(f.audio.length,0);}finally{f.close();}
});
test('a provider outage latches device fallback until an explicit settings reset',async()=>{
 const f=await fixture(()=>new Response('',{status:503}));
 try{await f.speaker.speak(cue);await f.speaker.speak({...cue,section_index:2});assert.equal(f.requests(),1);assert.equal(f.device.length,2);f.speaker.reset();await f.speaker.speak(cue);assert.equal(f.requests(),2);}finally{f.close();}
});
test('one voice command per tap and cancelled recognition cannot replay guidance',async()=>{
 let session, repeats=0;
 class Recognition {
  start(){session=this;}
  abort(){this.aborted=true;}
 }
 const f=await fixture(clip,Recognition);
 try{
  f.node('gpsVoiceRepeat').click=()=>repeats++;
  f.node('gpsMicToggle').onclick();
  const result={results:[[{transcript:'repeat'}]]};
  f.node('gpsVoiceAsk').onclick();
  session.onresult(result);
  session.onresult(result);
  assert.equal(repeats,1);
  f.node('gpsVoiceAsk').onclick();
  f.speaker.stop();
  assert.equal(session.aborted,true);
  session.onresult(result);
  assert.equal(repeats,1);
 }finally{f.close();}
});

import {navigationWeather} from '../cloudflare/public/pages/navigation-weather.mjs';
test('a new GPS area cancels a pending forecast and suppresses the previous result',async()=>{
 const original=globalThis.fetch;
 const weather=navigationWeather();
 let finish,signal;
 globalThis.fetch=async(path,options)=>{
  if(path==='/api/home/csrf')return Response.json({csrf_token:'fixture'});
  signal=options.signal;
  return new Promise(resolve=>{finish=resolve;});
 };
 try{
  weather.locate([-73.9855,40.758]);
  const pending=weather.read();
  assert.equal(weather.read(),pending);
  await new Promise(resolve=>setImmediate(resolve));
  weather.locate([-73.9855,41]);
  assert.equal(signal.aborted,true);
  finish(Response.json({}));
  assert.equal(await pending,null);
 }finally{weather.clear();globalThis.fetch=original;}
});

test('restoring Talk & listen never starts microphone capture',async()=>{
 let starts=0;
 class Recognition {start(){starts++;}}
 const f=await fixture(clip,Recognition,{voice:true,microphone:true,preset:'clear',engine:'device'});
 try{
  assert.equal(f.node('gpsVoiceInteraction').textContent,'Talk & listen');
  assert.equal(f.node('gpsVoiceAsk').hidden,false);
  assert.equal(f.node('gpsVoicePreset').value,'clear');
  assert.equal(f.node('gpsVoiceMode').value,'device');
  assert.equal(starts,0);
  f.node('gpsMicToggle').onclick();
  assert.equal(f.node('gpsVoiceAsk').hidden,true);
  assert.equal(f.node('gpsVoice').checked,true);
  await new Promise(resolve=>setImmediate(resolve));
 }finally{f.close();}
});
