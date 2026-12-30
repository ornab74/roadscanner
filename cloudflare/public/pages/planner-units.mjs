import {byId} from './common.mjs';
import {accuracyText,distanceText,speedText} from './route-progress.mjs';

// Store only the explicit display choice. Coordinates and calculated values
// stay in their original units throughout planning and GPS matching.
export function plannerUnits(refresh) {
  const key = 'qrs.routeUnits';
  const fields = [byId('mapUnits'),byId('guidanceUnits')];
  let name = 'imperial';
  try {
    if (localStorage.getItem(key) === 'metric') name = 'metric';
  } catch { /* Storage may be disabled. */ }
  for (const field of fields) {
    field.value = name;
    field.onchange = () => {
      const next = field.value === 'metric' ? 'metric' : 'imperial';
      if (name === next) return;
      name = next;
      for (const other of fields) other.value = name;
      try { localStorage.setItem(key,name); } catch { /* Keep the choice in this page. */ }
      refresh();
    };
  }
  return {
    get name() {return name;},
    distance: metres => distanceText(metres,name),
    accuracy: metres => accuracyText(metres,name),
    speed: metresPerSecond => speedText(metresPerSecond,name)
  };
}
