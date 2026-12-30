import {VEHICLE_FIELDS} from './vehicle-guidance.mjs';
import {coverageText} from './planner-data.mjs';
import {timeText} from './route-progress.mjs';

export const objectiveLabels = {
  fastest:'Fastest estimate',simplest:'Simplest maneuvers',caution:'Lowest modeled caution',
  fuel:'Fuel economy',balanced:'Balanced'
};
const shortLabels = {fastest:'Time',simplest:'Turns',caution:'Caution',fuel:'Fuel'};
const measures = {
  fastest:m => m.estimated_seconds,
  simplest:m => m.maneuvers,
  caution:m => m.caution_coverage >= .95 ? m.modeled_caution : null,
  fuel:m => m.fuel_proxy
};

export function comparisonEntries(results) {
  const unique = new Map();
  for (const result of results) {
    if (result.status !== 'proposal' || result.geometry_alignment?.status !== 'matched' || !result.route_metrics) continue;
    // Ignore repeated points at section boundaries when grouping the same path.
    const key = result.segments.flatMap(s => s.geometry.coordinates)
      .map(point => point.map(n => n.toFixed(5)).join(','))
      .filter((point,i,all) => !i || point !== all[i-1]).join(';');
    if (unique.has(key)) unique.get(key).objectives.push(result.objective ?? 'balanced');
    else unique.set(key,{result,objectives:[result.objective ?? 'balanced'],wins:[]});
  }
  const entries = [...unique.values()];
  if (entries.length < 2) return entries;
  for (const [objective,measure] of Object.entries(measures)) {
    const values = entries.map(entry => measure(entry.result.route_metrics));
    const min = Math.min(...values.filter(Number.isFinite));
    entries.forEach((entry,i) => {
      if (Number.isFinite(min) && values[i] === min) entry.wins.push(objective);
    });
  }
  return entries;
}

function node(tag,text,className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function routeComparison(host,onSelect,units) {
  let results = [], selected = null, message = '';
  const heading = node('div',undefined,'comparison-heading');
  const title = node('strong');
  const note = node('p');
  note.setAttribute('role','status');
  const selectors = node('div',undefined,'comparison-selectors');
  const grid = node('div',undefined,'comparison-grid');
  const assumptions = node('details',undefined,'comparison-assumptions');
  assumptions.append(node('summary','About these estimates'),node('p',
    'These estimates compare only the generated routes. Speeds use road classes. Traffic, posted speeds, grades and restrictions are unverified. Caution rankings require at least 95% of a route to be scored. Fuel ranking uses distance and road type. Add baseline MPG in Garage to estimate fuel use.'));
  heading.append(title,note,selectors);
  host.replaceChildren(heading,grid,assumptions);

  function select(entry,entries) {
    selected = entry.result.report_id;
    for (const [i,card] of [...grid.children].entries()) {
      card.setAttribute('aria-pressed',String(entries[i] === entry));
    }
    onSelect(entry.result,entries.map(e => e.result));
  }
  function metricsText(m) {
    const metrics = ['~'+timeText(m.estimated_seconds),units.distance(m.distance_m),m.maneuvers+(m.maneuvers === 1 ? ' maneuver' : ' maneuvers')];
    if (Number.isFinite(m.fuel_gallons)) {
      const fuel = units.name === 'metric' ? (m.fuel_gallons*3.785411784).toFixed(2)+' L' : m.fuel_gallons.toFixed(2)+' US gal';
      metrics.push('~'+fuel);
    }
    return metrics.join(' · ');
  }
  function draw() {
    host.hidden = !message && !results.length;
    note.textContent = message;
    grid.replaceChildren();
    selectors.replaceChildren();
    const entries = comparisonEntries(results);
    const n = entries.length;
    title.textContent = n ? n+' distinct '+(n === 1 ? 'route' : 'routes') : 'Route comparison';
    assumptions.hidden = !n;
    // A choice is only useful if it distinguishes at least two comparable routes.
    const labels = {fastest:'Quickest',simplest:'Fewest turns',caution:'Lowest caution',fuel:'Lowest fuel estimate'};
    const highlights = new Map(entries.map(entry => [entry,[]]));
    for (const [objective,measure] of Object.entries(measures)) {
      const comparable = entries.filter(entry => Number.isFinite(measure(entry.result.route_metrics)));
      const winners = comparable.filter(entry => entry.wins.includes(objective));
      if (winners.length !== 1 || comparable.length < 2) continue;
      const winner = winners[0];
      highlights.get(winner).push(labels[objective]);
      if (n > 2) {
        const shortcut = node('button',labels[objective]);
        shortcut.type = 'button';
        shortcut.onclick = () => select(winner,entries);
        selectors.append(shortcut);
      }
    }
    selectors.hidden = !selectors.childElementCount;
    for (const [i,entry] of entries.entries()) {
      const m = entry.result.route_metrics;
      const button = node('button',undefined,'comparison-card');
      button.type = 'button';
      const name = entry.objectives.map(o => shortLabels[o] ?? o).join(' + ');
      const caption = n === 1 && entry.objectives.length > 1 ? 'Same path for '+entry.objectives.length+' preferences' :
        'Route '+(i+1)+' · '+name;
      const score = Number.isFinite(m.modeled_caution) ? m.modeled_caution+'/100' : 'unknown';
      button.append(node('strong',caption),node('span',metricsText(m),'comparison-metrics'),node('small','Caution '+score+' · '+coverageText(m)));
      const wins = highlights.get(entry);
      if (wins.length) button.append(node('span',wins.join(' · '),'comparison-wins'));
      button.onclick = () => select(entry,entries);
      grid.append(button);
    }
    if (n) select(entries.find(e => e.result.report_id === selected) ?? entries[0],entries);
  }
  function reset(text) {
    results = [];
    selected = null;
    message = text;
    assumptions.open = false;
    draw();
  }
  return {
    begin() {reset('Preparing up to four proposals.');},
    add(result) {results.push(result);draw();},
    progress(text) {message = text;note.textContent = text;},
    clear() {reset('');},
    refreshUnits() {
      for (const [i,entry] of comparisonEntries(results).entries()) {
        grid.children[i].querySelector('.comparison-metrics').textContent = metricsText(entry.result.route_metrics);
      }
    },
    snapshot() {return host.hidden ? null : {results:[...results],selected,message,open:assumptions.open};},
    restore(state) {
      results = [...state.results];
      selected = state.selected;
      message = state.message;
      assumptions.open = state.open;
      draw();
    },
    get results() {return results;}
  };
}
export function truckReviewSummary(host,review){host.replaceChildren();host.hidden=!review;if(!review)return;const title=document.createElement('h3'),summary=document.createElement('p'),details=document.createElement('details'),heading=document.createElement('summary'),list=document.createElement('ul');title.textContent='Truck / combination turn review';summary.textContent=review.turn_count+' mapped turns · '+review.high_attention_count+' high-attention sections · all clearances unverified';heading.textContent='Vehicle scenario and evidence gaps';for(const text of [...review.limitations,...(review.missing_profile_fields.length?['Add in Garage: '+review.missing_profile_fields.map(k=>Object.fromEntries(VEHICLE_FIELDS.truck.map(f=>[f[0],f[1]]))[k]??k).join(', ')]:[])]){const li=document.createElement('li');li.textContent=text;list.append(li);}const c=review.circular_scenario;if(c){const li=document.createElement('li');li.textContent=c.status==='scenario_only'?'Supplied constant-circle front axle radius '+c.assumed_front_axle_radius_m.toFixed(1)+' m: modeled inner axle radius '+c.inner_axle_radius_m.toFixed(1)+' m, axle tracking difference '+c.axle_offtracking_m.toFixed(1)+' m. This is not the required width or a swept envelope of any mapped turn.':c.reason;list.append(li);}details.append(heading,list);host.append(title,summary,details);}
export function appendTruckReview(card,popup,review){if(!review)return;const details=document.createElement('details'),heading=document.createElement('summary'),list=document.createElement('ul');details.className='truck-section-review';heading.textContent='Truck review · '+review.status.replaceAll('_',' ')+(review.heading_change_degrees!==null?' · '+Math.abs(review.heading_change_degrees)+'° heading change':'');for(const text of review.checks){const li=document.createElement('li');li.textContent=text;list.append(li);}details.append(heading,list);card.append(details);const note=document.createElement('p');note.textContent=heading.textContent+'. Lane width, curb radius and restrictions are unknown. No turn clearance verified.';popup.append(note);}
