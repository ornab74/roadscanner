// Coordinates use Leaflet ordering here. Geometry arrays in reports are GeoJSON.
export function parseCoordinates(value) {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*$/.exec(value);
  if (!match) return null;
  const latitude = Number(match[1]), longitude = Number(match[2]);
  if (Math.abs(latitude) > 85 || Math.abs(longitude) > 180) {
    throw Error('Use a latitude between −85 and 85 and a longitude between −180 and 180.');
  }
  return {latitude, longitude};
}

export const observationFields = ['weather','traffic','road_type','obstacles','sensor_notes'];
export const hasObservation = value => !!value?.trim() && value.trim().toLowerCase() !== 'unknown';

export function scenePayload(point, destination, fields) {
  const target = destination.trim();
  if (!target || target.length > 256) throw Error('Enter a destination of up to 256 characters.');
  if (!fields.model) throw Error('No scene model is available right now.');
  const result = {...point, destination: target, model: fields.model, language: 'en', vehicle_type: fields.vehicle};
  for (const name of observationFields) {
    result[name] = fields[name]?.trim() || 'unknown';
  }
  if (!observationFields.some(name => hasObservation(result[name]))) {
    throw Error('Add at least one observation about the road or conditions to scan this scene.');
  }
  return result;
}

export function caution(score) {
  if (!Number.isInteger(score) || score < 0 || score > 100) return {color:'#98a9bf', label:'Unknown', level:'unknown'};
  if (score < 40) return {color:'#43d17a', label:'Lower', level:'lower'};
  if (score < 75) return {color:'#f6c454', label:'Moderate', level:'moderate'};
  return {color:'#ff7676', label:'Elevated', level:'elevated'};
}

export function coverageText(metrics) {
  const coverage = metrics?.caution_coverage;
  if (!Number.isFinite(coverage) || coverage < 0 || coverage > 1) return 'Coverage unknown';
  if (coverage > 0 && coverage < .01) return '<1% scored';
  return Math.min(coverage < 1 ? 99 : 100, Math.floor(coverage * 100 + 1e-10)) + '% scored';
}

export function routeNotesText(context, notes, captions) {
  return [
    ...Object.entries(context).filter(([,value]) => value).map(([key,value]) => key+' endpoint geocoding: '+value),
    notes.trim(), ...captions
  ].filter(Boolean).join('\n');
}

export function notesForRequest(context, notes, captions) {
  const combined = routeNotesText(context,notes,captions);
  if (combined.length > 1200) throw Error('Shorten your notes by '+(combined.length - 1200)+' characters to leave room for pin and image details.');
  return combined;
}
