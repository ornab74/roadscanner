import {positionAt} from './route-walkthrough.mjs';

// Distance from one proposed turn to the following one, not the distance
// from the device. Use the same measured line as the main countdown.
export function followingStep(route,index) {
  const next = route.sections[index+1], after = route.sections[index+2];
  if (!after?.instruction || next.end <= next.begin) return null;
  return {gap:next.end-next.begin,instruction:after.instruction};
}

// A numbered junction connects the cue above the map with the section list.
// Keep the device, endpoints, and map controls visible at every zoom level.
export function sectionMarker(map) {
  let layer = null, junction = null, number = 0, avoid = [];
  const label = document.createElement('span');
  label.setAttribute('aria-hidden','true');
  const icon = L.divIcon({className:'next-section-pin',html:label,iconSize:[28,28],iconAnchor:[14,14]});
  const project = ([lng,lat]) => map.latLngToContainerPoint([lat,lng]);
  function hide() {
    layer?.remove();
    layer = null;
  }
  function draw() {
    if (!junction) return;
    const {x:width,y:height} = map.getSize();
    const point = project(junction);
    if (point.x < 18 || point.x > width-18 || point.y < 18 || point.y > height-39 ||
        (point.x > width-132 && point.y < 75) || (point.x > width-73 && point.y < 184) ||
        (width <= 800 && height < 220 && point.x < 74 && point.y < 119) ||
        avoid.some(item => point.distanceTo(project(item)) < 39)) return hide();
    if (label.textContent !== String(number)) label.textContent = String(number);
    const location = [junction[1],junction[0]];
    if (!layer) layer = L.marker(location,{icon,interactive:false,keyboard:false,zIndexOffset:300}).addTo(map);
    else if (!layer.getLatLng().equals(location)) layer.setLatLng(location);
  }
  map.on('zoomstart',hide);
  map.on('moveend resize',draw);
  function clear() {
    junction = null;
    avoid = [];
    hide();
  }
  return {
    clear,
    show(route,index,position) {
      const step = route.sections[index+1];
      if (!step || step.end <= step.begin) return clear();
      junction = positionAt(route,step.begin).point;
      number = index+2;
      avoid = [route.edges[0].a,route.destination,position];
      draw();
    }
  };
}
