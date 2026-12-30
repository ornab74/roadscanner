import {fitView} from './planner-map.mjs';
import {sectionStart} from './planner-drafts.mjs';
import {byId} from './common.mjs';
import {caution, coverageText} from './planner-data.mjs';
import {timeText} from './route-progress.mjs';
import {appendTruckReview, objectiveLabels, truckReviewSummary} from './route-comparison.mjs';
import {quantumRibbon} from './quantum-ribbon.mjs';
import {sectionBrowser} from './planner-sections.mjs';

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function metric(value,label) {
  const item = node('div');
  item.append(node('strong',value),node('small',label));
  byId('routeStats').append(item);
  return item;
}
function scoreText(score) {
  const {label,level} = caution(score);
  return level === 'unknown' ? 'Unscored' : label+' · '+score+'/100';
}
function breakdown(section) {
  if (!section.risk_components) return '';
  return Object.entries({geometry:'Geometry',maneuver:'Maneuver',weather:'Weather',vehicle:'Vehicle',uncertainty:'Uncertainty'})
    .map(([key,label]) => label+' '+(section.risk_components[key] ?? '—')+'/100').join(' · ');
}
function weather(samples,units) {
  const wrap = byId('routeWeather');
  wrap.replaceChildren();
  if (!samples?.length) wrap.textContent = 'No weather estimates available.';
  for (const sample of samples ?? []) {
    const w = sample.estimate;
    const temperature = w && (units.name === 'metric' ? w.temperature_c+'°C' : Math.round(w.temperature_c*1.8+32)+'°F');
    const label = w ? sample.latitude.toFixed(2)+', '+sample.longitude.toFixed(2)+' · '+temperature+' · '+
      w.precipitation_mm+' mm/'+w.precipitation_period_hours+' h · wind '+units.speed(w.wind_speed_ms)+' · valid '+new Date(w.valid_at).toLocaleString()
      : 'Weather unavailable at one corridor sample.';
    wrap.append(node('span',label));
  }
}
function scene(report) {
  const obs = report.observations;
  const assessment = report.provider_assessment;
  const info = byId('sceneReview');
  info.hidden = false;
  byId('reviewHeading').textContent = 'Scene assessment';
  const model = report.provenance?.model ?? report.model_used;
  const modelLabel = {llama_local:'Local Llama',openai:'OpenAI'}[model] ?? model;
  byId('routeModel').textContent = [modelLabel,'Report #'+report.report_id].filter(Boolean).join(' · ');

  // Scene results are categories. Never derive a numeric probability from them.
  const level = report.harm_level ?? 'Unknown';
  const badge = metric(level,'Modeled risk');
  badge.className = 'scene-risk';
  const bands = ['Low','Medium','High'];
  const index = bands.indexOf(level);
  if (index >= 0) {
    const scale = node('span',undefined,'scene-scale');
    scale.setAttribute('aria-hidden','true');
    for (const name of bands) {
      const tick = node('i');
      if (name === level) tick.className = 'active';
      scale.append(tick);
    }
    badge.style.setProperty('--risk',['#71e4ba','#ffce79','#ff9696'][index]);
    badge.append(scale);
  }
  byId('routeSummary').textContent = assessment?.summary ?? report.result;
  if (Array.isArray(assessment?.reasons) && assessment.reasons.length) {
    const reasons = node('ul',undefined,'scene-reasons');
    for (const reason of assessment.reasons) reasons.append(node('li',reason));
    info.append(node('h2','Contributing factors'),reasons);
  }
  info.append(node('p','Based on supplied observations. Follow physical signs, signals and current road conditions.','safety'));
  if (!obs) return;
  const list = node('dl');
  for (const [title,value] of [
    ['Location',obs.latitude+', '+obs.longitude],['Destination',obs.destination],['Vehicle',obs.vehicle_type],
    ['Weather',obs.weather],['Traffic',obs.traffic],['Road',obs.road_type],['Obstacles',obs.obstacles],['Notes',obs.sensor_notes]
  ]) list.append(node('dt',title),node('dd',!value || value === 'unknown' ? 'Unknown' : value));
  info.append(node('h2','Your observations'),list);
}

export function plannerReview({map,layer,placePicked,showReview,showMap,units}) {
  const ribbons = L.featureGroup().addTo(map);
  const renderer = L.svg({padding:.5});
  const quantum = quantumRibbon();
  const browser = sectionBrowser();
  const link = byId('draftLink');
  function offerDraft(icon,title,detail) {
    link.querySelector('use').setAttribute('href','/images/tools.svg#'+icon);
    link.querySelector('strong').textContent = title;
    link.querySelector('small').textContent = detail+' · No scan used';
    link.hidden = false;
  }
  const entries = [];
  let current = null, currentKind = null, selectedIndex = null;
  function clear() {
    link.hidden = true;
    byId('sceneReview').after(link);
    current = null;
    currentKind = null;
    selectedIndex = null;
    browser.setSections([],false);
    entries.length = 0;
    map.closePopup();
    ribbons.clearLayers();
    quantum.clear();
    for (const id of ['analysisPanel','atlasPanel','sceneReview','routeDetails','ribbonSettings','directions','truckRouteReview','showGuidance']) byId(id).hidden = true;
    for (const id of ['routeStats','sectionSteps','autoImagery','routeWeather','endpointGuidance','routeLimitations','sceneReview','routeSummary','routeModel']) byId(id).replaceChildren();
    byId('analysisPanel').querySelectorAll('details').forEach(item => {item.open=false;});
  }
  function imagery(result, open) {
    const frames = result.imagery_manifest ?? [];
    byId('atlasPanel').hidden = !open && !frames.length && !result.imagery_warnings?.length;
    byId('atlasPanel').open = open;
    for (const f of frames) {
      const card = node('button',undefined,'auto-frame'), img = node('img');
      img.alt = '';
      img.loading = 'lazy';
      img.onerror = () => { img.remove(); card.append(node('span','Preview unavailable · show on map')); };
      img.src = f.preview_url;
      card.append(img,node('span',f.role));
      card.onclick = () => {
        showMap();
        map.fitBounds([[f.bounds.south,f.bounds.west],[f.bounds.north,f.bounds.east]],{padding:[15,15],maxZoom:19,animate:false});
        layer(f.kind === 'satellite' ? 'satellite' : 'street');
      };
      byId('autoImagery').append(card);
    }
    byId('autoImageryStatus').textContent = frames.length+' map views. '+(result.imagery_warnings ?? []).join('. ');
  }
  function select(entry, {zoom=false, popup=false, position, reveal=false}={}) {
    if (!entry) return;
    selectedIndex = entries.indexOf(entry);
    if (sectionStart(current,selectedIndex)) {
      entry.card.after(link);
      offerDraft('scan','Start a scene at section '+(selectedIndex+1),'Section start and destination B');
    } else link.hidden = true;
    for (const item of entries) {
      const active = item === entry;
      item.card.classList.toggle('selected',active);
      item.button.setAttribute('aria-pressed',String(active));
      item.ribbon.setStyle({weight:active ? item.weight + 4 : item.weight,opacity:active ? 1 : .95});
    }
    entry.ribbon.bringToFront();
    if (zoom) {showMap();fitView(map,entry.ribbon.getBounds());}
    if (popup) {
      const follow = byId('gpsFollow');
      if (follow.checked) {
        follow.checked = false;
        follow.dispatchEvent(new Event('change'));
      }
      entry.ribbon.openPopup(position ?? entry.ribbon.getBounds().getCenter());
    }
    if (reveal) {
      showReview(false);
      entry.card.scrollIntoView({block:'nearest'});
    }
  }
  function inspect(latlng) {
    if (placePicked(latlng) || !entries.length) return;
    const point = map.latLngToLayerPoint(latlng);
    let best, distance = 24;
    for (const entry of entries) {
      const nearest = entry.ribbon.closestLayerPoint(point);
      if (nearest && nearest.distance < distance) {
        distance = nearest.distance;
        best = entry;
      }
    }
    if (best) select(best,{position:latlng,popup:true,reveal:true});
  }
  map.on('click',event => inspect(event.latlng));
  byId('openSections').onclick = () => browser.browse(selectedIndex,index => {
    select(entries[index],{zoom:true,reveal:true});
    entries[index].button.focus({preventScroll:true});
  });
  function addSection(s,index,fringes,truck) {
    const mapped = s.geometry_provenance === 'IMPORTED';
    const coords = s.geometry.coordinates.map(([lon,lat]) => [lat,lon]);
    const {color} = caution(s.risk_score);
    const line = options => L.polyline(coords,{renderer,interactive:false,...options}).addTo(ribbons);
    line({color:'#06101c',weight:mapped?18:6,opacity:.7});
    if (mapped) {
      const fringe = line({color:'#9f95ef',weight:15,opacity:.25});
      fringes.push({layer:fringe,unknown:s.risk_score == null});
    }
    const weight = mapped ? 8 : 3;
    const ribbon = line({interactive:true,bubblingMouseEvents:false,color:mapped?color:'#98a9bf',weight,
      opacity:.95,dashArray:!mapped || s.risk_score == null ? '6 8' : null});
    const card = node('article',undefined,'section-step');
    card.style.setProperty('--section-color',color);
    const button = node('button',(index+1)+'. '+s.instruction);
    const basis = ({weather_estimate:'Weather-informed',map_context:'Map context',illustrative_baseline:'Illustrative baseline'})[s.score_basis]
      ?? (s.evidence ?? 'Unknown basis').replaceAll('_',' ');
    const details = node('small'), popupDetails = node('p');
    const score = scoreText(s.risk_score);
    function refreshUnits() {
      details.textContent = [s.street || 'Unnamed connector',Number.isFinite(s.distance_m) ? units.distance(s.distance_m) : '',basis].filter(Boolean).join(' · ');
      popupDetails.textContent = details.textContent+' · '+score+' caution';
    }
    refreshUnits();
    button.setAttribute('aria-pressed','false');
    card.append(node('strong',score+' caution','section-risk-score'),button,details,node('p',s.risk_reason));
    const popup = node('div');
    popup.append(node('strong',button.textContent),popupDetails,node('p',s.risk_reason));
    const parts = breakdown(s);
    if (parts) {
      const detail = node('details');
      detail.append(node('summary','Score breakdown'),node('p',parts,'risk-breakdown'));
      card.append(detail);
      popup.append(node('p',parts));
    }
    appendTruckReview(card,popup,truck?.sections?.find(r => r.section_id === s.id));
    byId('sectionSteps').append(card);
    ribbon.bindPopup(popup,{className:'route-risk-popup',maxWidth:320,autoPanPadding:[18,22]});
    const entry = {ribbon,card,button,weight,refreshUnits};
    entries.push(entry);
    button.onclick = () => select(entry,{zoom:true});
    ribbon.on('click',event => {
      if (!placePicked(event.latlng)) select(entry,{position:event.latlng,popup:true,reveal:true});
    });
  }
  function draw(result,kind) {
    clear();
    current = result;
    currentKind = kind;
    byId('analysisPanel').hidden = false;
    if (kind === 'scene') {
      scene(result);
      if (Number.isFinite(result.observations?.latitude) && Number.isFinite(result.observations?.longitude)) {
        offerDraft('route','Plan from this scene','Copy both places');
      }
    } else if (kind === 'atlas') {
      byId('reviewHeading').textContent = 'Map preview';
      byId('routeSummary').textContent = 'No model analysis or scan credit used.';
      imagery(result,true);
    } else {
      const mapped = result.status === 'proposal' && result.geometry_alignment?.status === 'matched';
      const sections = result.segments ?? [];
      const objective = objectiveLabels[result.objective] ?? 'Balanced';
      byId('routeDetails').hidden = false;
      byId('routeModel').textContent = [result.model_used,objective,result.mode,result.vehicle?.name,result.report_id?'#'+result.report_id:''].filter(Boolean).join(' · ');
      byId('reviewHeading').textContent = result.status === 'needs_context' ? 'More detail needed' : mapped ? 'Route review' : 'Unaligned proposal';
      byId('routeSummary').textContent = result.summary;
      const metrics = result.route_metrics;
      if (metrics) {
        metric(units.distance(metrics.distance_m),'Distance');
        metric('~'+timeText(metrics.estimated_seconds),'Estimated');
        metric(metrics.modeled_caution == null ? 'Unknown' : metrics.modeled_caution+'/100',coverageText(metrics));
        byId('routeSummary').prepend(node('p','Modeled caution and travel time use estimates. Live traffic is unavailable.','subtle'));
      }
      truckReviewSummary(byId('truckRouteReview'),result.truck_turn_review);
      imagery(result,false);
      weather(result.weather,units);
      for (const [key,id] of [['endpoint_guidance','endpointGuidance'],['limitations','routeLimitations']]) {
        const values = result[key] ?? [];
        byId(id).replaceChildren(...values.map(text => node('li',text)));
      }
      if (!result.endpoint_guidance?.length && !result.limitations?.length) byId('routeLimitations').append(node('li','No additional details supplied.'));
      const fringes = [];
      sections.forEach((section,index) => addSection(section,index,fringes,result.truck_turn_review));
      browser.setSections(sections,mapped,units.name);
      byId('directions').hidden = !entries.length;
      byId('ribbonSettings').hidden = !fringes.length;
      if (fringes.length) quantum.bind(result,fringes);
      if (entries.length) fitView(map,ribbons.getBounds());
    }
    showReview(true);
  }
  return {
    clear,draw,raise:() => ribbons.bringToFront(),
    refreshUnits() {
      if (currentKind !== 'route') return;
      if (current.route_metrics) byId('routeStats').querySelector('strong').textContent = units.distance(current.route_metrics.distance_m);
      weather(current.weather,units);
      for (const entry of entries) entry.refreshUnits();
      browser.setSections(current.segments ?? [],current.status === 'proposal' && current.geometry_alignment?.status === 'matched',units.name);
    },
    get current(){return current;},
    get kind(){return currentKind;},
    get selectedIndex(){return selectedIndex;},
    browse:browser.browse,
    inspectSection:(index,options) => select(entries[index],options)
  };
}
