import {hasObservation,observationFields} from './planner-data.mjs';

export function blankDraft(mode,defaults,points) {
  return {
    mode,points:points ?? [{label:''},{label:''}],
    fields:{...defaults},observations:{},images:[],open:[]
  };
}

export function hasDraft(draft) {
  return !!draft && !!(draft.points.some(item => item.label.trim() || item.point) ||
    draft.fields.routeNotes?.trim() || draft.images.length || draft.removed?.length || draft.result ||
    draft.comparison || draft.undo || Object.values(draft.observations).some(hasObservation));
}

function pointValue(point) {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) ||
      Math.abs(point.latitude)>85 || Math.abs(point.longitude)>180) return {label:''};
  const {latitude,longitude} = point;
  return {point:{latitude,longitude},label:latitude.toFixed(6)+', '+longitude.toFixed(6)};
}

export function sectionStart(result,index) {
  const section = result?.segments?.[index];
  if (result?.status !== 'proposal' || result.geometry_alignment?.status !== 'matched' ||
      section?.geometry_provenance !== 'IMPORTED') return null;
  const [longitude,latitude] = section.geometry?.coordinates?.[0] ?? [];
  const start = pointValue({latitude,longitude});
  return start.point ? start : null;
}

// Only carry the places. Observations, images, prior results and route notes
// have a different meaning in the other editor and require a new decision.
export function linkedDraft({mode,points,fields,result,index,vehicle},defaults) {
  const scene = mode === 'scene';
  const start = scene ? points[0] : sectionStart(result,index);
  if (!start?.point) return null;
  const draft = blankDraft(scene ? 'route' : 'scene',defaults,structuredClone([start,points[1]]));
  draft.fields.routeVehicle = '';
  if (scene) {
    const walking = fields.sceneVehicle === 'Pedestrian';
    draft.fields.travelMode = walking ? 'walking' : 'driving';
    if (!walking && vehicle?.kind === fields.sceneVehicle.toLowerCase()) draft.fields.routeVehicle = vehicle.id;
  } else {
    draft.fields.sceneVehicle = fields.travelMode === 'walking' ? 'Pedestrian' :
      ({car:'Car',motorcycle:'Motorcycle',truck:'Truck'})[vehicle?.kind] ?? 'Car';
  }
  return draft;
}

// Construct a fresh editor for a saved report. No unsaved notes, images, or
// active garage vehicle are ever inherited from an unrelated draft.
export function reportDraft(row,result,defaults,available) {
  const mode = row.operation_kind === 'route' || result.provenance?.source === 'llm_visual_proposal' ? 'route' : 'scene';
  const draft = blankDraft(mode,defaults);
  draft.result = result;
  draft.kind = mode;
  draft.reviewing = true;
  draft.fields.routeVehicle = '';
  draft.fields.sceneVehicle = 'Car';
  if (mode === 'route') {
    draft.points = [pointValue(result.start),pointValue(result.destination)];
    const walking = result.mode === 'walking';
    draft.fields.travelMode = walking ? 'walking' : 'driving';
    if (available.objectives.includes(result.objective) && !(walking && result.objective === 'fuel')) {
      draft.fields.routeObjective = result.objective;
    }
    if (available.vehicles.includes(result.vehicle?.id)) draft.fields.routeVehicle = result.vehicle.id;
  } else if (result.observations) {
    const obs = result.observations;
    draft.points = [pointValue(obs),{label:obs.destination ?? ''}];
    draft.observations = Object.fromEntries(observationFields.map(k => [k,hasObservation(obs[k]) ? obs[k] : '']));
    if (available.models.includes(obs.model)) draft.fields.sceneModel = obs.model;
    draft.fields.sceneVehicle = available.types.find(type => type.toLowerCase() === obs.vehicle_type?.toLowerCase()) ?? 'Other';
  }
  return draft;
}
