import {byId} from './common.mjs';
import {caution} from './planner-data.mjs';
import {distanceText} from './route-progress.mjs';

const labels = {lower:'Lower', moderate:'Moderate', elevated:'Elevated', unknown:'Unscored'};

export function sectionProfile(sections,units='imperial') {
  const counts = {lower:0, moderate:0, elevated:0, unknown:0};
  const items = sections.map((section,index) => {
    const {level,color} = caution(section.risk_score);
    counts[level]++;
    const length = Number.isFinite(section.distance_m) && section.distance_m > 0 ? section.distance_m : null;
    const score = level === 'unknown' ? labels.unknown : labels[level]+' · '+section.risk_score+'/100';
    const instruction = section.instruction || 'Review this section';
    const street = section.street ?? '';
    const detail = [street,length && distanceText(length,units)].filter(Boolean).join(' · ');
    const search = [index+1,street,instruction].join(' ').toLowerCase();
    return {index,level,color,length,score,instruction,detail,search};
  });
  return {items,counts};
}

export function filterSections(items,level,query) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return items.filter(item => (!level || level === item.level) && terms.every(term => item.search.includes(term)));
}

function element(tag,text,className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

// The strip and the picker use the same ordered list. Keep the original indices
// while filtering so a jump always identifies the same map line and maneuver.
export function sectionBrowser() {
  const open = byId('openSections'), dialog = byId('sectionDialog');
  const strip = byId('sectionStrip'), query = byId('sectionQuery');
  const filter = byId('sectionFilter'), list = byId('sectionList');
  let profile = null;

  function setSections(sections,matched,units) {
    dialog.close();
    profile = sectionProfile(sections,units);
    open.hidden = !sections.length;
    strip.replaceChildren();
    list.replaceChildren();
    if (!sections.length) return;
    const {items,counts} = profile;
    const weighted = matched && items.every(item => item.length !== null);
    strip.hidden = !matched;
    strip.title = weighted ? 'Section lengths in travel order' : 'Sections in travel order';
    for (const part of items) {
      const bar = element('i',null,part.level);
      bar.style.flexGrow = weighted ? part.length : 1;
      bar.title = (part.index+1)+'. '+part.instruction+' · '+part.score;
      strip.append(bar);
    }
    byId('sectionCount').textContent = items.length+(items.length === 1 ? ' section' : ' sections');
    const summary = [];
    filter.replaceChildren(new Option('All sections ('+items.length+')',''));
    for (const [level,label] of Object.entries(labels)) {
      const count = counts[level];
      if (!count) continue;
      summary.push(count+' '+label.toLowerCase());
      filter.add(new Option(label+' ('+count+')',level));
    }
    byId('sectionBreakdown').textContent = summary.join('  ·  ');
  }

  function browse(active,onSelect) {
    if (!profile?.items.length || dialog.open) return;
    query.value = filter.value = '';
    function render() {
      const matches = filterSections(profile.items,filter.value,query.value);
      list.replaceChildren();
      byId('sectionHint').textContent = matches.length
        ? matches.length+' of '+profile.items.length+' shown · Select a section to see it on the map.'
        : 'No matching sections. Try another street or caution level.';
      for (const item of matches) {
        const button = element('button');
        button.type = 'button';
        button.style.setProperty('--section-color',item.color);
        if (active === item.index) button.setAttribute('aria-current','step');
        const text = element('span');
        text.append(element('strong',item.instruction));
        if (item.detail) text.append(element('small',item.detail));
        text.append(element('small',item.score,'section-score'));
        button.append(element('span',item.index+1,'section-number'),text);
        button.onclick = () => {dialog.close();onSelect(item.index);};
        const row = element('li');
        row.append(button);
        list.append(row);
      }
      list.scrollTop = 0;
    }
    query.oninput = filter.onchange = render;
    render();
    dialog.showModal();
    const current = list.querySelector('[aria-current]');
    if (current) {
      current.focus({preventScroll:true});
      current.scrollIntoView({block:'nearest'});
    }
  }
  return {setSections,browse};
}
