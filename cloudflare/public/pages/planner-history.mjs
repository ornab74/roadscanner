import {byId} from './common.mjs';

const dayLabel = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'});
const longDay = new Intl.DateTimeFormat(undefined,{dateStyle:'full'});
const timeLabel = new Intl.DateTimeFormat(undefined,{timeStyle:'short'});
const names = {route:'Route',scan:'Scene scan'};
const pad = number => String(number).padStart(2,'0');
const localDay = date => date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate());

// Search the list response only. Report bodies and locations stay private
// until the user opens a specific report. Calendar boundaries are local.
export function historyRows(rows,kind,search,now = new Date()) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate()-1);
  const terms = search.trim().toLocaleLowerCase().split(/\s+/);
  const result = [];
  for (const row of rows) {
    if (kind && row.operation_kind !== kind) continue;
    const date = new Date(row.created_at*1000);
    if (!Number.isFinite(date.getTime())) continue;
    const iso = localDay(date);
    const day = iso === localDay(now) ? 'Today' : iso === localDay(yesterday) ? 'Yesterday' : dayLabel.format(date);
    const type = names[row.operation_kind] ?? 'Report';
    const time = timeLabel.format(date);
    const number = '#'+row.report_id;
    const text = [type,number,iso,day,dayLabel.format(date),longDay.format(date),date.toLocaleDateString(),time].join(' ').toLocaleLowerCase();
    if (!terms.every(term => term.startsWith('#') || (terms.length === 1 && /^\d+$/.test(term))
      ? number.startsWith('#'+term.replace(/^#/,'')) : text.includes(term))) continue;
    result.push({...row,day,type,time,dateTime:date.toISOString()});
  }
  return result;
}

export function reportHistory({read,open}) {
  const list = byId('savedReports'), filter = byId('reportFilter'), search = byId('reportSearch');
  const count = byId('reportCount'), clear = byId('resetReports'), more = byId('moreReports');
  const pageSize = 20;
  let rows = [], generation = 0, limit = pageSize, failed = false;

  function draw(focusIndex) {
    const matched = historyRows(rows,filter.value,search.value);
    const visible = matched.slice(0,limit);
    const filtered = !!(filter.value || search.value.trim());
    clear.hidden = !filtered;
    list.replaceChildren();
    more.hidden = visible.length === matched.length;
    more.textContent = 'Show '+Math.min(pageSize,matched.length-visible.length)+' more';
    count.textContent = failed ? 'Could not refresh. Try again.' :
      (visible.length < matched.length ? visible.length+' of ' : '')+matched.length+(matched.length === 1 ? ' report' : ' reports');
    if (!matched.length && (!failed || rows.length)) {
      list.textContent = rows.length ? 'No matching reports.' : 'Your saved routes and scene scans will appear here.';
    }
    let day;
    for (const [index,row] of visible.entries()) {
      if (row.day !== day) {
        day = row.day;
        const heading = document.createElement('h2');
        heading.textContent = day;
        list.append(heading);
      }
      const button = byId('reportRow').content.firstElementChild.cloneNode(true);
      button.dataset.report = row.report_id;
      button.dataset.kind = row.operation_kind;
      if (row.operation_kind === 'scan') button.querySelector('use').setAttribute('href','/images/tools.svg#scan');
      button.querySelector('strong').textContent = row.type+' #'+row.report_id;
      const time = button.querySelector('time');
      time.dateTime = row.dateTime;
      time.textContent = row.time;
      button.setAttribute('aria-label',row.type+' #'+row.report_id+', '+row.day+' '+row.time);
      button.onclick = () => open(row);
      list.append(button);
      if (index === focusIndex) button.focus({preventScroll:true});
    }
    if (focusIndex != null) list.querySelectorAll('button')[focusIndex]?.scrollIntoView({block:'nearest'});
  }
  const resetPage = () => {limit = pageSize;draw();};
  filter.onchange = search.oninput = resetPage;
  clear.onclick = () => {
    filter.value = search.value = '';
    resetPage();
    search.focus();
  };
  more.onclick = () => {
    const previous = limit;
    limit += pageSize;
    draw(previous);
  };
  return {
    async load() {
      const ticket = ++generation;
      list.setAttribute('aria-busy','true');
      try {
        const data = await read('/api/reports');
        if (ticket === generation) {
          rows = data;
          failed = false;
        }
      } catch (error) {
        if (ticket !== generation) return;
        failed = true;
        throw error;
      } finally {
        if (ticket === generation) {
          list.setAttribute('aria-busy','false');
          draw();
        }
      }
    },
    focusReport(id) {
      const row = [...list.querySelectorAll('button')].find(button => button.dataset.report === String(id));
      (row ?? search).focus({preventScroll:true});
      row?.scrollIntoView({block:'nearest'});
    }
  };
}
