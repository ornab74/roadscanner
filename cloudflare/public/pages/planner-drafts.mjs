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
