import {byId} from './common.mjs';
import {parseCoordinates,hasObservation,observationFields,routeNotesText} from './planner-data.mjs';
import {distance} from './route-progress.mjs';
import {captureOutdated} from './planner-images.mjs';

const labels = {weather:'Weather',traffic:'Traffic',road_type:'Road type',obstacles:'Obstacles',sensor_notes:'Notes and sources'};
const symbols = {weather:'rain',traffic:'traffic',road_type:'route',obstacles:'cone',sensor_notes:'check-list'};
const coordinates = p => p.latitude.toFixed(6)+', '+p.longitude.toFixed(6);

// A review reads the editor without changing a pin, geocoding or starting an
// analysis. The regular submit handler still validates the actual request.
export function inspectInputs({mode,points,fields,observations,images}) {
  const scene = mode === 'scene';
  const pins = [];
  const rows = points.map(({label,point,context},index) => {
    const row = {id:index ? 'endPlace' : 'startPlace',title:index ? 'Destination' : scene ? 'Observation point' : 'Start',
      letter:index ? 'B' : 'A',value:label.trim()};
    if (index && scene) {
      if (!row.value) row.error = 'Add a name, address or coordinates.';
      else if (row.value.length > 256) row.error = 'Shorten the destination to 256 characters.';
      return row;
    }
    let pin = point;
    try { pin ??= parseCoordinates(label); }
    catch (error) {row.error = error.message;}
    if (!pin) {
      row.error ??= row.value ? 'Select a search result or place a pin.' : 'Enter coordinates, search or place a pin.';
    } else {
      const pair = coordinates(pin);
      row.detail = [point && row.value !== pair ? pair : '',context].filter(Boolean).join(' · ');
    }
    pins.push(pin);
    return row;
  });
  if (scene) {
    rows.push({id:'sceneVehicle',title:'Vehicle',value:fields.sceneVehicle,icon:fields.sceneVehicle === 'Pedestrian' ? 'walk' : 'drive'});
    rows.push({id:'sceneModel',title:'Scan model',value:fields.modelName,icon:'scan'});
    const filled = observationFields.filter(key => hasObservation(observations[key]));
    if (!filled.length) rows.push({id:'weather',title:'Observations',value:'',icon:'check-list',error:'Add at least one observed condition.'});
    for (const key of filled) {
      rows.push({id:key,title:labels[key],value:observations[key].trim(),icon:symbols[key]});
    }
  } else {
    if (pins[0] && pins[1] && distance(...pins.map(p => [p.longitude,p.latitude])) < 1) {
      rows[1].error = 'Choose a different destination. These points overlap.';
    }
    const walk = fields.travelMode === 'walking';
    rows.push({id:'travelMode',title:'Travel mode',value:walk ? 'Walking' : 'Driving',icon:walk ? 'walk' : 'drive'});
    rows.push({id:'routeObjective',title:'Preference',value:fields.objectiveName,icon:'options'});
    if (!walk) rows.push({id:'routeVehicle',title:'Vehicle',value:fields.vehicleName,icon:'drive'});
    const notes = routeNotesText({start:points[0].context,destination:points[1].context},fields.routeNotes,images.map(i => i.caption));
    if (fields.routeNotes.trim() || notes.length > 1200) {
      const row = {id:'routeNotes',title:'Access details and notes',value:fields.routeNotes.trim(),icon:'check-list'};
      if (notes.length > 1200) row.error = 'Shorten notes by '+(notes.length-1200)+' characters to fit pin and image details.';
      rows.push(row);
    }
    if (images.length) {
      const row = {id:'imagePreviews',title:'Attached images',value:images.map(i => i.view ? 'Map capture' : 'Upload').join(' · '),icon:'photo'};
      if (captureOutdated(images,pins)) row.warning = 'A pin moved after capture. Check the map images.';
      rows.push(row);
    }
  }
  return rows;
}

function icon(el,name) {
  el.querySelector('use').setAttribute('href','/images/tools.svg#'+name);
}

export function inputReview(readDraft) {
  const dialog = byId('inputDialog'), list = byId('inputSummary'), state = byId('inputState');
  const action = byId('inputAction'), submit = byId('analyzeRoute');
  function edit(id) {
    dialog.close();
    const field = byId(id);
    const box = field.closest('details');
    if (box) box.open = true;
    const target = id === 'imagePreviews' ? field.querySelector('button') : field;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  }
  function render() {
    const draft = readDraft(), scene = draft.mode === 'scene';
    const rows = inspectInputs(draft), missing = rows.filter(row => row.error);
    const warning = rows.some(row => row.warning);
    byId('inputTitle').textContent = scene ? 'Review scene' : 'Review route';
    const attention = missing.length > 0 || warning || submit.disabled;
    state.classList.toggle('attention',attention);
    icon(state,attention ? 'alert' : 'check');
    state.querySelector('span').textContent = missing.length ? missing.length+(missing.length === 1 ? ' item needs attention' : ' items need attention') :
      submit.disabled ? 'Scanning is unavailable' : warning ? 'Check the map images before planning' : 'Required fields filled';
    list.replaceChildren();
    for (const row of rows) {
      const button = byId('inputRow').content.firstElementChild.cloneNode(true);
      button.title = 'Edit '+row.title.toLowerCase();
      button.dataset.field = row.id;
      button.classList.toggle('attention',!!(row.error || row.warning));
      const symbol = button.querySelector('.check-icon');
      if (row.letter) {
        symbol.className = row.letter === 'A' ? 'letter' : 'letter end';
        symbol.textContent = row.letter;
      } else icon(symbol,row.icon);
      button.querySelector('small').textContent = row.title;
      button.querySelector('strong').textContent = row.value;
      button.querySelector('.check-content span').textContent = row.error || row.warning || row.detail || '';
      if (row.id === 'imagePreviews') {
        for (const item of draft.images) {
          const img = document.createElement('img');
          img.alt = '';
          img.src = item.image;
          button.querySelector('.check-content').append(img);
        }
      }
      button.onclick = () => edit(row.id);
      list.append(button);
    }
    byId('inputPrivacy').textContent = scene ? 'A scan shares your location, destination and observations with the selected model.' :
      'Planning shares the route, notes, map views and attached images with OpenAI.';
    byId('inputAllowance').textContent = byId('allowance').textContent;
    const fix = missing[0];
    action.disabled = !fix && submit.disabled;
    action.querySelector('span').textContent = fix ? 'Edit '+fix.title.toLowerCase() : byId('actionLabel').textContent;
    action.querySelector('.cost').hidden = !!fix;
    icon(action,fix ? 'pencil' : scene ? 'scan' : 'route');
    action.onclick = () => {
      if (fix) return edit(fix.id);
      if (submit.disabled) return;
      dialog.close();
      submit.click();
    };
  }
  dialog.addEventListener('close',() => {
    if (!dialog.open) {
      list.replaceChildren();
      action.onclick = null;
    }
  });
  return {
    open() {
      render();
      dialog.showModal();
      dialog.querySelector('.check-scroll').scrollTop = 0;
    },
    refresh() {if (dialog.open) render();},
    close() {dialog.close();}
  };
}
