import {byId} from './common.mjs';
import {observationFields,hasObservation} from './planner-data.mjs';

// Text fields stay authoritative. Quick picks add a complete item to the field
// and only remove exact items, so "Fog" never erases "Fog near the west gate".
export function observationChange(text, choice, separator = ', ') {
  const parts = text.split(separator);
  const matches = item => item.trim().toLowerCase() === choice.toLowerCase();
  if (parts.some(matches)) {
    return {selected:true,value:parts.filter(item => !matches(item)).join(separator)};
  }
  return {selected:false,value:hasObservation(text) ? text + separator + choice : choice};
}

export function sceneFields({onEdit,notify}) {
  const host = byId('sceneForm');
  const choices = Array.from(host.querySelectorAll('[data-observation]'));
  const reset = byId('resetObservations');
  const note = byId('observationStatus');
  let previous = null;
  const read = () => Object.fromEntries(observationFields.map(name => [name,byId(name).value]));

  function changeFor(button) {
    const field = byId(button.dataset.observation);
    const item = observationChange(field.value,button.dataset.value,field.id === 'obstacles' ? '\n' : ', ');
    // Traffic intensity is a single alternative. Never replace free text.
    const conflict = field.id === 'traffic' && hasObservation(field.value) && !item.selected;
    return {field,...item,conflict};
  }
  function refresh() {
    const count = Object.values(read()).filter(hasObservation).length;
    note.textContent = count ? count + (count === 1 ? ' field filled' : ' fields filled') : 'Add at least one condition';
    reset.disabled = !previous && !observationFields.some(name => byId(name).value);
    reset.textContent = previous ? 'Undo clear' : 'Clear';
    for (const button of choices) {
      const {selected,conflict} = changeFor(button);
      button.setAttribute('aria-pressed',String(selected));
      button.disabled = conflict;
      button.title = conflict ? 'Edit the Traffic field to change its value' : '';
    }
  }
  function write(fields,undo = null) {
    for (const name of observationFields) byId(name).value = fields[name] ?? '';
    previous = undo;
    refresh();
  }
  host.addEventListener('input',event => {
    if (observationFields.includes(event.target.id)) previous = null;
    refresh();
    onEdit();
  });
  for (const button of choices) {
    button.onclick = () => {
      const {field,value,conflict} = changeFor(button);
      if (conflict) return;
      if (value.length > field.maxLength) {
        field.focus();
        notify('Shorten the '+field.id+' field before adding another condition.','error');
        return;
      }
      field.value = value;
      field.dispatchEvent(new Event('input',{bubbles:true}));
    };
  }
  reset.onclick = () => {
    if (previous) write(previous);
    else {
      previous = read();
      for (const name of observationFields) byId(name).value = '';
      refresh();
    }
    onEdit();
  };
  refresh();
  return {read,write,get undo(){return previous;}};
}
