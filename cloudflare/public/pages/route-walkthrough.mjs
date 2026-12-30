import {byId} from './common.mjs';

// Select the edge by distance along the route, even at a crossing where one
// coordinate might occur several times. A shared vertex starts the next edge.
export function positionAt(route,metres) {
  if (!route?.edges.length || !Number.isFinite(metres) || !(route.total > 0)) return null;
  const along = Math.max(0,Math.min(route.total,metres));
  let lo = 0, hi = route.edges.length-1;
  while (lo < hi) {
    const middle = (lo+hi) >> 1;
    if (route.edges[middle+1].begin <= along) lo = middle+1;
    else hi = middle;
  }
  const {a,b,length,begin,index} = route.edges[lo];
  const fraction = Math.min(1,(along-begin)/length);
  const point = along === route.total ? [...b] : a.map((value,i) => value+(b[i]-value)*fraction);
  const east = (b[0]-a[0])*Math.cos(point[1]*Math.PI/180);
  const heading = (Math.atan2(east,b[1]-a[1])*180/Math.PI+360)%360;
  return {along,point,index,heading,beforeTurn:route.sections[index].end-along,remaining:route.total-along};
}

// Deliberately scale each section to a few seconds so short connectors stay
// visible. The animation clock is independent of actual travel and GPS speed.
export function previewAdvance(route,along,elapsed) {
  const cursor = positionAt(route,along);
  if (!cursor || !Number.isFinite(elapsed) || elapsed <= 0) return along;
  const part = route.sections[cursor.index], length = part.end-part.begin;
  const seconds = Math.min(12,Math.max(4,length/65));
  return Math.min(part.end,cursor.along+length*elapsed/seconds);
}

export function routeWalkthrough({map,units,ready,overview,present}) {
  const play = byId('playPreview'), slider = byId('previewPosition');
  const follow = byId('followPreview');
  const pointer = document.createElement('span');
  const icon = L.divIcon({className:'preview-pointer',html:pointer,iconSize:[32,32],iconAnchor:[16,16]});
  let route = null, along = 0, marker = null, frame = null, previousTime = 0, lastReadout = 0;
  let active = false, playing = false, section = null, following = false;

  function setFollow(enabled) {
    following = enabled;
    follow.setAttribute('aria-pressed',String(enabled));
    follow.title = enabled ? 'Stop following the preview' : 'Zoom in and follow the preview';
  }
  function moveCamera([lng,lat],force) {
    const target = [lat,lng];
    if (force) {
      // Limit how quickly the map travels even when a long section plays in
      // a few seconds. Set the zoom once, so short links do not cause jumps.
      const longest = route.sections.reduce((n,s)=>Math.max(n,s.end-s.begin),0);
      const {x,y} = map.getSize();
      const span = Math.max(300,longest/3);
      const zoom = Math.round(Math.log2(156543*Math.cos(lat*Math.PI/180)*Math.min(x,y)/span));
      map.setView(target,Math.min(18,Math.max(zoom,map.getZoom())),{animate:false});
      return;
    }
    const size = map.getSize(), point = map.latLngToContainerPoint(target);
    const dx = Math.abs(point.x/size.x-.5), dy = Math.abs(point.y/size.y-.5);
    if (dx < .19 && dy < .19) return;
    const animate = playing && dx < .4 && dy < .4 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.panTo(target,{animate,duration:.4});
  }

  function updateButton() {
    const action = playing ? 'Pause' : route && along >= route.total ? 'Replay' : 'Play';
    play.querySelector('span').textContent = action;
    play.title = action+' route preview';
    play.setAttribute('aria-label',play.title);
    play.querySelector('use').setAttribute('href','/images/tools.svg#'+(playing ? 'pause' : 'play'));
  }
  function progress(cursor) {
    const percent = cursor.along/route.total*100;
    slider.value = String(percent);
    slider.style.setProperty('--progress',percent+'%');
    const label = (cursor.remaining ? Math.floor(percent) : 100)+'%';
    byId('previewPercent').textContent = label;
    const description = 'Section '+(cursor.index+1)+' of '+route.sections.length+', '+units.distance(cursor.along)+' from start';
    slider.setAttribute('aria-valuetext',label+', '+description);
  }
  function draw(force = true,center = false) {
    const cursor = positionAt(route,along);
    if (!cursor) return;
    const [lng,lat] = cursor.point;
    if (cursor.remaining === 0) {
      marker?.remove();
      marker = null;
      playing = false;
      updateButton();
    } else {
      pointer.style.setProperty('--heading',cursor.heading+'deg');
      if (marker) marker.setLatLng([lat,lng]);
      else marker = L.marker([lat,lng],{icon,interactive:false,keyboard:false,zIndexOffset:1300}).addTo(map);
    }
    if (force || section !== cursor.index || !playing || previousTime-lastReadout >= 120) {
      lastReadout = previousTime;
      section = cursor.index;
      progress(cursor);
      present(cursor,playing);
      if (following && (playing || center)) moveCamera(cursor.point,center);
    }
  }
  function tick(time) {
    frame = null;
    if (!playing) return;
    if (!ready()) {pause();return;}
    const delta = Math.min(.15,(time-previousTime)/1000);
    previousTime = time;
    along = previewAdvance(route,along,delta);
    draw(false);
    if (playing) frame = requestAnimationFrame(tick);
  }
  function halt() {
    if (frame !== null) cancelAnimationFrame(frame);
    playing = false;
    frame = null;
    if (following) map.stop();
  }
  function pause() {
    if (!playing) return;
    halt();
    updateButton();
    draw();
  }
  function clear() {
    halt();
    setFollow(false);
    active = false;
    route = section = null;
    marker?.remove();
    marker = null;
    along = 0;
  }
  play.onclick = () => {
    if (!route || !ready()) return;
    if (playing) {pause();return;}
    if (along >= route.total) along = 0;
    if (!following) overview();
    playing = active = true;
    previousTime = performance.now();
    updateButton();
    draw(true,following);
    frame = requestAnimationFrame(tick);
  };
  follow.onclick = () => {
    if (!route || !ready()) return;
    map.closePopup();
    setFollow(!following);
    if (following) {
      active = true;
      draw(true,true);
    } else overview();
  };
  slider.oninput = () => {
    if (!route || !ready()) return;
    halt();
    if (!active) overview();
    active = true;
    along = route.total*(slider.valueAsNumber/100);
    updateButton();
    draw(true,following);
    if (marker && !map.getBounds().contains(marker.getLatLng())) map.panTo(marker.getLatLng(),{animate:false});
  };
  slider.onpointerdown = pause;
  const inspect = () => {pause();setFollow(false);};
  map.on('dragstart',inspect);
  map.getContainer().addEventListener('pointerdown',pause);
  map.getContainer().addEventListener('wheel',inspect,{passive:true});
  map.getContainer().addEventListener('keydown',event => {
    if (event.key.startsWith('Arrow') || ['+','-','='].includes(event.key)) inspect();
  });
  return {
    clear,pause,inspect,
    select(value,index) {
      clear();
      route = value;
      along = route.sections[index].begin;
      progress(positionAt(route,along));
      updateButton();
    },
    refresh() {
      if (!route) return;
      if (active) draw();
      else progress(positionAt(route,along));
    },
    get active() {return active;}
  };
}
