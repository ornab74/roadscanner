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
import {parseCoordinates,scenePayload,notesForRequest,routeNotesText,hasObservation} from './planner-data.mjs';
import {blankDraft,hasDraft,reportDraft,linkedDraft} from './planner-drafts.mjs';
import {reportHistory} from './planner-history.mjs';
import {attachmentGallery,captureOutdated} from './planner-images.mjs';
import {plannerUnits} from './planner-units.mjs';
import {inputReview} from './planner-inputs.mjs';

bindLogout();
const panel = document.querySelector('.planner-panel');
const main = document.querySelector('.planner-content');
const singlePane = matchMedia('(max-width:479px) and (max-height:510px)');
const start = {key:'start', field:byId('startPlace'), results:byId('startResults'), button:byId('findStart'), pin:byId('pickStart')};
const end = {key:'destination', field:byId('endPlace'), results:byId('endResults'), button:byId('findEnd'), pin:byId('pickEnd')};
const endpoints = [start,end];
const tabs = ['route','scene','reports'];
let map, basemap, review, gps, comparison, alternatives;
const units = plannerUnits(() => {
  basemap?.refreshUnits();
  review?.refreshUnits();
  comparison?.refreshUnits();
  gps?.refreshUnits();
});
let mode = 'route', ready = false, balance = 0, free = null, config = {}, vehicles = [];
let pick = null, task = '', pending = null, stopRequested = false, locating = false;
let locationGeneration = 0;
const formFields = ['routeNotes','travelMode','routeObjective','routeVehicle','sceneModel','sceneVehicle'];
const drafts = {}, undo = {};
let defaults, savedReport = null, resumeMode = 'route';
const inHistory = () => !byId('historyPanel').hidden;
const locked = () => !ready || !!task || !!pending;
const isScene = () => mode === 'scene';
const selectedVehicle = () => !isScene() && byId('travelMode').value === 'driving' ?
  vehicles.find(v => v.id === byId('routeVehicle').value) : null;
const read = path => api(path,{signal:AbortSignal.timeout(15000)});
const reports = reportHistory({read,open:openHistory});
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
  // Hide form controls only after the pane switch. Hiding a focused field
  // from the resize media query alone can dismiss the software keyboard.
  main.classList.toggle('map-only',visible && singlePane.matches);
  const toggle = byId('toggleMap');
  toggle.querySelector('span').textContent = visible ? 'Back' : 'Map';
  toggle.setAttribute('aria-expanded',String(visible));
  toggle.title = visible ? (singlePane.matches ? 'Back to planner' : 'Hide map') : 'Show map';
  toggle.setAttribute('aria-label',toggle.title);
  if (!visible) {
    setPick(null);
    basemap.layers(false);
  }
}
byId('toggleMap').onclick = () => showMap(main.classList.contains('editor-expanded'));
// A phone with its keyboard open can report a landscape viewport narrower
// than the map and address controls together. Restore the previous layout
// when space returns, including a deliberately collapsed map.
let previousMap = true;
function switchPanes() {
  if (!ready || isPlannerFullscreen()) return;
  if (singlePane.matches) {
    previousMap = !main.classList.contains('editor-expanded');
    if (!pick) showMap(false);
  } else if (!pick) showMap(previousMap);
  revealField();
}
singlePane.addEventListener('change',switchPanes);
let fieldFrame;
function revealField() {
  cancelAnimationFrame(fieldFrame);
  const field = document.activeElement;
  if (panel.contains(field) && field.matches('input,textarea,select')) {
    fieldFrame = requestAnimationFrame(() => {
      if (field === document.activeElement) field.scrollIntoView({block:'center'});
    });
  }
}
window.addEventListener('resize',() => {if (singlePane.matches) revealField();});
function setPick(ep) {
  pick = ep;
  for (const point of endpoints) point.pin.setAttribute('aria-pressed',String(ep === point));
  byId('pickHint').hidden = byId('pickTarget').hidden = !ep;
  if (ep) {
    showMap();
    const letter = ep === start ? 'A' : 'B';
    byId('pickText').textContent = 'Tap the map or move it under the target.';
    byId('pickTarget').classList.toggle('end',ep === end);
    byId('setCenter').textContent = 'Set '+letter+' here';
    byId('setCenter').setAttribute('aria-label','Set '+letter+' here at the map center');
    basemap.layers(false);
    map.getContainer().setAttribute('aria-describedby','pickText');
    map.getContainer().focus({preventScroll:true});
  } else {
    byId('locationMap').removeAttribute('aria-describedby');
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
  for (const ep of endpoints) if (ep.marker?.dragging) {
    if (busy || isPlannerFullscreen() || savedReport || inHistory()) ep.marker.dragging.disable();
    else ep.marker.dragging.enable();
  }
  if (busy) setPick(null);
  for (const tab of tabs) byId(tab+'Tab').disabled = busy;
  byId('closeAnalysis').disabled = byId('reopenReview').disabled = busy;
  byId('showGuidance').disabled = busy;
  byId('draftLink').disabled = busy;
  byId('refreshReports').disabled = busy;
  byId('savedReports').inert = busy;
  for (const id of ['resumeWorkspace','backToReports','newDraft','restoreDraft','forgetDraft']) byId(id).disabled = busy;
  byId('backToReports').hidden = !savedReport;
  updateDraftControls();
  byId('toggleMap').disabled = byId('fullscreen').disabled = busy;
  byId('fitRoute').disabled = busy || !endpoints.some(ep=>ep.field.value.trim());
  byId('fitRoute').hidden = isPlannerFullscreen() && !start.point && !end.point;
  const unavailable = isScene() ? !byId('sceneModel').value : config.routes_available === false;
  byId('analyzeRoute').disabled = !ready || !!task || (!pending && (balance < 1 || unavailable || config.work_paused));
  byId('analyzeRoute').setAttribute('aria-busy',String(task === 'scan'));
  byId('reviewInputs').disabled = busy;
  byId('reviewInputs').hidden = !!pending || task === 'scan';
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
  inputs.refresh();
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
  if (['capture','atlas','scan','compare','report'].includes(name)) showMap(!singlePane.matches);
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
  if (isPlannerFullscreen() || pending || inHistory()) return;
  activeTab(mode);
  showMap(!singlePane.matches);
  byId('editor').hidden = byId('historyPanel').hidden = byId('reopenReview').hidden = true;
  byId('review').hidden = false;
  updateDraftControls();
  if (focus) {
    panel.scrollTop = 0;
    byId('reviewHeading').focus({preventScroll:true});
  }
}
function showEditor() {
  byId('review').hidden = byId('historyPanel').hidden = true;
  byId('editor').hidden = false;
  byId('reopenReview').hidden = !review?.current;
  updateDraftControls();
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
  updateDraftControls();
}
function setMode(tab,sync = true) {
  mode = tab;
  byId('editorTitle').textContent = isScene() ? 'Scan a scene' : 'Plan a route';
  byId('startLabel').textContent = isScene() ? 'Observation point' : 'Start';
  byId('sceneForm').hidden = !isScene();
  byId('analyzeRoute').setAttribute('aria-describedby','allowance '+(isScene()?'sceneDisclosure':'routeDisclosure'));
  for (const id of ['routeForm','routeDisclosure','planInfo','endpointTip']) byId(id).hidden = isScene();
  byId('analyzeRoute').querySelector('use').setAttribute('href','/images/tools.svg#'+(isScene()?'scan':'route'));
  activeTab(tab,sync);
}
for (const tab of tabs) byId(tab+'Tab').onclick = () => showTab(tab);
const selectedTab = () => ['#scene','#reports'].includes(location.hash) ? location.hash.slice(1) : 'route';
window.addEventListener('hashchange',() => {if (ready && !locked() && !isPlannerFullscreen()) showTab(selectedTab());});
byId('closeAnalysis').onclick = () => {
  if (savedReport) {
    rememberPrevious(drafts[mode],'Editing a saved copy.');
    drafts[mode] = null;
    savedReport = null;
    byId('closeAnalysis').lastChild.textContent = isScene() ? 'Edit scene' : 'Edit journey';
  }
  status();
  showEditor();
  updateControls();
  start.field.focus({preventScroll:true});
};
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
  updateDraftControls();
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
  if (singlePane.matches) showMap(false);
  status();
  ep.pin.focus({preventScroll:true});
  return true;
}
function pickCenter() {
  if (!pick || locked()) return;
  map.stop();
  placePicked(map.getCenter());
}
function cancelPick() {
  const ep = pick;
  setPick(null);
  if (singlePane.matches) showMap(false);
  ep?.pin.focus({preventScroll:true});
}
byId('setCenter').onclick = pickCenter;
byId('locationMap').addEventListener('keydown',event => {
  if (pick && event.target === byId('locationMap') && event.key === 'Enter') {
    event.preventDefault();
    pickCenter();
  }
});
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
    if (event.key === 'ArrowDown' && ep.results.firstElementChild) {
      event.preventDefault();
      ep.results.firstElementChild.focus();
    }
    if (event.key === 'Enter') {event.preventDefault();ep.button.click();}
    if (event.key === 'Escape') {ep.results.replaceChildren();ep.generation++;ep.button.disabled=false;status();}
  });
  ep.results.addEventListener('keydown',event => {
    const option = event.target;
    if (event.key === 'Escape') {
      ep.results.replaceChildren();
      ep.field.focus();
    } else if (event.key === 'ArrowDown') {
      (option.nextElementSibling ?? ep.results.firstElementChild).focus();
    } else if (event.key === 'ArrowUp') {
      (option.previousElementSibling ?? ep.field).focus();
    } else return;
    event.preventDefault();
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
byId('cancelPick').onclick = cancelPick;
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
    const accuracy = Number.isFinite(coords.accuracy) ? 'Location accuracy ±'+units.accuracy(coords.accuracy)+'. ' : '';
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
byId('routeNotes').oninput = () => {clearReview();updateDraftControls();};
const observations = sceneFields({onEdit:() => {clearReview();status();updateDraftControls();},notify:status});

const gallery = attachmentGallery({
  onEdit() {clearReview();updateControls();status();},
  locate(view) {
    showMap();
    setPick(null);
    basemap.layer(view.style);
    map.setView(view.center,view.zoom,{animate:false});
    status('Showing the capture location with your current pins.');
  }
});
byId('captureEndpoint').onclick = async () => {
  if (locked() || gallery.items.length >= 2) return;
  begin('capture','Capturing the visible map…');
  try {
    const frame = await basemap.capture(start.point,end.point);
    const view = {center:map.getCenter(),zoom:map.getZoom(),style:basemap.style,pins:endpoints.map(ep => ep.point)};
    gallery.add([{image:frame.image,caption:'Captured endpoint map bounds '+JSON.stringify(frame.bounds),view}]);
    status('Map view added.');
  } catch (error) {status(error.message,'error');}
  finally {finish();}
};
byId('contextImages').onchange = async event => {
  if (locked() || !event.target.files.length) return;
  const files = Array.from(event.target.files);
  const available = 2-gallery.items.length;
  begin('images','Preparing images…');
  try {
    const batch = await Promise.all(files.slice(0,available).map(readContextImage));
    gallery.add(batch.map(image => ({image,caption:'User-supplied endpoint image'})));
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
  byId('closeAnalysis').lastChild.textContent = savedReport ? 'Edit copy' : kind === 'scene' ? 'Edit scene' : 'Edit journey';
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
  const images = gallery.items;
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
  const [credit] = await Promise.allSettled([account(),reports.load()]);
  if (credit.status === 'rejected') byId('creditBalance').textContent = 'Account';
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

// Drafts live only in this page. Browsing saved reports must never overwrite
// either editor, including its attachments, geocoding caveats and comparison.
const readFields = () => Object.fromEntries(formFields.map(id => [id,byId(id).value]));
const draftPoints = () => endpoints.map(ep => ({point:ep.point,label:ep.field.value,context:ep.context}));
const selectedName = id => byId(id).selectedOptions[0]?.textContent ?? '';
const inputs = inputReview(() => ({
  mode,points:draftPoints(),observations:observations.read(),images:gallery.items,
  fields:{...readFields(),modelName:selectedName('sceneModel'),objectiveName:selectedName('routeObjective'),vehicleName:selectedName('routeVehicle')}
}));
byId('reviewInputs').onclick = () => {
  if (locked()) return;
  cancelLookups();
  setPick(null);
  status();
  inputs.open();
};
function rememberWorkspace() {
  drafts[mode] = {
    mode,fields:readFields(),observations:observations.read(),undo:observations.undo,
    points:draftPoints(),
    images:gallery.items,removed:gallery.removed,result:review.current,kind:review.kind,selected:review.selectedIndex,
    comparison:comparison.snapshot(),reviewing:!byId('review').hidden,
    open:[...byId('editor').querySelectorAll('details[open][id]')].map(item => item.id),
    center:map.getCenter(),zoom:map.getZoom(),scroll:panel.scrollTop,
    hideMap:main.classList.contains('editor-expanded')
  };
}
function updateDraftControls() {
  if (!ready) return;
  const images = gallery.items;
  const previous = undo[mode];
  byId('draftRecovery').hidden = !previous || !!savedReport || inHistory();
  byId('draftNotice').textContent = previous?.message ?? '';
  byId('newDraft').hidden = !hasDraft({
    points:endpoints.map(ep => ({label:ep.field.value})),fields:readFields(),images,removed:gallery.removed,
    observations:observations.read(),undo:observations.undo,result:review.current
  });
  byId('newDraft').title = isScene() ? 'New scene' : 'New route';
  const outdated = captureOutdated(images,endpoints.map(ep => ep.point));
  byId('imageWarning').hidden = !outdated;
  byId('imageCount').dataset.stale = String(outdated);
  if (outdated) byId('imageCount').textContent = 'Check pins';
  else byId('imageCount').textContent = images.length+' / 2';
  if (isScene()) return;
  const text = routeNotesText({start:start.context,destination:end.context},byId('routeNotes').value,images.map(i => i.caption));
  const budget = byId('notesBudget'), left = 1200 - text.length;
  budget.dataset.over = String(left < 0);
  byId('optionsSummary').dataset.over = String(left < 0);
  if (left < 0) byId('optionsSummary').textContent = 'Shorten notes';
  else optionsSummary();
  budget.textContent = left < 0 ? 'Shorten notes by '+(-left)+' characters to include pin and image details.' :
    left+' characters left'+(images.length || start.context || end.context ? ' after pin and image details.' : '.');
  byId('routeNotes').setAttribute('aria-invalid',String(left < 0));
}
function renderWorkspace(draft,sync = true) {
  cancelLookups();
  setPick(null);
  status();
  clearReview();
  for (const ep of endpoints) {removePoint(ep);ep.field.value='';}
  setMode(draft.mode,sync);
  for (const id of formFields) byId(id).value = draft.fields[id];
  observations.write(draft.observations,draft.undo);
  for (const box of byId('editor').querySelectorAll('details[id]')) box.open = draft.open.includes(box.id);
  gallery.replace(draft.images,draft.removed);
  showEditor();
  vehiclePreview();
  draft.points.forEach(({point,label,context},index) => {
    const ep = endpoints[index];
    if (point) setPoint(ep,point,label,context);
    else ep.field.value = label;
  });
  if (draft.comparison) comparison.restore(draft.comparison);
  else if (draft.result) display(draft.result,draft.kind);
  if (draft.selected != null) review.inspectSection(draft.selected);
  if (!draft.reviewing) {
    showEditor();
    status();
  } else if (!draft.result) showReview(false);
  if (draft.center) map.setView(draft.center,draft.zoom,{animate:false});
  else if ((mode === 'scene' || !draft.result?.segments?.length) && (start.point || end.point)) fit();
  showMap(!singlePane.matches && !draft.hideMap);
  updateControls();
  panel.scrollTop = draft.scroll ?? 0;
}
function showTab(tab,sync = true) {
  if (locked()) return;
  if (singlePane.matches) showMap(false);
  byId('draftDialog').close();
  inputs.close();
  observations.close();
  cancelLookups();
  status();
  setPick(null);
  const fromHistory = inHistory() || !!savedReport;
  if (tab === 'reports') {
    if (!fromHistory) {
      rememberWorkspace();
      resumeMode = mode;
    }
    const resume = byId('resumeWorkspace');
    resume.hidden = !hasDraft(drafts[resumeMode]) && !undo[resumeMode];
    resume.querySelector('span').textContent = 'Return to '+(resumeMode === 'route' ? 'route' : 'scene')+
      (drafts[resumeMode]?.reviewing ? ' review' : ' draft');
    byId('historyPanel').hidden = false;
    byId('editor').hidden = byId('review').hidden = byId('reopenReview').hidden = true;
    panel.scrollTop = 0;
    activeTab(tab,sync);
    updateControls();
    if (savedReport) reports.focusReport(savedReport.report_id);
    return;
  }
  if (fromHistory || tab !== mode) {
    if (!fromHistory) rememberWorkspace();
    const other = drafts[tab === 'route' ? 'scene' : 'route'];
    // Seed the other editor with the same points on first visit only.
    const draft = drafts[tab] ?? blankDraft(tab,defaults,other?.points);
    savedReport = null;
    drafts[tab] = null;
    renderWorkspace(draft,sync);
  } else {
    setMode(tab,sync);
    showEditor();
    updateControls();
  }
}
function rememberPrevious(draft,message) {
  if (hasDraft(draft)) undo[draft.mode] = {draft,message};
}
const draftDialog = byId('draftDialog');
function openLinkedDraft(draft) {
  if (locked()) return;
  draftDialog.close();
  if (!savedReport) rememberWorkspace();
  const scene = draft.mode === 'scene';
  rememberPrevious(drafts[draft.mode],scene ? 'New scene at section '+(review.selectedIndex+1)+'.' : 'New route from scene.');
  savedReport = null;
  drafts[draft.mode] = null;
  renderWorkspace(draft);
  const message = scene ? 'Check the observation point and add current conditions.' :
    end.point ? 'Check the places, travel mode and vehicle.' : 'Confirm the destination on the map and check the travel mode.';
  status(message+' No scan used.');
  start.field.focus({preventScroll:true});
}
byId('draftLink').onclick = () => {
  if (locked() || isPlannerFullscreen() || !review.current) return;
  const vehicle = isScene() ? vehicles.find(v => v.id === defaults.routeVehicle) : selectedVehicle();
  const draft = linkedDraft({mode,fields:readFields(),points:draftPoints(),index:review.selectedIndex,
    result:review.current,vehicle},defaults);
  if (!draft) return;
  const name = draft.mode;
  if (!hasDraft(drafts[name])) return openLinkedDraft(draft);
  byId('draftTitle').textContent = 'You have a '+name+' draft';
  byId('draftPrompt').textContent = 'Use these places for a new '+name+'? No scan will be used.';
  byId('draftStart').textContent = draft.points[0].label;
  byId('draftEnd').textContent = draft.points[1].label || 'Destination to confirm';
  byId('draftUndo').textContent = 'Undo restores your current '+name+' draft in this tab.'+
    (undo[name] ? ' Starting a new draft replaces the previous undo.' : '');
  byId('usePlaces').querySelector('span').textContent = 'Start new '+name;
  byId('openExisting').querySelector('span').textContent = 'Open existing '+name+' draft';
  byId('usePlaces').onclick = () => openLinkedDraft(draft);
  byId('openExisting').onclick = () => {
    showTab(name);
    (byId('review').hidden ? start.field : byId('reviewHeading')).focus({preventScroll:true});
  };
  draftDialog.showModal();
  draftDialog.querySelector('.check-scroll').scrollTop = 0;
};
draftDialog.onclose = () => {
  if (draftDialog.open) return;
  byId('usePlaces').onclick = byId('openExisting').onclick = null;
  byId('draftStart').textContent = byId('draftEnd').textContent = '';
};
byId('newDraft').onclick = () => {
  if (locked()) return;
  rememberWorkspace();
  rememberPrevious(drafts[mode],isScene() ? 'New scene started.' : 'New route started.');
  drafts[mode] = null;
  const fresh = blankDraft(mode,defaults);
  fresh.hideMap = main.classList.contains('editor-expanded');
  renderWorkspace(fresh);
  start.field.focus({preventScroll:true});
};
byId('restoreDraft').onclick = () => {
  if (locked() || !undo[mode]) return;
  const previous = undo[mode].draft;
  delete undo[mode];
  renderWorkspace(previous);
  (previous.reviewing ? byId('reviewHeading') : start.field).focus({preventScroll:true});
};
byId('forgetDraft').onclick = () => {
  delete undo[mode];
  updateDraftControls();
  (byId('review').hidden ? start.field : byId('reviewHeading')).focus({preventScroll:true});
};
byId('resumeWorkspace').onclick = () => showTab(resumeMode);
byId('backToReports').onclick = () => showTab('reports');

async function openHistory(row) {
  if (locked()) return;
  begin('report','Opening report…');
  try {
    const result = await read('/api/reports/'+row.report_id);
    const options = id => [...byId(id).options].map(option => option.value);
    const draft = reportDraft(row,result,defaults,{
      vehicles:options('routeVehicle'),objectives:options('routeObjective'),
      models:options('sceneModel'),types:options('sceneVehicle')
    });
    savedReport = row;
    renderWorkspace(draft);
    if (draft.mode === 'route' && result.vehicle && !draft.fields.routeVehicle) {
      status('The saved vehicle isn’t available in your garage. Choose a vehicle before planning again.');
    }
  } catch (error) {
    if (!inHistory()) {
      finish();
      showTab('reports');
    }
    status(error.message,'error');
  } finally {finish();}
}
byId('refreshReports').onclick = async () => {
  begin('refresh','Refreshing reports…');
  try {await reports.load();status();}
  catch (error) {status(error.message,'error');}
  finally {finish();}
};

let fullscreenOpener = null, replanPoint = null;
function requestReplan(point) {
  // GPS has stopped. Leave the map before installing a fresh editor so the
  // next route is never submitted by the guidance controls.
  replanPoint = point;
  byId('fullscreen').click();
}
function startReplan(point) {
  if (!savedReport) rememberWorkspace();
  rememberPrevious(drafts.route,'Using your GPS start.');
  const destination = {point:end.point,label:end.field.value,context:end.context};
  const draft = blankDraft('route',defaults,[
    {point,label:point.latitude.toFixed(6)+', '+point.longitude.toFixed(6)},destination
  ]);
  // Keep the travel choices, but old entrance notes and images could refer
  // to the former starting point.
  for (const id of ['routeVehicle','travelMode','routeObjective']) draft.fields[id] = byId(id).value;
  savedReport = null;
  drafts.route = null;
  renderWorkspace(draft);
  status('Check your new start and destination. No scan has been used.');
  start.field.focus({preventScroll:true});
}
function fullscreenChanged() {
  if (!map) return;
  const full = isPlannerFullscreen();
  basemap.layers(false);
  if (full) {showMap();cancelLookups();setPick(null);status();}
  else if (singlePane.matches) showMap(false);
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
    } else if (replanPoint) {
      const point = replanPoint;
      replanPoint = fullscreenOpener = null;
      startReplan(point);
    } else {
      fullscreenOpener?.focus({preventScroll:true});
      fullscreenOpener = null;
    }
  });
}
async function fullscreen(event) {
  if (!map) return;
  if (document.fullscreenElement) {
    try {await document.exitFullscreen();}
    catch {
      replanPoint = null;
      if (isPlannerFullscreen() && gps.available) gps.showPreview();
    }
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
  if (pick) cancelPick();
  else if (main.classList.contains('app-fullscreen')) byId('exitMap').click();
});

async function loadPlanner() {
  byId('retryPlanner').hidden = true;
  status('Loading planner…','busy');
  updateControls();
  try {
    const user = await account();
    if (!user) return;
    basemap = plannerMap(units);
    map = basemap.map;
    const alternatePane = map.createPane('routeAlternatives');
    alternatePane.style.zIndex = '375';
    alternatePane.style.pointerEvents = 'none';
    alternatives = L.featureGroup().addTo(map);
    review = plannerReview({map,layer:basemap.layer,placePicked,showReview,showMap,units});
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
    },units);
    gps = gpsGuidance(map,review,{
      units,
      onReplan:requestReplan,
      canReplan:() => !locked() && !inHistory() && mode === 'route' && !!end.point
    });
    if (location.hash === '#locationMap') {
      byId('radarToggle').checked = true;
      basemap.layers(true);
    }
    attachRadar(map);
    reports.load().catch(() => {}); // The history panel supplies its own retry control.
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
    defaults = readFields();
    if (selectedTab() === 'scene') setMode('scene',false);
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
