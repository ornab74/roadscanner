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

const groups = {
  weather:{title:'Weather',choices:['Rain','Fog','Snow','High wind','Hail','Sleet']},
  traffic:{title:'Traffic',single:true,choices:['Light','Moderate','Heavy','Stop and go']},
  road_type:{title:'Road type',single:true,choices:['City street','Highway','Rural road','Unpaved','Parking area','Ramp']},
  obstacles:{title:'Obstacles',choices:['Roadwork','Debris','Potholes','Standing water','Ice','Lane closure','Stopped vehicle','Animals']}
};

export function conditionChange(key,text,choice) {
  const group = groups[key];
  if (!group.choices.includes(choice)) throw Error('Unknown condition.');
  if (!group.single) return observationChange(text,choice,key === 'obstacles' ? '\n' : ', ');
  const known = group.choices.find(option => option.toLowerCase() === text.trim().toLowerCase());
  if (hasObservation(text) && !known) return {selected:false,conflict:true,value:text};
  return {selected:known === choice,value:known === choice ? '' : choice};
}

function conditionPicker({read,apply}) {
  const dialog = byId('conditionsDialog'), host = byId('conditionGroups');
  const note = byId('conditionNote'), save = byId('applyConditions');
  function open() {
    const before = read(), pending = {...before};
    host.replaceChildren();
    function changed() {
      const count = Object.keys(groups).filter(id => before[id] !== pending[id]).length;
      save.disabled = !count;
      note.textContent = count ? count+(count === 1 ? ' field changed' : ' fields changed')+' · No scan used' : 'No changes yet';
    }
    for (const [id,group] of Object.entries(groups)) {
      const row = document.createElement('section');
      row.dataset.group = id;
      const title = document.createElement('h3'), hint = document.createElement('span');
      title.textContent = group.title;
      hint.textContent = group.single ? 'Choose one' : 'Choose any';
      title.append(hint);
      const grid = document.createElement('div'), custom = document.createElement('p');
      grid.setAttribute('role','group');
      grid.setAttribute('aria-label',group.title);
      custom.className = 'subtle';
      row.append(title,grid,custom);
      host.append(row);
      const buttons = group.choices.map(choice => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = button.value = choice;
        grid.append(button);
        return button;
      });
      function render() {
        for (const button of buttons) {
          const {value,selected,conflict} = conditionChange(id,pending[id],button.value);
          button.setAttribute('aria-pressed',String(selected));
          button.disabled = !!conflict;
          button.onclick = () => {
            if (value.length > byId(id).maxLength) {
              note.textContent = 'Shorten the '+group.title.toLowerCase()+' field before adding more.';
              return;
            }
            pending[id] = value;
            render();
            changed();
          };
        }
        custom.hidden = !buttons.every(button => button.disabled);
        if (!custom.hidden) {
          hint.textContent = 'Custom entry';
          custom.textContent = '“'+pending[id]+'” is preserved. Edit it in the scene form.';
        }
      }
      render();
    }
    save.onclick = () => {
      dialog.close();
      apply(pending);
    };
    changed();
    dialog.showModal();
    dialog.querySelector('.check-scroll').scrollTop = 0;
  }
  byId('moreConditions').onclick = open;
  dialog.onclose = () => {
    if (dialog.open) return;
    save.onclick = null;
    host.replaceChildren();
  };
  return () => dialog.close();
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
  const close = conditionPicker({read,apply(fields) {write(fields);onEdit();}});
  refresh();
  return {read,write,close,get undo(){return previous;}};
}
