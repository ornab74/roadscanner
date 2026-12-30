import {byId} from './common.mjs';

const streetURL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const satelliteURL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const missingTiles = 'Map imagery is incomplete. Retry loading the tiles before capturing a view.';

// Allow for the upper toolbar, right zoom controls and lower attribution.
export function fitView(map, bounds, maxZoom = 18) {
  const {x,y} = map.getSize();
  const top = Math.min(82, Math.round(y*.36));
  // Even on a narrow landscape map the zoom buttons occupy a full 44px.
  const right = Math.min(84, Math.round(x*.4));
  map.fitBounds(bounds,{
    paddingTopLeft:[Math.min(40,Math.round(x*.13)),top],
    paddingBottomRight:[right,Math.min(43,Math.round(y*.2))],
    maxZoom,animate:false
  });
}

function jpeg(canvas, quality) {
  for (const q of [quality, .68, .55]) {
    const data = canvas.toDataURL('image/jpeg', q);
    if (data.length <= 1250000 && data.startsWith('data:image/jpeg;base64,')) return data;
  }
  throw Error('Image too large. Try a smaller view or a lower resolution image.');
}

export async function readContextImage(file) {
  if (!['image/png','image/jpeg'].includes(file.type) || file.size > 10000000) throw Error('Use a PNG or JPEG up to 10 MB.');
  const image = new Image();
  image.src = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
  try { await image.decode(); } catch { throw Error('This image could not be read. Choose a PNG or JPEG.'); }
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1200 / image.width, 1200 / image.height);
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return jpeg(canvas, .8);
}

export function plannerMap(units) {
  const container = byId('locationMap');
  const map = L.map(container, {preferCanvas:true, zoomControl:false, worldCopyJump:true, minZoom:2}).setView([40.758,-73.9855],13);
  L.control.zoom({position:'topright'}).addTo(map);
  let scaleControl;
  function refreshUnits() {
    const metric = units.name === 'metric';
    scaleControl?.remove();
    scaleControl = L.control.scale({maxWidth:110,metric,imperial:!metric}).addTo(map);
  }
  refreshUnits();
  const warning = byId('mapWarning');
  let base, style, capturing = false;
  const layerNames = ['street','night','satellite'];
  const layerButton = byId('mapLayers');
  function layers(open) {
    layerButton.setAttribute('aria-expanded', String(open));
    byId('layerOptions').hidden = !open;
  }
  layerButton.onclick = () => layers(byId('layerOptions').hidden);
  document.addEventListener('click', event => {
    if (!event.target.closest('.map-toolbar')) layers(false);
  });
  document.addEventListener('focusin', event => {
    if (!event.target.closest('.map-toolbar')) layers(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !byId('layerOptions').hidden) {
      layers(false);
      layerButton.focus();
      event.preventDefault();
    }
  });
  function layer(kind, force = false) {
    const satellite = kind === 'satellite';
    container.classList.toggle('night', kind === 'night');
    for (const name of layerNames) byId(name+'Layer').setAttribute('aria-pressed', String(kind === name));
    const reuse = base && !force && satellite === (style === 'satellite');
    style = kind;
    if (reuse) return;
    if (base) map.removeLayer(base);
    warning.hidden = true;
    base = L.tileLayer(satellite ? satelliteURL : streetURL, {
      maxZoom:19, crossOrigin:'anonymous', referrerPolicy:'strict-origin-when-cross-origin',
      attribution:satellite ? 'Imagery © Esri, Maxar, Earthstar Geographics and the GIS User Community'
        : '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
    });
    const current = base;
    base.on('tileerror', () => { if (base === current) warning.hidden = false; });
    base.on('load', () => {
      if (base === current) warning.hidden = visibleTiles().every(({img}) => img.naturalWidth > 0);
    });
    base.addTo(map);
  }
  const retry = () => { if (!capturing) layer(style,true); };
  byId('retryTiles').onclick = retry;
  window.addEventListener('online', () => { if (!warning.hidden) retry(); });
  for (const name of layerNames) byId(name+'Layer').onclick = () => layer(name,!warning.hidden);
  map.on('click', () => layers(false));
  const center = () => {
    const point = map.getCenter().wrap();
    byId('mapCenter').textContent = point.lat.toFixed(5)+'°, '+point.lng.toFixed(5)+'°';
  };
  center();
  map.on('moveend', center);
  const resize = new ResizeObserver(([entry]) => {
    const {width,height} = entry.contentRect;
    container.parentNode.style.setProperty('--map-width',width+'px');
    container.parentNode.style.setProperty('--map-height',height+'px');
    map.invalidateSize({animate:false});
  });
  resize.observe(container);
  layer('street');

  function visibleTiles() {
    const frame = container.getBoundingClientRect();
    return Array.from(base.getContainer().querySelectorAll('img.leaflet-tile'), img => ({img, r:img.getBoundingClientRect()}))
      .filter(({r}) => r.right > frame.left && r.left < frame.right && r.bottom > frame.top && r.top < frame.bottom);
  }

  // Keep bounds and imagery from the same settled map. No weather tiles, controls,
  // unrelated markers or CSS night filter are included in the model input.
  async function capture(start, destination, overview = false) {
    if (capturing) throw Error('Wait for the current capture to finish.');
    capturing = true;
    const disabled = ['streetLayer','nightLayer','satelliteLayer','retryTiles','fitRoute','fullscreen','radarRegional'];
    const controls = disabled.map(id => byId(id)).filter(button => !button.disabled);
    for (const button of controls) button.disabled = true;
    try {
      if (overview && style === 'satellite') layer('street');
      const bounds = map.getBounds();
      const zoom = map.getZoom();
      const began = performance.now();
      // Wait for Leaflet's zoom transition and pruning of the old tile level.
      do {
        await new Promise(resolve => setTimeout(resolve, 100));
        if (performance.now() - began > 15000) throw Error('Map tiles are slow to load. Retry after the map settles.');
      } while (performance.now() - began < 400 || base.isLoading());
      if (zoom !== map.getZoom() || !bounds.equals(map.getBounds())) throw Error('The map moved during capture. Keep it still and try again.');
      const rect = container.getBoundingClientRect();
      const scale = Math.min(1,1200/rect.width,1000/rect.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(rect.width*scale);
      canvas.height = Math.round(rect.height*scale);
      if (overview && Math.min(canvas.width,canvas.height) < 200) throw Error('The visible map is too small. Close the keyboard or rotate your screen.');
      if (overview && (bounds.getEast()-bounds.getWest() > 10 || bounds.getNorth()-bounds.getSouth() > 10 ||
          bounds.getWest() < -180 || bounds.getEast() > 180 || bounds.getNorth() > 85 || bounds.getSouth() < -85)) {
        throw Error('The overview is outside the supported map area. Try a shorter trip away from the map edges.');
      }
      const tiles = visibleTiles();
      if (!tiles.length || tiles.some(({img}) => !img.complete || !img.naturalWidth)) throw Error(missingTiles);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#edf0e8';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      for (const {img,r} of tiles) ctx.drawImage(img,(r.left-rect.left)*scale,(r.top-rect.top)*scale,r.width*scale,r.height*scale);
      for (const [point,name,color] of [[start,'A','#80ceff'],[destination,'B','#ffce79']]) {
        if (!point) continue;
        const coords = [point.latitude,point.longitude];
        if (overview && !bounds.contains(coords)) throw Error('Fit both endpoints on the map before planning.');
        const v = map.latLngToContainerPoint(coords);
        ctx.beginPath();
        ctx.arc(v.x*scale,v.y*scale,12,0,Math.PI*2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = '#07111e';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText(name,v.x*scale-5,v.y*scale+5);
      }
      return {image:jpeg(canvas,.78),width:canvas.width,height:canvas.height,
        bounds:{north:bounds.getNorth(),south:bounds.getSouth(),east:bounds.getEast(),west:bounds.getWest()}};
    } catch (error) {
      if (error.name === 'SecurityError') throw Error('This provider does not allow map capture. Switch layers or upload an image.');
      throw error;
    } finally {
      capturing = false;
      for (const button of controls) button.disabled = false;
    }
  }
  return {map, layer, layers, capture, refreshUnits, get style(){return style;}};
}
