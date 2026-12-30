import {fitView} from './planner-map.mjs';
import {caution} from './planner-data.mjs';
import {navigationDisplay} from './navigation-display.mjs';
import {navigationWeather} from './navigation-weather.mjs';
import {routeWalkthrough} from './route-walkthrough.mjs';
import {followingStep,sectionMarker} from './route-cues.mjs';
import {guidanceStage,tripStatus,sectionRisk,spokenDistance} from './voice-guidance.mjs';
import {navigationVoice} from './navigation-voice.mjs';
import {vehicleMapIcon} from './vehicle-marker.mjs';
import {prepareRoute,progress,distance,timeText,maneuverKind} from './route-progress.mjs';
export const isPlannerFullscreen=()=>!!document.fullscreenElement||!!document.querySelector('.planner-content')?.classList.contains('app-fullscreen');
export function gpsGuidance(map,review,{onReplan,canReplan,units}){
 const el=id=>document.getElementById(id),panel=el('gpsGuide');
 const display=navigationDisplay(panel);
 const junction=sectionMarker(map);
 const then=el('gpsThen');
 function showFollowing(index,beforeTurn,fallback){
  const step=followingStep(route,index);
  const close=!!step&&step.gap<=200&&beforeTurn<=400;
  then.classList.toggle('nearby',close);
  const text=step?'Then, '+units.distance(step.gap)+' later · '+step.instruction:fallback;
  if(then.textContent!==text)then.textContent=text;
 }
 const gpsPane=map.getPane('gpsPosition')??map.createPane('gpsPosition');gpsPane.style.zIndex='650';gpsPane.style.pointerEvents='none';
 let vehicle=null,route=null,sections=[],watch=null,marker=null,accuracyRing=null,last=null,along=null,generation=0,timer=null,lastFix=0,spoken=null,firstFix=true,currentIndex=null;
 let lastPositionTime=0, lastMatchTime=0, latestCue=null, latestStatus='', previewIndex=0, estimate=null;
 let measurements=null;
 const getUnits=()=>units.name;
 const weather=navigationWeather(getUnits);
 const riskButton=el('gpsVoiceRisk');
 const weatherButton=el('gpsVoiceWeather');
 let cueRevision=0;
 function clearQuestions(){
  cueRevision++;
  weather.clear();
  riskButton.disabled=weatherButton.disabled=true;
 }
 function canAnswer(){
  return latestCue&&Date.now()-lastFix<15000&&el('gpsVoice').checked&&watch!==null;
 }
 riskButton.onclick=()=>{
  if(canAnswer())speaker.readStatus(sectionRisk(sections[currentIndex],currentIndex,sections.length));
 };
 weatherButton.onclick=async()=>{
  if(!canAnswer())return;
  const revision=cueRevision;
  const text=await weather.read();
  if(text&&revision===cueRevision&&canAnswer())speaker.readStatus(text);
 };
 const trip=el('gpsVoiceTrip');
 trip.onclick=()=>{
  if(latestCue && Date.now()-lastFix<15000 && el('gpsVoice').checked) speaker.readStatus(latestStatus);
 };
 const repeat=el('gpsVoiceRepeat');
 repeat.onclick=()=>{
  if(latestCue && Date.now()-lastFix<15000 && el('gpsVoice').checked) speaker.speak(latestCue);
 };
 const speaker=navigationVoice({getUnits,isActive:()=>watch!==null&&el('gpsVoice').checked,isFullscreen:isPlannerFullscreen,weather:weather.read,onSettingsChange:()=>{clearQuestions();spoken=null;latestCue=null;repeat.disabled=true;trip.disabled=true;}});
 const settings=el('guidanceSettings');
 el('openGuidanceSettings').onclick=()=>{
  walkthrough.pause();
  settings.showModal();
  settings.querySelector('.settings-scroll').scrollTop=0;
 };
 settings.onclose=()=>speaker.stopListening();
 el('muteGuide').onclick=()=>{
  el('gpsVoice').checked=false;
  el('gpsVoice').dispatchEvent(new Event('change'));
  el('openGuidanceSettings').focus({preventScroll:true});
 };
 const trackingFields=['gpsTurnDistance','gpsTurnTime','gpsRemaining','gpsSpeed','gpsAccuracy','gpsArrival','gpsDuration'];
 function following(enabled){
  el('gpsFollow').checked=enabled;
  el('gpsRecenter').dataset.following=String(enabled);
  el('gpsRecenter').title=enabled?'Center on your GPS position':'Resume following your GPS position';
 }
 function mayReplan(){
  return watch!==null && isPlannerFullscreen() && !document.hidden && canReplan() &&
    last && last.accuracy<=60 && Math.abs(last.point[1])<=85 && Date.now()-last.time<15000;
 }
 function state(name,label){
  panel.dataset.state=name;
  el('gpsSignal').textContent=label;
  el('gpsStop').hidden=watch===null && name!=='waiting';
  el('gpsStart').hidden=!el('gpsStop').hidden;
  el('previewSteps').hidden=!route || name!=='ready';
  el('gpsJourney').classList.toggle('preview',name==='ready');
  el('gpsRecenter').disabled=!marker;
  el('routeRecovery').hidden=name!=='offroute'||!mayReplan();
  el('returnToPreview').hidden=!['denied','paused'].includes(name);
  el('gpsRisk').disabled=currentIndex===null;
  display.refresh();
 }
 function clearTravel(){
  junction.clear();
  clearQuestions();
  latestCue=null;
  repeat.disabled=trip.disabled=true;
  el('gpsProgress').value=0;
  el('gpsProgress').setAttribute('aria-valuetext','Position unavailable');
  for(const id of ['gpsTurnDistance','gpsTurnTime','gpsRemaining','gpsArrival','gpsDuration'])el(id).textContent='—';
  then.classList.remove('nearby');
  then.textContent='Turn cues paused until a reliable position is available.';
  el('gpsRisk').textContent='Caution —';
  el('gpsRisk').removeAttribute('title');
  el('gpsRisk').dataset.level='unknown';
  el('gpsCurrent').textContent=el('gpsRoadName').textContent='';
  el('gpsSection').textContent='Position not matched';
  currentIndex=null;
  el('gpsManeuver').textContent='—';
  speaker.stop();
  spoken=null;
 }
 const signs={
  route:'M15 36a5 5 0 1 0-10 0 5 5 0 1 0 10 0M43 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M15 36h15a6 6 0 0 0 0-12H18a6 6 0 0 1 0-12h15',
  arrival:'M12 41V8Q19 4 26 8T40 8V26Q33 30 26 26T12 26',
  uturn:'M34 40V18C34 4 14 4 14 18V28M7 21L14 28L21 21',
  roundabout:'M24 40V32C6 30 7 10 22 10C37 10 39 29 26 31M26 22V31H35',
  left:'M32 40V17H9M19 7L9 17L19 27',
  right:'M16 40V17H39M29 7L39 17L29 27',
  straight:'M24 40V7M13 18L24 7L35 18'
 };
 function maneuver(text){
  const icon=el('gpsManeuver'),kind=maneuverKind(text);
  if(icon.firstElementChild?.dataset.kind===kind)return;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.dataset.kind=kind;
  svg.setAttribute('viewBox','0 0 48 48');
  svg.setAttribute('width','42');
  svg.setAttribute('height','48');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',signs[kind]);
  path.setAttribute('fill','none');
  path.setAttribute('stroke','currentColor');
  path.setAttribute('stroke-width',kind==='route'?'4':'5');
  path.setAttribute('stroke-linecap','round');
  path.setAttribute('stroke-linejoin','round');
  svg.append(path);
  icon.replaceChildren(svg);
 }
 const startButton=el('gpsStart');
 const startLabel=startButton.textContent;
 function setRisk(index){
  const section=sections[index], score=section.risk_score;
  el('gpsRisk').textContent=Number.isInteger(score)?'Caution '+score+'/100':'Caution unknown';
  el('gpsRisk').dataset.level=caution(score).level;
  el('gpsRisk').title=section.risk_reason??'No section score';
 }
 const walkthrough=routeWalkthrough({
  map,units,overview,present:previewProgress,
  ready:()=>watch===null&&isPlannerFullscreen()&&!document.hidden&&panel.dataset.state==='ready'&&!panel.hidden&&!document.querySelector('dialog[open]')
 });
 el('mapLayers').addEventListener('click',walkthrough.pause);
 function preview(index,zoom=false){
  if(watch!==null||!route||!sections[index])return;
  walkthrough.select(route,index);
  junction.clear();
  then.classList.remove('nearby');
  previewIndex=index;
  currentIndex=index;
  const s=sections[index], part=route.sections[index];
  el('gpsCueTitle').textContent='Section length';
  el('gpsTurnDistance').textContent=units.distance(part.end-part.begin);
  el('gpsInstruction').textContent=s.instruction;
  el('gpsRoadName').textContent=s.street??'';
  el('gpsThen').textContent=sections[index+1]?'Then · '+sections[index+1].instruction:'Check the destination and actual entrance.';
  el('gpsSection').textContent=sections.length+' sections';
  el('gpsRemaining').textContent=units.distance(route.total);
  el('gpsDuration').textContent=Number.isFinite(estimate)?'~'+timeText(estimate):'—';
  el('previewPrev').disabled=index===0;
  el('previewNext').disabled=index===sections.length-1;
  el('previewIndex').querySelector('span').textContent='Section '+(index+1)+' of '+sections.length;
  el('gpsDistanceLabel').textContent='Route length';
  el('gpsDurationLabel').textContent='Estimated time';
  el('gpsProgress').value=0;
  el('gpsProgress').setAttribute('aria-valuetext','Preview only');
  setRisk(index);
  maneuver(s.instruction);
  state('ready','Route preview');
  if(zoom){
   map.closePopup();
   review.inspectSection(index,{zoom:true});
  }
 }
 function previewProgress(cursor,playing){
  if(watch!==null || !route || panel.hidden || panel.dataset.state!=='ready')return;
  const {index,remaining,beforeTurn}=cursor, done=remaining===0;
  const next=sections[index+1];
  if(previewIndex!==index || review.selectedIndex!==index){
   previewIndex=currentIndex=index;
   review.inspectSection(index);
   setRisk(index);
   el('previewPrev').disabled=index===0;
   el('previewNext').disabled=index===sections.length-1;
   el('previewIndex').querySelector('span').textContent='Section '+(index+1)+' of '+sections.length;
  }
  const write=(id,text)=>{const node=el(id);if(node.textContent!==text)node.textContent=text;};
  write('gpsSignal',done?'Preview complete':playing?'Playing preview':'Preview paused');
  write('gpsCueTitle',done?'End of route':next?'Section '+(index+2)+' in':'To mapped endpoint');
  write('gpsTurnDistance',done?'Finished':units.distance(beforeTurn));
  const instruction=done?'Confirm the destination and actual entrance.':next?.instruction??'Approach the destination and confirm its entrance.';
  write('gpsInstruction',instruction);
  if(done)junction.clear();
  else junction.show(route,index,cursor.point);
  showFollowing(index,beforeTurn,done?'Replay the proposal or choose a section to inspect.':'Check the actual entrance and local restrictions.');
  write('gpsRoadName',sections[index].street??'');
  write('gpsDistanceLabel','From start');
  write('gpsRemaining',units.distance(cursor.along));
  maneuver(done?'Arrive':instruction);
 }
 el('previewPrev').onclick=()=>preview(previewIndex-1,true);
 el('previewNext').onclick=()=>preview(previewIndex+1,true);
 el('previewIndex').onclick=()=>{walkthrough.pause();review.browse(previewIndex,index=>preview(index,true));};
 function pauseForBackground(){
  walkthrough.pause();
  if(watch===null)return;
  stop('GPS paused. Resume when safe to get a fresh location.');
  startButton.textContent='Resume GPS';
  panel.scrollTop=0;
  state('paused','GPS paused');
 }
 function stop(message='GPS guidance stopped.'){
  walkthrough.clear();
  measurements=null;
  lastMatchTime=0;
  el('gpsCueTitle').textContent='GPS guidance';
  startButton.textContent=startLabel;
  display.stop();
  generation++;if(watch!==null&&navigator.geolocation)navigator.geolocation.clearWatch(watch);watch=null;clearInterval(timer);timer=null;
  for(const layer of [marker,accuracyRing])if(layer)map.removeLayer(layer);marker=null;accuracyRing=null;last=null;along=null;lastFix=0;lastPositionTime=0;firstFix=true;
  clearTravel();for(const id of trackingFields)el(id).textContent='—';el('gpsProgress').value=0;
  el('gpsStart').disabled=!route;el('gpsStop').disabled=true;el('gpsInstruction').textContent=message;state('ready',route?'Route preview':'No route loaded');
  el('gpsSection').textContent=route?sections.length+' proposed sections':'No active route';
  window.dispatchEvent(new CustomEvent('qrs:gps-quality',{detail:{accuracy:null}}));
 }
 function availability(){
  const full=isPlannerFullscreen();
  panel.hidden=el('gpsJourney').hidden=!full||!route;
  if(!full&&panel.dataset.state!=='paused')stop();
  if(full&&route&&watch===null&&panel.dataset.state!=='paused'){
   preview(review.selectedIndex??0);
   panel.scrollTop=0;
  }
  el('gpsStart').disabled=watch!==null||!route;
  map.invalidateSize({animate:false});
 }
 function announce(p,arrival,speed,unitsChanged=false){
  if(!el('gpsVoice').checked)return;
  const advanced=el('gpsVoicePreset').value==='advanced';
  const stage=arrival?4:advanced?guidanceStage(p.beforeTurn,speed):p.beforeTurn<25?3:p.beforeTurn<100?2:0;
  latestCue={
   cue:arrival?'arrival':p.last?'approach':'turn',
   section_index:p.index+1,
   distance_m:arrival?p.remaining:p.beforeTurn,
   max_age_ms:arrival?8000:Math.min(8000,Math.max(1200,p.beforeTurn/Math.max(speed??0,.5)*500)),
   text:(arrival?'Near the proposed destination. Confirm its entrance.':'In '+spokenDistance(p.beforeTurn,units.name)+', '+p.next).slice(0,600)
  };
  latestStatus=arrival?'Near the mapped destination. Confirm the entrance.':tripStatus(p,speed,units.name);
  const announceNow=!unitsChanged&&(spoken?.index!==p.index||stage>spoken.stage);
  const areaChanged=weather.locate(last.point);
  riskButton.disabled=weatherButton.disabled=false;
  const risk=sectionRisk(sections[p.index],p.index,sections.length);
  const next=arrival?'At proposed endpoint.':latestCue.text;
  speaker.update(['Next: '+next.slice(0,175),risk,latestStatus].join(' '),announceNow,areaChanged||unitsChanged);
  repeat.disabled=false;
  trip.disabled=false;
  if(!announceNow)return;
  cueRevision++;
  spoken={index:p.index,stage};
  speaker.speak(latestCue);
 }
 function stale(message='GPS signal is stale. Turn cues are paused until a fresh fix arrives.'){
  measurements=null;
  for(const layer of [marker,accuracyRing])if(layer)map.removeLayer(layer);
  marker=null;accuracyRing=null;last=null;firstFix=true;
  window.dispatchEvent(new CustomEvent('qrs:gps-quality',{detail:{accuracy:null}}));
  clearTravel();el('gpsCueTitle').textContent='Turn cues paused';el('gpsSpeed').textContent='—';el('gpsAccuracy').textContent='—';el('gpsInstruction').textContent=message;state('stale','Waiting for fresh GPS');}
 function renderMeasurements(){
  const {accuracy,speed,match,arrival}=measurements;
  el('gpsAccuracy').textContent=units.accuracy(accuracy);
  el('gpsSpeed').textContent=units.speed(speed);
  if(!match)return;
  const metres=arrival?match.remaining:match.beforeTurn;
  el('gpsTurnDistance').textContent=units.distance(metres);
  el('gpsTurnTime').textContent=speed!==null&&speed>.5?'~'+timeText(metres/speed):'Speed needed';
  el('gpsRemaining').textContent=units.distance(match.remaining);
  if(arrival){
   then.classList.remove('nearby');
   then.textContent='Confirm the actual entrance and local access rules.';
  }else showFollowing(match.index,match.beforeTurn,match.last?'Final approach · Confirm the actual entrance.':'Then · Approach the proposed destination.');
 }
 function refreshUnits(){
  speaker.stopPlayback();
  if(watch===null){
   if(!panel.hidden&&panel.dataset.state==='ready'){
    if(walkthrough.active)walkthrough.refresh();
    else preview(previewIndex);
   }
   return;
  }
  if(!measurements)return;
  if(Date.now()-lastFix>=15000){stale();return;}
  renderMeasurements();
  display.refresh();
  // Update repeat and trip status without spending another voice cue.
  if(measurements.match&&canAnswer()){
   announce(measurements.match,panel.dataset.state==='arrival',measurements.speed,true);
  }
 }
 function fix(position){
  if(watch===null||!route)return;if(!isPlannerFullscreen()){stop();return;}
  const c=position.coords,point=[c.longitude,c.latitude],time=position.timestamp??Date.now();
  if(!Number.isFinite(c.latitude)||!Number.isFinite(c.longitude)||!Number.isFinite(c.accuracy)||c.accuracy<0||Math.abs(c.latitude)>90||Math.abs(c.longitude)>180||!Number.isFinite(time)||time>Date.now()+5000)return;
  if(time<=lastPositionTime)return;
  lastPositionTime=time;
  if(Date.now()-time>15000){stale();return;}
  lastFix=time;
  const heading=Number.isFinite(c.heading)&&c.heading>=0&&c.heading<=360?c.heading:0;
  if(!marker){marker=vehicle?L.marker([c.latitude,c.longitude],{icon:vehicleMapIcon(vehicle,heading),zIndexOffset:1000}).addTo(map):L.circleMarker([c.latitude,c.longitude],{pane:'gpsPosition',radius:8,color:'#fff',weight:3,fillColor:'#49c2ff',fillOpacity:1}).addTo(map);const label=document.createElement('span');label.textContent='Device GPS'+(vehicle?' · '+vehicle.name:'');marker.bindTooltip(label);}
  else{marker.setLatLng([c.latitude,c.longitude]);if(vehicle)marker.setIcon(vehicleMapIcon(vehicle,heading));}
  if(!accuracyRing)accuracyRing=L.circle([c.latitude,c.longitude],{radius:Math.min(c.accuracy,1000),color:'#49c2ff',weight:1,fillColor:'#49c2ff',fillOpacity:.08,interactive:false}).addTo(map);
  else accuracyRing.setLatLng([c.latitude,c.longitude]).setRadius(Math.min(c.accuracy,1000));
  measurements={accuracy:c.accuracy,speed:null,match:null};
  window.dispatchEvent(new CustomEvent('qrs:gps-quality',{detail:{accuracy:c.accuracy}}));
  if(c.accuracy>60){clearTravel();renderMeasurements();el('gpsCueTitle').textContent='Turn cues paused';el('gpsInstruction').textContent='GPS accuracy is too low for turn guidance. Waiting for a better fix.';state('weak','Low GPS accuracy');last=null;return;}
  const dt=last?(time-last.time)/1000:0;let speed=Number.isFinite(c.speed)&&c.speed>=0?c.speed:null;
  if(speed===null&&last&&dt>=1&&dt<30&&c.accuracy<25&&last.accuracy<25)speed=distance(last.point,point)/dt;
  if(speed!==null&&speed>90)speed=null;
  // Travel away from the proposal still takes time. Measuring only from the
  // last raw fix would permanently reject a rejoin more than 250 m ahead.
  const elapsed=(time-lastMatchTime)/1000;
  const advance=lastMatchTime ? Math.max(250,Math.max(speed??0,15)*elapsed*2+c.accuracy*2) : Infinity;
  const p=progress(route,point,along,advance);
  measurements.speed=speed;
  if(!p||p.offRoute>Math.max(65,c.accuracy*2)){
   clearTravel();
   renderMeasurements();
   el('gpsCueTitle').textContent='Turn cues paused';
   el('gpsInstruction').textContent='You’re off the proposed route. Stop somewhere safe before replanning.';
   last={point,time,accuracy:c.accuracy};
   if(el('gpsFollow').checked){
    if(firstFix || panel.dataset.state!=='offroute'){
     map.setView([c.latitude,c.longitude],Math.min(map.getZoom(),16),{animate:false});
    }else map.panTo([c.latitude,c.longitude],{animate:true,duration:.4});
   }
   firstFix=false;
   state('offroute','Off proposed route');
   return;
  }
  // A short connector can put the device near the endpoint before the last
  // section starts. Keep the flag, distance, timing and voice cue together.
  const arrival=distance(point,route.destination)<Math.max(20,c.accuracy)&&p.remaining<50;
  el('gpsCueTitle').textContent=arrival?'To mapped endpoint':p.last?'To proposed destination':'Section '+(p.index+2)+' in';
  currentIndex=p.index;along=p.along;lastMatchTime=time;last={point,time,accuracy:c.accuracy};
  measurements.match=p;
  measurements.arrival=arrival;
  renderMeasurements();
  el('gpsCurrent').textContent=arrival?'':p.current;
  el('gpsRoadName').textContent='ON '+(p.road||'Mapped connector');
  maneuver(arrival?'Arrive':p.next);
  el('gpsProgress').value=route.total?Math.min(100,p.along/route.total*100):0;el('gpsProgress').setAttribute('aria-valuetext',Math.round(el('gpsProgress').value)+' percent of proposed route');el('gpsSection').textContent='Section '+(p.index+1)+' / '+sections.length;
  const moving=speed!==null&&speed>=1.5,seconds=moving?p.remaining/speed:null;
  el('gpsDuration').textContent=seconds===null?'—':'~'+timeText(seconds);el('gpsArrival').textContent=seconds===null?'Pace needed':new Date(Date.now()+seconds*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  setRisk(p.index);
  if(arrival)junction.clear();
  else junction.show(route,p.index,point);
  const instruction=arrival?'Near the proposed destination. Confirm the actual entrance or unit.':p.next;
  if(el('gpsInstruction').textContent!==instruction)el('gpsInstruction').textContent=instruction;
  if(panel.dataset.state==='offroute')firstFix=true;
  state(arrival?'arrival':'tracking',arrival?'Near mapped endpoint':'GPS tracking');announce(p,arrival,speed);
  if(el('gpsFollow').checked){if(firstFix)map.setView([c.latitude,c.longitude],17,{animate:false});else map.panTo([c.latitude,c.longitude],{animate:true,duration:.4});}firstFix=false;
 }
 el('gpsStart').onclick=()=>{
  if(document.hidden||!isPlannerFullscreen()||!route||watch!==null)return;
  if(!navigator.geolocation){
   stop('Device location is unavailable. You can still preview the proposed route.');
   state('denied','GPS unavailable');
   return;
  }
  map.closePopup();
  panel.scrollTop=0;
  following(true);
  el('gpsDistanceLabel').textContent='Remaining';
  el('gpsDurationLabel').textContent='Travel time';
  stop('Waiting for GPS…');state('waiting','Acquiring GPS');el('gpsStart').disabled=true;el('gpsStop').disabled=false;const session=generation;lastFix=Date.now();
  try{watch=navigator.geolocation.watchPosition(position=>{if(generation===session)fix(position);},error=>{if(generation!==session)return;if(error.code===1){stop('Location permission denied. Allow location and retry when safe.');state('denied','GPS unavailable');}else stale('GPS signal unavailable. Waiting for another position.');},{enableHighAccuracy:true,maximumAge:1000,timeout:15000});}catch{stop('Device location is unavailable.');state('denied','GPS unavailable');return;}
  display.start();
  timer=setInterval(()=>{if(watch!==null&&panel.dataset.state!=='stale'&&Date.now()-lastFix>15000)stale();},1000);
 };
 el('gpsRisk').onclick=()=>{
  if(currentIndex===null)return;
  walkthrough.pause();
  if(watch!==null)following(false);
  review.inspectSection(currentIndex,{popup:true});
 };
 el('gpsVoice').onchange=()=>{spoken=null;speaker.reset();};
 map.on('dragstart',()=>{if(watch!==null)following(false);});
 el('gpsFollow').onchange=()=>following(el('gpsFollow').checked);
 // A zoom animation can finish after the next fix and pull the map back.
 el('gpsRecenter').onclick=()=>{following(true);if(marker)map.setView(marker.getLatLng(),Math.max(16,map.getZoom()),{animate:false});};
 function overview(){
  if(!route)return;
  map.closePopup();
  if(watch!==null)following(false);
  const bounds=L.latLngBounds(route.edges.flatMap(e=>[[e.a[1],e.a[0]],[e.b[1],e.b[0]]]));
  fitView(map,bounds);
 }
 el('gpsOverview').onclick=()=>{walkthrough.inspect();overview();};
 el('gpsStop').onclick=el('returnToPreview').onclick=()=>{
  const index=currentIndex??previewIndex;
  stop();
  preview(index);
  review.inspectSection(index);
  overview();
  panel.scrollTop=0;
  el('gpsStart').focus({preventScroll:true});
 };
 el('prepareReplan').onclick=()=>{
  if(panel.dataset.state!=='offroute'||!mayReplan()){
   if(watch!==null && panel.dataset.state==='offroute')stale();
   return;
  }
  const [longitude,latitude]=last.point;
  stop();
  onReplan({latitude,longitude});
 };
 el('gpsExit').onclick=()=>el('fullscreen').click();
 document.addEventListener('fullscreenchange',availability);window.addEventListener('plannerfullscreenchange',availability);window.addEventListener('pagehide',pauseForBackground);document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseForBackground();});availability();
 return {
  get available(){return !!route;},
  refreshUnits,
  overview,
  showPreview(){
   if(watch!==null)return;
   if(review.selectedIndex!==null&&panel.dataset.state==='ready')preview(review.selectedIndex,true);
   else overview();
  },
  setVehicle(value){stop();vehicle=value??null;},
  setRoute(result){
   stop();
   speaker.setRoute(result);
   sections=result?.segments??[];
   estimate=result?.route_metrics?.estimated_seconds;
   route=result?.status==='proposal'&&result.geometry_alignment?.status==='matched'&&sections.length?prepareRoute(sections):null;
   if(!route?.edges.length)route=null;
   el('gpsSection').textContent=route?sections.length+' proposed sections':'No active route';
   el('gpsInstruction').textContent=route?'Route loaded. Start guidance when ready.':'Load a mapped route to start guidance.';
   state('ready',route?'Route preview':'No route loaded');
   availability();
  },
  stop
 };
}
