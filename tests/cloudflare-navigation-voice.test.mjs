import test from 'node:test';
import assert from 'node:assert/strict';
import {navigationVoiceRoutes,voiceText} from '../cloudflare/navigation-voice.mjs';
const report={status:'proposal',geometry_alignment:{status:'matched'},summary:'A connected proposed corridor.',segments:[{instruction:'Turn left onto First Street.'}]};
const request=body=>new Request('https://example.test/api/route/voice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const helpers={principal:async()=>({user_id:'owner',session_hash:'session'}),limit:async()=>{},loadRoute:async(user,id)=>{assert.equal(user,'owner');assert.equal(id,12);return report;}};
test('voice speaks only fixed text or the owner-scoped saved route, with bounded natural style instructions',async()=>{
 let sent;
 const r=await navigationVoiceRoutes(request({cue:'turn',preset:'atlas',report_id:12,section_index:0,distance_m:100}),{OPENAI_API_KEY:'PRIVATE_TEST_KEY'},helpers,async(url,options)=>{assert.equal(url,'https://api.openai.com/v1/audio/speech');assert.equal(options.redirect,'manual');sent=JSON.parse(options.body);return new Response(new Uint8Array([73,68,51]),{headers:{'Content-Type':'audio/mpeg'}});});
 assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal(r.headers.get('X-QRS-AI-Generated'),'true');assert.equal(sent.model,'gpt-4o-mini-tts');assert.equal(sent.voice,'cedar');assert.ok(sent.input.includes('Turn left onto First Street.'));assert.ok(sent.instructions.includes('Never add fillers'));assert.equal((await r.arrayBuffer()).byteLength,3);
 assert.throws(()=>voiceText({cue:'preview',preset:'atlas',input:'arbitrary speech'},null),/invalid_voice_request/);
 assert.throws(()=>voiceText({cue:'turn',preset:'atlas',report_id:12,section_index:1,distance_m:100},report),/invalid_voice_request/);
 assert.ok(voiceText({cue:'approach',preset:'atlas',report_id:12,distance_m:1609},report).includes('1.0 miles'));
 assert.equal(voiceText({cue:'summary',preset:'atlas',report_id:12},{...report,summary:'x'.repeat(10000)}).length,1200);
});
test('voice authentication, quotas, missing reports and provider failures do not turn into paid unrestricted speech',async()=>{
 let calls=0,loaded=0;const fetcher=async()=>{calls++;throw Error('PRIVATE_PROVIDER_SENTINEL');};
 await assert.rejects(navigationVoiceRoutes(request({cue:'preview',preset:'atlas'}),{OPENAI_API_KEY:'key'},{...helpers,principal:async()=>({user_id:'owner'})},fetcher),e=>e.status===401);
 await assert.rejects(navigationVoiceRoutes(request({cue:'summary',preset:'atlas',report_id:12}),{OPENAI_API_KEY:'key'},{...helpers,limit:async()=>{throw Object.assign(Error('rate_limit_exceeded'),{status:429});},loadRoute:async()=>{loaded++;return report;}},fetcher),e=>e.status===429);assert.equal(loaded,0);assert.equal(calls,0);
 await assert.rejects(navigationVoiceRoutes(request({cue:'summary',preset:'atlas',report_id:12}),{OPENAI_API_KEY:'key'},{...helpers,loadRoute:async()=>{throw Object.assign(Error('report_not_found'),{status:404});}},fetcher),e=>e.status===404);assert.equal(calls,0);
 await assert.rejects(navigationVoiceRoutes(request({cue:'preview',preset:'atlas'}),{OPENAI_API_KEY:'key'},helpers,fetcher),e=>e.status===503&&e.message==='voice_unavailable');
 const disabled=await navigationVoiceRoutes(new Request('https://example.test/api/route/voice'),{},helpers);assert.equal((await disabled.json()).enabled,false);
});

import {advancedText,guidanceStage,tripStatus,voiceCommand} from '../cloudflare/public/pages/voice-guidance.mjs';

test('metric voice cues use validated units and the original distance in meters',async()=>{
 const cue={cue:'turn',preset:'atlas',section_index:0,distance_m:350,report_id:12,units:'metric'};
 assert.match(voiceText(cue,report),/350 meters, Turn left/);
 assert.match(voiceText({cue:'preview',preset:'advanced',units:'metric'}),/800 meters.*90 meters/);
 assert.match(voiceText({cue:'approach',preset:'advanced',units:'metric',report_id:12,distance_m:1000},report),/one kilometer/);
 assert.match(tripStatus({remaining:1200},10,'metric'),/1\.2 kilometers/);
 let requests=0;
 const counted=async()=>{requests++;};
 for (const units of [null,1,['metric'],'miles','metric extra']) {
  await assert.rejects(navigationVoiceRoutes(request({...cue,units}),{OPENAI_API_KEY:'fixture'},
   {...helpers,limit:counted,loadRoute:counted},counted),/invalid_voice_request/);
 }
 assert.equal(requests,0);
});

test('advanced guidance previews closely spaced turns and shortens urgent cues',()=>{
 const segments=[
  {street:'Maple Road',instruction:'Continue on Maple Road.'},
  {instruction:'Turn right onto Oak Street.',geometry:{coordinates:[[0,0],[0,.001]]}},
  {instruction:'Turn left onto Pine Avenue.'},
 ];
 const cue={cue:'turn',preset:'advanced',section_index:1,distance_m:350,report_id:12};
 const text=voiceText(cue,{...report,segments});
 assert.equal(text,advancedText(cue,segments));
 assert.match(text,/Maple Road.*Oak Street.*Then.*Pine Avenue/);
 assert.match(voiceText({...cue,units:'metric'},{...report,segments}),/350 meters.*Oak Street.*111 meters.*Pine Avenue/);
 assert.doesNotMatch(advancedText({...cue,distance_m:20},segments),/Pine Avenue/);
 assert.equal(guidanceStage(500,30),1);
 assert.equal(guidanceStage(500,5),0);
 assert.equal(guidanceStage(180,30),2);
 assert.equal(guidanceStage(20,null),3);
});

test('voice commands are bounded and trip estimates require moving GPS',()=>{
 assert.equal(voiceCommand('Repeat.'),'repeat');
 assert.equal(voiceCommand('Trip status'),'status');
 assert.equal(voiceCommand('Start a new route'),null);
 assert.match(tripStatus({remaining:1200},10),/2 minutes/);
 assert.doesNotMatch(tripStatus({remaining:1200},null),/minute/);
});

test('Live sessions require opt-in, an owned route and bounded WebRTC offers',async()=>{
 const url='https://example.test/api/route/voice/live';
 const env={OPENAI_API_KEY:'fixture',ROUTE_LIVE_ENABLED:'true'};
 const offer={report_id:12,sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'};
 const post=body=>new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 let calls=0;
 const provider=async(path,options)=>{
  calls++;
  assert.equal(path,'https://api.openai.com/v1/live/sessions');
  const {session,transport}=JSON.parse(options.body);
  assert.equal(session.model,'gpt-live-1.1');
  assert.equal(session.audio.output.voice,'gleam');
  assert.equal(session.delegation.responses.model,'gpt-6-luna');
  assert.match(session.instructions,/First Street/);
  assert.equal(session.store,false);
  assert.equal(transport.sdp,offer.sdp);
  return Response.json({session:{id:'private'},transport:{sdp:'v=0\r\nanswer'}});
 };
 await assert.rejects(navigationVoiceRoutes(post(offer),{...env,ROUTE_LIVE_ENABLED:'false'},helpers,provider),/voice_not_configured/);
 await assert.rejects(navigationVoiceRoutes(post({...offer,instructions:'override'}),env,helpers,provider),/invalid_voice_request/);
 await assert.rejects(navigationVoiceRoutes(post(offer),env,{...helpers,limit:async()=>{throw Object.assign(Error('rate_limit_exceeded'),{status:429});},loadRoute:async()=>{calls++;return report;}},provider),e=>e.status===429);assert.equal(calls,0);
 await assert.rejects(navigationVoiceRoutes(post(offer),env,{...helpers,loadRoute:async()=>null},provider),/voice_route_unavailable/);
 await assert.rejects(navigationVoiceRoutes(post(offer),env,{...helpers,principal:async()=>({user_id:1})},provider),/login_required/);
 assert.equal(calls,0);
 const result=await navigationVoiceRoutes(post(offer),env,helpers,provider);
 assert.deepEqual(await result.json(),{sdp:'v=0\r\nanswer'});
 assert.equal(result.headers.get('cache-control'),'no-store');
 assert.equal(calls,1);
});

import {sectionRisk,localForecast} from '../cloudflare/public/pages/voice-guidance.mjs';

test('voice questions distinguish unknown scores, zero scores and the next maneuver',()=>{
 assert.equal(voiceCommand('Where do I go next?'),'repeat');
 assert.equal(voiceCommand('What is the risk score here?'),'risk');
 assert.equal(voiceCommand('Is it raining?'),'weather');
 assert.match(sectionRisk({risk_score:0,risk_reason:'Wide bend'},2,6),/Section 3 of 6.*0 out of 100.*Wide bend/);
 assert.match(sectionRisk({risk_score:null},0,4),/No risk score/);
 assert.match(localForecast({valid_at:'2020-01-01'}),/unavailable/);
});

test('navigation weather uses a rounded area and reports the actual forecast time window',async()=>{
 const request=new Request('https://example.test/api/route/voice/weather',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({latitude:40.758,longitude:-73.9855})});
 const now=new Date().toISOString();
 const response=await navigationVoiceRoutes(request,{},helpers,async url=>{
  assert.equal(new URL(url).searchParams.get('lat'),'40.75');
  assert.equal(new URL(url).searchParams.get('lon'),'-74');
  return Response.json({properties:{meta:{updated_at:now},timeseries:[{time:now,data:{
   instant:{details:{air_temperature:10,wind_speed:5}},
   next_6_hours:{summary:{symbol_code:'rain_day'},details:{precipitation_amount:3}}
  }}]}});
 });
 const forecast=await response.json();
 assert.match(localForecast(forecast),/rain, 50 degrees Fahrenheit.*11 miles per hour.*3 millimeters.*six hours/);
 assert.match(localForecast(forecast,'metric'),/rain, 10 degrees Celsius.*18 kilometers per hour/);
});
