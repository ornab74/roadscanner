import {distance} from './route-progress.mjs';
import {quickStart} from './quick-start.mjs';
import {routeComparison,objectiveLabels} from './route-comparison.mjs';
import {vehicleMapIcon,vehicleMarkerElement} from './vehicle-marker.mjs';
import {mountVehicleGuidance} from './vehicle-guidance.mjs';
import {gpsGuidance,isPlannerFullscreen} from './gps-guidance.mjs';
import {api,byId,bindLogout,requireSession} from './common.mjs';
import {attachRadar} from './map-radar.mjs';
import {plannerMap,readContextImage,fitView} from './planner-map.mjs';
import {plannerReview} from './planner-review.mjs';
import {sceneFields} from './scene-fields.mjs';
import {parseCoordinates,scenePayload,notesForRequest,observationFields,hasObservation} from './planner-data.mjs';

bindLogout();
const panel = document.querySelector('.planner-panel');
const main = document.querySelector('.planner-content');
const start = {key:'start', field:byId('startPlace'), results:byId('startResults'), button:byId('findStart'), pin:byId('pickStart')};
const end = {key:'destination', field:byId('endPlace'), results:byId('endResults'), button:byId('findEnd'), pin:byId('pickEnd')};
const endpoints = [start,end];
const tabs = ['route','scene','reports'];
let map, basemap, review, gps, comparison, alternatives;
let mode = 'route', ready = false, balance = 0, free = null, config = {}, vehicles = [];
let pick = null, task = '', pending = null, stopRequested = false, locating = false;
let history = [], historyGeneration = 0, historyLimit = 20, images = [], locationGeneration = 0;
const locked = () => !ready || !!task || !!pending;
const isScene = () => mode === 'scene';
const selectedVehicle = () => !isScene() && byId('travelMode').value === 'driving' ?
  vehicles.find(v => v.id === byId('routeVehicle').value) : null;
const read = path => api(path,{signal:AbortSignal.timeout(15000)});
const post = (path,body,key) => api(path,{
  method:'POST',body:JSON.stringify(body),headers:key ? {'Idempotency-Key':key} : {},
  signal:AbortSignal.timeout(key ? 210000 : path.endsWith('/atlas') ? 90000 : 20000)
});

function status(text = '', tone = 'info') {
  byId('plannerStatus').textContent = text;
  byId('feedback').hidden = !text;
  byId('feedback').dataset.tone = tone;
  byId('dismissStatus').hidden = tone === 'busy' || !ready;
  byId('feedback').scrollTop = 0;
}
byId('dismissStatus').onclick = () => status();
function showMap(visible = true) {
  main.classList.toggle('editor-expanded',!visible);
  const toggle = byId('toggleMap');
  toggle.setAttribute('aria-expanded',String(visible));
  toggle.title = visible ? 'Hide map' : 'Show map';
  toggle.setAttribute('aria-label',toggle.title);
  if (!visible) {
    setPick(null);
    basemap.layers(false);
  }
}
byId('toggleMap').onclick = () => showMap(main.classList.contains('editor-expanded'));
function setPick(ep) {
  pick = ep;
  for (const point of endpoints) point.pin.setAttribute('aria-pressed',String(ep === point));
  byId('pickHint').hidden = !ep;
  if (ep) {
    showMap();
    byId('pickText').textContent = 'Tap the map to set '+(ep === start ? 'A' : 'B')+'.';
    basemap.layers(false);
  }
  if (map) map.getContainer().style.cursor = ep ? 'crosshair' : '';
}
function updateControls() {
  const busy = locked();
  const driving = byId('travelMode').value === 'driving';
  byId('journeyInputs').disabled = busy;
  byId('useLocation').disabled = locating;
  byId('endPending').hidden = !pending || !!task;
  byId('routeVehicle').disabled = !driving;
  byId('routeObjective').querySelector('option[value=fuel]').disabled = !driving;
  byId('swapPoints').disabled = !start.field.value && !end.field.value;
  byId('clearImages').hidden = !images.length;
  byId('contextImages').disabled = byId('captureEndpoint').disabled = images.length >= 2;
  for (const ep of endpoints) if (ep.marker?.dragging) {
    if (busy || isPlannerFullscreen()) ep.marker.dragging.disable();
    else ep.marker.dragging.enable();
  }
  if (busy) setPick(null);
  for (const tab of tabs) byId(tab+'Tab').disabled = busy;
  byId('closeAnalysis').disabled = byId('reopenReview').disabled = busy;
  byId('showGuidance').disabled = busy;
  byId('refreshReports').disabled = busy;
  byId('savedReports').inert = busy;
  byId('toggleMap').disabled = byId('fullscreen').disabled = busy;
  byId('fitRoute').disabled = busy || !endpoints.some(ep=>ep.field.value.trim());
  byId('fitRoute').hidden = isPlannerFullscreen() && !start.point && !end.point;
  const unavailable = isScene() ? !byId('sceneModel').value : config.routes_available === false;
  byId('analyzeRoute').disabled = !ready || !!task || (!pending && (balance < 1 || unavailable || config.work_paused));
  byId('analyzeRoute').setAttribute('aria-busy',String(task === 'scan'));
  byId('actionLabel').textContent = task === 'scan' ? 'Analyzing…' : pending ? 'Check pending scan' : isScene() ? 'Scan scene' : 'Plan route';
  byId('analyzeRoute').querySelector('.cost').hidden = !!pending || task === 'scan';
  byId('compareRoutes').hidden = isScene() || !driving || !!pending;
  byId('compareRoutes').disabled = busy || unavailable || !!config.work_paused || balance < 4;
  byId('stopComparison').hidden = task !== 'compare';
  byId('stopComparison').disabled = stopRequested;
  byId('allowance').textContent = !ready ? '' : config.work_paused || unavailable ?
    (isScene() ? 'Scene scans are unavailable right now.' : 'New route plans are paused. Saved reports are still available.') :
    balance < 1 ? 'No scans available. Check your account for limits and allowances.' :
    (free?.enabled ? free.browser_remaining+' free today · resets at midnight UTC. Shared limits apply. Failed free attempts count.' : balance+' scans available.')+
    (!isScene() && driving && balance < 4 ? ' Comparing routes requires four available scans.' : '');
  byId('modelName').textContent = !config.route_model || config.route_model === 'gpt-6-luna' ? 'GPT-6 Luna' : config.route_model;
}
function cancelLookups() {
  locationGeneration++;
  locating = false;
  byId('useLocation').disabled = false;
  for (const ep of endpoints) {
    ep.generation++;
    ep.results.replaceChildren();
    ep.button.disabled = false;
  }
}
function begin(name, text) {
  task = name;
  if (['capture','atlas','scan','compare','report'].includes(name)) showMap();
  cancelLookups();
  updateControls();
  status(text,'busy');
}
function finish() {
  task = '';
  updateControls();
}
document.addEventListener('qrs-site-config', event => {config = event.detail; updateControls();});
async function account() {
  const user = await requireSession();
  if (!user) return null;
  balance = user.browser_scan_credits ?? user.api_credits ?? 0;
  free = user.free_allowance;
  byId('creditBalance').textContent = balance+(balance === 1 ? ' scan' : ' scans');
  byId('creditBalance').title = 'Account and scan allowance';
  updateControls();
  return user;
}
function activeTab(tab, sync = true) {
  for (const id of tabs) byId(id+'Tab').setAttribute('aria-pressed',String(tab === id));
  const hash = tab === 'route' ? '' : '#'+tab;
  if (sync && location.hash !== hash) window.history.replaceState(null,'',location.pathname+location.search+hash);
}
function showReview(focus = true) {
  if (isPlannerFullscreen() || pending) return;
  activeTab(mode);
  showMap();
  byId('editor').hidden = byId('historyPanel').hidden = byId('reopenReview').hidden = true;
  byId('review').hidden = false;
  if (focus) {
    panel.scrollTop = 0;
    byId('reviewHeading').focus({preventScroll:true});
  }
}
function showEditor() {
  byId('review').hidden = byId('historyPanel').hidden = true;
  byId('editor').hidden = false;
  byId('reopenReview').hidden = !review?.current;
  panel.scrollTop = 0;
}
function clearReview() {
  if (!review || (!review.current && byId('routeComparison').hidden)) return;
  review.clear();
  comparison.clear();
  alternatives.clearLayers();
  gps.setRoute(null);
  byId('reopenReview').hidden = true;
  if (!byId('review').hidden) showEditor();
}
function showTab(tab, sync = true) {
  if (locked()) return;
  cancelLookups();
  status();
  setPick(null);
  if (tab === 'reports') {
    byId('historyPanel').hidden = false;
    byId('editor').hidden = byId('review').hidden = byId('reopenReview').hidden = true;
    panel.scrollTop = 0;
  } else {
    if (tab !== mode) {
      clearReview();
      mode = tab;
      vehiclePreview();
    }
    byId('editorTitle').textContent = isScene() ? 'Scan a scene' : 'Plan a route';
    byId('startLabel').textContent = isScene() ? 'Observation point' : 'Start';
    byId('sceneForm').hidden = !isScene();
    byId('analyzeRoute').setAttribute('aria-describedby','allowance '+(isScene()?'sceneDisclosure':'routeDisclosure'));
    for (const id of ['routeForm','routeDisclosure','planInfo','endpointTip']) byId(id).hidden = isScene();
    byId('analyzeRoute').querySelector('use').setAttribute('href','/images/tools.svg#'+(isScene()?'scan':'route'));
    showEditor();
  }
  activeTab(tab,sync);
  updateControls();
}
for (const tab of tabs) byId(tab+'Tab').onclick = () => showTab(tab);
const selectedTab = () => ['#scene','#reports'].includes(location.hash) ? location.hash.slice(1) : 'route';
window.addEventListener('hashchange',() => {if (ready && !locked() && !isPlannerFullscreen()) showTab(selectedTab());});
byId('closeAnalysis').onclick = () => {status(); showEditor(); start.field.focus({preventScroll:true});};
byId('reopenReview').onclick = () => showReview();
function icon(ep) {
  if (ep === start && selectedVehicle()) return vehicleMapIcon(selectedVehicle(),0,'A');
  const badge = document.createElement('div');
  badge.className = 'point-marker'+(ep === end ? ' end' : '');
  badge.textContent = ep === start ? 'A' : 'B';
  return L.divIcon({className:'',html:badge,iconSize:[32,32],iconAnchor:[16,16]});
}
function vehiclePreview() {
  const vehicle = selectedVehicle();
  const walking = byId('travelMode').value === 'walking';
  const host = byId('routeVehiclePreview');
  host.replaceChildren();
  mountVehicleGuidance(host,vehicle);
  byId('routeVehiclePreviewGuidance').hidden = !vehicle;
  if (vehicle) host.append(vehicleMarkerElement(vehicle),document.createTextNode(vehicle.name+' · start pin, not a GPS fix'));
  else if (walking) host.textContent = 'Walking routes do not use garage vehicles.';
  optionsSummary();
  gps?.setVehicle(vehicle);
  start.marker?.setIcon(icon(start));
}
function optionsSummary() {
  const walking = byId('travelMode').value === 'walking';
  byId('optionsSummary').textContent = (walking ? 'Walking' : selectedVehicle()?.name ?? 'Generic')+
    (byId('routeNotes').value.trim() ? ' + notes' : '');
}
function removePoint(ep) {
  ep.generation++;
  ep.results.replaceChildren();
  ep.button.disabled = false;
  if (ep === start) {
    locationGeneration++;
    locating = false;
    byId('useLocation').disabled = false;
  }
  if (ep.marker) map.removeLayer(ep.marker);
  ep.marker = null;
  ep.point = null;
  ep.context = '';
}
function setPoint(ep, point, label, context = '') {
  removePoint(ep);
  ep.field.value = label ?? point.latitude.toFixed(6)+', '+point.longitude.toFixed(6);
  ep.point = point;
  ep.context = context;
  ep.marker = L.marker([point.latitude,point.longitude],{
    draggable:!locked() && !isPlannerFullscreen(),icon:icon(ep),title:ep === start ? 'A · Start' : 'B · Destination'
  }).addTo(map);
  ep.marker.on('dragend',() => {
    const value = ep.marker.getLatLng().wrap();
    if (Math.abs(value.lat)>85) {
      ep.marker.setLatLng([ep.point.latitude,ep.point.longitude]);
      status('Move the pin between latitudes −85 and 85.','error');
      return;
    }
    clearReview();
    setPoint(ep,{latitude:value.lat,longitude:value.lng});
    status();
  });
  updateControls();
}
function resolve(ep) {
  if (!ep.point) {
    const typed = parseCoordinates(ep.field.value);
    if (!typed) {
      ep.field.focus();
      throw Error('Choose '+(ep === start ? 'point A' : 'destination B')+' on the map, enter coordinates, or search and select a result.');
    }
    setPoint(ep,typed);
  }
  return ep.point;
}
function validateJourney() {
  const a = resolve(start), b = resolve(end);
  if (distance([a.longitude,a.latitude],[b.longitude,b.latitude]) < 1) throw Error('Start and destination are too close. Choose a different destination.');
}
function fit() {
  showMap();
  const points = endpoints.filter(ep => ep.point).map(({point:p}) => [p.latitude,p.longitude]);
  if (!points.length) throw Error('Select a point to center the map.');
  fitView(map,points,points.length === 1 ? 16 : 18);
}
function choose(ep,point,label,context) {
  clearReview();
  setPick(null);
  setPoint(ep,point,label,context);
  fit();
}
function placePicked(latlng) {
  if (!pick || locked()) return false;
  const point = latlng.wrap();
  if (Math.abs(point.lat)>85) {status('Choose a point between latitudes −85 and 85.','error');return true;}
  const ep = pick;
  clearReview();
  setPoint(ep,{latitude:point.lat,longitude:point.lng});
  setPick(null);
  status();
  return true;
}
for (const ep of endpoints) {
  ep.generation = 0;
  ep.field.addEventListener('input',() => {
    removePoint(ep);
    clearReview();
    setPick(null);
    status();
    updateControls();
  });
  ep.field.addEventListener('keydown',event => {
    if (event.key === 'Enter') {event.preventDefault();ep.button.click();}
    if (event.key === 'Escape') {ep.results.replaceChildren();ep.generation++;ep.button.disabled=false;status();}
  });
  ep.pin.onclick = () => {cancelLookups();status();setPick(pick === ep ? null : ep);};
  ep.button.onclick = async () => {
    if (locked()) return;
    cancelLookups();
    const query = ep.field.value.trim(), generation = ep.generation;
    const valid = () => generation === ep.generation && !locked();
    setPick(null);
    ep.results.replaceChildren();
    try {
      if (!query) {ep.field.focus();throw Error('Enter a place or coordinates to search.');}
      const coords = parseCoordinates(query);
      if (coords) {choose(ep,coords);status();return;}
      if (query.length < 3 || query.length > 200) throw Error('Use 3–200 characters for a place search.');
      ep.button.disabled = true;
      status('Finding places…','busy');
      const places = await post('/api/route/geocode',{query});
      if (!valid()) return;
      if (!places.length) throw Error('No street match. Include city and region or use a map pin.');
      status();
      for (const p of places) {
        const option = document.createElement('button');
        option.textContent = [p.accuracy_label,p.label,p.unit_removed?'Unit number not located':''].filter(Boolean).join(' · ');
        option.onclick = () => {
          if (!valid()) return;
          const context = [p.accuracy_label,p.unit_removed?'Unit number not located.':''].filter(Boolean).join('. ');
          choose(ep,{latitude:p.latitude,longitude:p.longitude},p.label,context);
          status((context ? context+' ' : '')+'Confirm the pin or drag it to the entrance.');
        };
        ep.results.append(option);
      }
      ep.results.firstChild.focus();
    } catch (error) {
      if (valid()) status(error.code === 'geocoder_busy' ? 'Search is busy. Wait two seconds and retry.' : error.message,'error');
    } finally {
      if (generation === ep.generation) ep.button.disabled = false;
    }
  };
}
byId('cancelPick').onclick = () => setPick(null);
byId('swapPoints').onclick = () => {
  const [a,b] = endpoints.map(ep => ({point:ep.point,label:ep.field.value,context:ep.context}));
  clearReview();
  setPick(null);
  for (const [ep,value] of [[start,b],[end,a]]) {
    if (value.point) setPoint(ep,value.point,value.label,value.context);
    else {removePoint(ep);ep.field.value=value.label;}
  }
  if (start.point || end.point) fit();
  status();
  updateControls();
};
byId('fitRoute').onclick = () => {
  try {
    if (!locked()) for (const ep of endpoints) {
      if (!ep.point && parseCoordinates(ep.field.value)) resolve(ep);
    }
    fit();status();
  } catch (error) {status(error.message,'error');}
};
byId('useLocation').onclick = () => {
  cancelLookups();
  const ticket = locationGeneration;
  const unavailable = () => {
    if (ticket !== locationGeneration || locked()) return;
    locating = false;
    updateControls();
    status('Location unavailable. Enter coordinates, search, or use a map pin.','error');
  };
  if (!navigator.geolocation) {unavailable();return;}
  setPick(null);
  locating = true;
  updateControls();
  status('Waiting for device location…','busy');
  navigator.geolocation.getCurrentPosition(({coords}) => {
    if (ticket !== locationGeneration || locked()) return;
    if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude) || Math.abs(coords.latitude)>85 || Math.abs(coords.longitude)>180) {unavailable();return;}
    choose(start,{latitude:coords.latitude,longitude:coords.longitude});
    const accuracy = Number.isFinite(coords.accuracy) ? 'Location accuracy ±'+Math.round(coords.accuracy)+' m. ' : '';
    status(accuracy+'Check pin A before scanning.');
  },unavailable,{enableHighAccuracy:true,timeout:12000,maximumAge:0});
};
for (const [id,ep] of [['inspectStartAccess',start],['inspectEndAccess',end]]) {
  byId(id).onclick = () => {
    try {
      const point = resolve(ep);
      setPick(null);
      showMap();
      map.setView([point.latitude,point.longitude],19,{animate:false});
      status('Inspect the actual entrance. Drag the pin if necessary. Access is unverified.');
    } catch (error) {status(error.message,'error');}
  };
}
byId('travelMode').onchange = () => {
  if (byId('travelMode').value === 'walking' && byId('routeObjective').value === 'fuel') byId('routeObjective').value = 'balanced';
  clearReview();
  vehiclePreview();
  updateControls();
  status();
};
byId('routeVehicle').onchange = () => {clearReview();vehiclePreview();status();};
byId('routeObjective').onchange = () => {clearReview();status();};
byId('routeNotes').oninput = () => {clearReview();optionsSummary();};
const observations = sceneFields({onEdit:() => {clearReview();status();},notify:status});

function previews() {
  byId('imagePreviews').replaceChildren(...images.map(({image},index) => {
    const img = new Image();
    img.src = image;
    img.alt = 'Endpoint image '+(index+1);
    return img;
  }));
  byId('imageCount').textContent = images.length+' / 2';
  updateControls();
}
byId('clearImages').onclick = () => {images=[];previews();clearReview();status();};
byId('captureEndpoint').onclick = async () => {
  if (locked() || images.length >= 2) return;
  begin('capture','Capturing the visible map…');
  try {
    const frame = await basemap.capture(start.point,end.point);
    images.push({image:frame.image,caption:'Captured endpoint map bounds '+JSON.stringify(frame.bounds)});
    clearReview();
    previews();
    status('Map view added.');
  } catch (error) {status(error.message,'error');}
  finally {finish();}
};
byId('contextImages').onchange = async event => {
  if (locked() || !event.target.files.length) return;
  const files = Array.from(event.target.files);
  const available = 2-images.length;
  begin('images','Preparing images…');
  try {
    const batch = await Promise.all(files.slice(0,available).map(readContextImage));
    for (const image of batch) images.push({image,caption:'User-supplied endpoint image'});
    clearReview();
    previews();
    status(files.length>available ? 'Only the first '+available+' selected image(s) fit. Check the previews.' : '');
  } catch (error) {status(error.message,'error');}
  finally {event.target.value='';finish();}
};

function display(result, kind, keepComparison = false) {
  setPick(null);
  alternatives.clearLayers();
  if (!keepComparison) comparison.clear();
  gps.setRoute(kind === 'route' ? result : null);
  review.draw(result,kind);
  byId('showGuidance').hidden = !gps.available;
  byId('closeAnalysis').lastChild.textContent = kind === 'scene' ? 'Edit scene' : 'Edit journey';
  if (task === 'compare') return;
  if (result.status === 'needs_context') {
    const reference = result.alignment_failure && /^[a-f0-9-]{36}$/.test(result.operation_id ?? '') ?
      ' Reference '+result.operation_id+' ('+result.alignment_failure.code+').' : '';
    status('No mapped route returned. One scan was used because provider work ran.'+reference,'error');
  } else if (kind === 'route' && !gps.available) {
    status('GPS is unavailable for this proposal. Dashed geometry is unverified.','error');
  } else status();
}
byId('prepareAtlas').onclick = async () => {
  if (locked()) return;
  try {validateJourney();} catch (error) {status(error.message,'error');return;}
  begin('atlas','Preparing street and satellite views. No scan used.');
  try {
    const result = await post('/api/route/atlas',{start:start.point,destination:end.point,mode:byId('travelMode').value});
    display(result,'atlas');
  } catch (error) {status(error.message,'error');}
  finally {finish();}
};
function routeInputs() {
  validateJourney();
  const notes = notesForRequest({start:start.context,destination:end.context},byId('routeNotes').value,images.map(img=>img.caption));
  const vehicle = selectedVehicle();
  return {start:start.point,destination:end.point,mode:byId('travelMode').value,notes,context_images:images.map(img => img.image),
    ...(vehicle ? {vehicle_id:vehicle.id} : {})};
}
function sceneInputs() {
  const point = resolve(start);
  const fields = observations.read();
  if (!end.field.value.trim() || end.field.value.trim().length > 256) end.field.focus();
  else if (!Object.values(fields).some(hasObservation)) byId('sceneForm').querySelector('[data-observation]').focus();
  return scenePayload(point,end.field.value,{
    model:byId('sceneModel').value,vehicle:byId('sceneVehicle').value,
    ...fields
  });
}
async function refreshAfterWork() {
  const [credit, reports] = await Promise.allSettled([account(),loadHistory()]);
  if (credit.status === 'rejected') byId('creditBalance').textContent = 'Account';
  if (reports.status === 'rejected') byId('savedReports').textContent = 'Could not load history. Select Refresh to retry.';
}
byId('analyzeRoute').onclick = async () => {
  if (task || !ready || byId('analyzeRoute').disabled) return;
  const checking = !!pending;
  let sent = false;
  try {
    const body = pending?.body ?? (isScene() ? sceneInputs() : routeInputs());
    if (isScene()) map.setView([start.point.latitude,start.point.longitude],16,{animate:false});
    begin('scan',pending ? 'Checking the original request…' : isScene() ? 'Scanning your observations…' : 'Capturing the street overview…');
    if (!pending && !isScene()) {
      fit();
      body.map = await basemap.capture(start.point,end.point,true);
      body.objective = byId('routeObjective').value;
    }
    pending ??= {key:crypto.randomUUID(),body,path:isScene()?'/api/session/scans':'/api/route/analyze'};
    status(isScene() ? 'Assessing your observations…' : 'Analyzing streets, entrances and weather. This can take up to three minutes.','busy');
    sent = true;
    const result = await post(pending.path,pending.body,pending.key);
    if (!result || (isScene() ? !result.report_id : !['needs_context','proposal'].includes(result.status))) {
      throw Error('Incomplete scan response.');
    }
    pending = null;
    display(result,mode);
  } catch (error) {
    const ended = ['route_analysis_failed','scan_failed','route_analysis_unavailable','scan_unavailable'].includes(error.code);
    const rejected = !checking && error.status && error.status < 500 && error.code !== 'idempotency_conflict';
    if (ended || rejected || (!checking && ['route_model_not_configured','model_unavailable','report_storage_unavailable'].includes(error.code))) pending = null;
    const message = pending ? 'The result is unconfirmed. Check pending scan retries the same request. If it never reached the server, the normal scan cost applies.' : error.message;
    status(message,'error');
  } finally {
    if (sent) await refreshAfterWork();
    finish();
  }
};

byId('endPending').onclick = () => {
  pending = null;
  showTab('reports');
  status('The original request may still finish. Refresh History before starting a new scan.');
};
const dialog = byId('compareDialog');
byId('compareRoutes').onclick = () => {
  try {
    routeInputs();
    dialog.returnValue = '';
    dialog.showModal();
  } catch (error) {status(error.message,'error');}
};
byId('stopComparison').onclick = () => {
  stopRequested = true;
  byId('stopComparison').disabled = true;
  status('Stopping after current requests finish…','busy');
};
dialog.addEventListener('close',async () => {
  if (dialog.returnValue !== 'compare' || locked() || byId('compareRoutes').disabled) return;
  let completed = 0, success = 0;
  const failures = [];
  try {
    const body = routeInputs();
    stopRequested = false;
    begin('compare','Capturing one overview for four requests…');
    fit();
    body.map = await basemap.capture(start.point,end.point,true);
    clearReview();
    comparison.begin();
    showReview(false);
    const queue = ['fastest','simplest','caution','fuel'];
    const progress = () => {
      status((stopRequested ? 'Stopping · ' : '')+completed+' of 4 attempts finished. '+success+' saved.','busy');
    };
    progress();
    async function run() {
      while (queue.length && !stopRequested) {
        const objective = queue.shift();
        try {
          const result = await post('/api/route/analyze',{...body,objective},crypto.randomUUID());
          if (result.status === 'proposal' && result.geometry_alignment?.status === 'matched' && result.route_metrics) {
            success++;
            comparison.add(result);
          } else {
            const reference = result.alignment_failure && /^[a-f0-9-]{36}$/.test(result.operation_id ?? '') ?
              ' Reference '+result.operation_id+' ('+result.alignment_failure.code+').' : '';
            failures.push(objectiveLabels[objective]+' — '+(result.summary || 'No mapped proposal.')+reference);
          }
        } catch (error) {
          failures.push(objectiveLabels[objective]+' — '+error.message);
        } finally {
          completed++;
          progress();
          comparison.progress(completed+'/4 finished. '+failures.join(' '));
        }
      }
    }
    await Promise.all([run(),run()]);
    comparison.progress((stopRequested ? 'Stopped. ' : 'Complete. ')+success+' saved. '+failures.join(' '));
    status(success ? '' : 'No mapped routes returned. Check the details below and edit your journey.','error');
  } catch (error) {status(error.message,'error');}
  finally {
    if (completed) await refreshAfterWork();
    finish();
  }
});

function drawHistory() {
  const host = byId('savedReports');
  const filter = byId('reportFilter').value;
  const rows = history.filter(item => !filter || item.operation_kind === filter);
  host.replaceChildren();
  byId('moreReports').hidden = rows.length <= historyLimit;
  if (!rows.length) host.textContent = history.length ? 'No matching reports.' : 'Your saved routes and scene scans will appear here.';
  for (const row of rows.slice(0,historyLimit)) {
    const button = document.createElement('button');
    const title = document.createElement('strong');
    title.textContent = ({route:'Route',scan:'Scene scan'})[row.operation_kind] ?? 'Report';
    const date = new Date(row.created_at*1000);
    const time = document.createElement('time');
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
    const id = document.createElement('small');
    id.textContent = '#'+row.report_id;
    button.append(title,time,id);
    button.onclick = () => openHistory(row.report_id);
    host.append(button);
  }
}
async function loadHistory() {
  const ticket = ++historyGeneration;
  const rows = await read('/api/reports');
  if (ticket !== historyGeneration) return;
  history = rows;
  drawHistory();
}
async function openHistory(id) {
  if (locked()) return;
  begin('report','Opening report…');
  try {
    const result = await read('/api/reports/'+id);
    const kind = result.provenance?.source === 'llm_visual_proposal' ? 'route' : 'scene';
    clearReview();
    // Restore only data saved with this report. Never attach previous uploads to a new trip.
    for (const ep of endpoints) {removePoint(ep);ep.field.value='';}
    images = [];
    previews();
    byId('routeNotes').value = '';
    byId('routeVehicle').value = '';
    byId('travelMode').value = result.mode === 'walking' ? 'walking' : 'driving';
    byId('routeObjective').value = result.objective ?? 'balanced';
    mode = kind;
    const obs = result.observations;
    observations.write({});
    byId('sceneVehicle').value = 'Car';
    if (kind === 'route') {
      if (vehicles.some(vehicle => vehicle.id === result.vehicle?.id)) byId('routeVehicle').value = result.vehicle.id;
      for (const ep of endpoints) if (result[ep.key]) setPoint(ep,result[ep.key]);
    } else if (obs) {
      if (Number.isFinite(obs.latitude) && Number.isFinite(obs.longitude) && Math.abs(obs.latitude)<=85 && Math.abs(obs.longitude)<=180) setPoint(start,{latitude:obs.latitude,longitude:obs.longitude});
      end.field.value = obs.destination ?? '';
      observations.write(Object.fromEntries(observationFields.map(k => [k,hasObservation(obs[k]) ? obs[k] : ''])));
      if ([...byId('sceneModel').options].some(option => option.value === obs.model)) byId('sceneModel').value = obs.model;
      const vehicleType = byId('sceneVehicle');
      vehicleType.value = [...vehicleType.options].find(o=>o.value.toLowerCase()===obs.vehicle_type?.toLowerCase())?.value ?? 'Other';
      if (start.point) fit();
    }
    vehiclePreview();
    finish();
    showTab(kind);
    display(result,kind);
    if (kind === 'route' && result.vehicle && !byId('routeVehicle').value) {
      status('The saved vehicle isn’t available in your garage. Choose a vehicle before planning again.');
    }
  } catch (error) {status(error.message,'error');}
  finally {finish();}
}
byId('reportFilter').onchange = () => {historyLimit=20;drawHistory();};
byId('moreReports').onclick = () => {historyLimit+=20;drawHistory();};
byId('refreshReports').onclick = async () => {
  begin('refresh','Refreshing reports…');
  try {await loadHistory();status();}
  catch (error) {status(error.message,'error');}
  finally {finish();}
};

let fullscreenOpener = null;
function fullscreenChanged() {
  if (!map) return;
  const full = isPlannerFullscreen();
  basemap.layers(false);
  if (full) {showMap();cancelLookups();setPick(null);status();}
  byId('exitMap').hidden = !full || gps.available;
  byId('fullscreen').hidden = full;
  main.classList.toggle('guiding',full && gps.available);
  if (!full) main.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  document.querySelector('.account-navigation').inert = full;
  updateControls();
  requestAnimationFrame(() => {
    map.invalidateSize({animate:false});
    if (full !== isPlannerFullscreen()) return;
    if (full && gps.available) {
      gps.showPreview();
      byId('gpsStart').focus({preventScroll:true});
    } else if (full) {
      byId('exitMap').focus({preventScroll:true});
    } else {
      fullscreenOpener?.focus({preventScroll:true});
      fullscreenOpener = null;
    }
  });
}
async function fullscreen(event) {
  if (!map) return;
  if (document.fullscreenElement) {
    await document.exitFullscreen();
    return;
  }
  if (main.classList.contains('app-fullscreen')) main.classList.remove('app-fullscreen');
  else {
    fullscreenOpener = event.currentTarget;
    try {await main.requestFullscreen();return;}
    catch {main.classList.add('app-fullscreen');}
  }
  window.dispatchEvent(new Event('plannerfullscreenchange'));
}
for (const id of ['fullscreen','exitMap','showGuidance']) byId(id).onclick = fullscreen;
document.addEventListener('fullscreenchange',fullscreenChanged);
window.addEventListener('plannerfullscreenchange',fullscreenChanged);
window.addEventListener('keydown',event => {
  if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (pick) setPick(null);
  else if (main.classList.contains('app-fullscreen')) byId('exitMap').click();
});

async function loadPlanner() {
  byId('retryPlanner').hidden = true;
  status('Loading planner…','busy');
  updateControls();
  try {
    const user = await account();
    if (!user) return;
    basemap = plannerMap();
    map = basemap.map;
    const alternatePane = map.createPane('routeAlternatives');
    alternatePane.style.zIndex = '375';
    alternatePane.style.pointerEvents = 'none';
    alternatives = L.featureGroup().addTo(map);
    review = plannerReview({map,layer:basemap.layer,placePicked,showReview,showMap});
    comparison = routeComparison(byId('routeComparison'),(result,options) => {
      if (review.current !== result) display(result,'route',true);
      alternatives.clearLayers();
      for (const other of options) {
        if (other.report_id === result.report_id) continue;
        for (const s of other.segments) {
          L.polyline(s.geometry.coordinates.map(([lon,lat]) => [lat,lon]),{pane:'routeAlternatives',interactive:false,color:'#597999',weight:5,opacity:.65,dashArray:'7 9'}).addTo(alternatives);
        }
      }
      review.raise();
    });
    gps = gpsGuidance(map,review);
    if (location.hash === '#locationMap') {
      byId('radarToggle').checked = true;
      basemap.layers(true);
    }
    attachRadar(map);
    loadHistory().catch(() => {byId('savedReports').textContent='Reports unavailable. Select Refresh to retry.';});
    const [garage,models] = await Promise.all([
      read('/api/garage/vehicles').catch(() => ({vehicles:[],unavailable:true})),
      read('/api/config').catch(() => ({models:[]}))
    ]);
    vehicles = garage.vehicles.filter(v => ['car','motorcycle','truck'].includes(v.kind));
    for (const vehicle of vehicles) byId('routeVehicle').append(new Option(vehicle.name+' · '+vehicle.kind,vehicle.id));
    if (vehicles.some(vehicle => vehicle.id === garage.active_vehicle_id)) byId('routeVehicle').value = garage.active_vehicle_id;
    const select = byId('sceneModel');
    select.replaceChildren(...models.models.map(model => new Option(models.model_names?.[model] ?? model,model)));
    if (!select.options.length) select.append(new Option('Unavailable',''));
    const active = selectedVehicle();
    if (active) byId('sceneVehicle').value = active.kind[0].toUpperCase()+active.kind.slice(1);
    vehiclePreview();
    ready = true;
    showTab(selectedTab(),false);
    quickStart().catch(() => {});
    if (garage.unavailable) status('Garage unavailable. Reload before using a saved vehicle.','error');
  } catch (error) {
    byId('retryPlanner').hidden = false;
    status('Could not load the planner. Check your connection and retry.','error');
  }
}
byId('retryPlanner').onclick = () => map ? location.reload() : loadPlanner();
loadPlanner();
