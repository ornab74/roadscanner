import {byId} from './common.mjs';

export function captureOutdated(items,points) {
  return items.some(item => item.view?.pins.some((pin,index) => pin &&
    (pin.latitude !== points[index]?.latitude || pin.longitude !== points[index]?.longitude)));
}

// Keep only the resized images used for the request. File names and original
// uploads are not part of an attachment or a saved report.
export function attachmentGallery({onEdit,locate}) {
  const host = byId('imagePreviews'), dialog = byId('imageDialog');
  const viewport = byId('imageCanvas'), photo = byId('imageDetail');
  const zoom = byId('zoomImage'), clear = byId('clearImages'), undo = byId('undoRemove');
  let items = [], removed = null, selected = 0;

  function setZoom(large) {
    const ratio = photo.naturalWidth / photo.naturalHeight;
    if (large && !Number.isFinite(ratio)) return;
    viewport.classList.toggle('zoomed',large);
    zoom.setAttribute('aria-pressed',String(large));
    zoom.querySelector('span').textContent = large ? 'Fit image' : 'Zoom in';
    if (large) {
      const fit = Math.min(viewport.clientWidth,viewport.clientHeight*ratio);
      photo.style.width = Math.round(Math.max(photo.naturalWidth,fit*2.5))+'px';
    } else photo.style.removeProperty('width');
    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth)/2;
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight)/2;
  }
  const label = item => item.view ? 'Map capture' : 'Upload';
  photo.onload = () => viewport.style.setProperty('--photo-ratio',photo.naturalWidth / photo.naturalHeight);
  function inspect(index) {
    if (!items[index]) return;
    selected = index;
    const item = items[index];
    setZoom(false);
    byId('imageHeading').textContent = label(item)+' · '+(index+1)+' of '+items.length;
    photo.src = item.image;
    photo.alt = label(item)+' '+(index+1);
    byId('previousImage').disabled = index === 0;
    byId('nextImage').disabled = index === items.length-1;
    byId('locateImage').hidden = !item.view;
    if (!dialog.open) dialog.showModal();
  }
  function render() {
    host.replaceChildren();
    for (const [index,item] of items.entries()) {
      const card = byId('attachmentCard').content.firstElementChild.cloneNode(true);
      card.querySelector('img').src = item.image;
      card.querySelector('span').textContent = label(item)+' '+(index+1);
      card.setAttribute('aria-label','Preview '+label(item).toLowerCase()+' '+(index+1));
      card.onclick = () => inspect(index);
      host.append(card);
    }
    byId('contextImages').disabled = byId('captureEndpoint').disabled = items.length >= 2;
    clear.hidden = !items.length;
    undo.hidden = !removed;
    byId('imageActions').hidden = clear.hidden && undo.hidden;
  }
  function replace(next,previous = null) {
    dialog.close();
    items = next;
    removed = previous;
    render();
  }
  function remove(next) {
    replace(next,items);
    onEdit();
    undo.focus({preventScroll:true});
  }
  clear.onclick = () => remove([]);
  undo.onclick = () => {
    if (!removed) return;
    replace(removed);
    onEdit();
    host.firstElementChild?.focus();
  };
  byId('removeImage').onclick = () => remove(items.filter((_,i) => i !== selected));
  byId('previousImage').onclick = () => inspect(selected-1);
  byId('nextImage').onclick = () => inspect(selected+1);
  byId('locateImage').onclick = () => {
    const view = items[selected].view;
    dialog.close();
    locate(view);
  };
  dialog.addEventListener('keydown',event => {
    if (viewport.classList.contains('zoomed')) return;
    if (event.key === 'ArrowLeft') inspect(selected-1);
    if (event.key === 'ArrowRight') inspect(selected+1);
  });
  dialog.addEventListener('close',() => {
    if (dialog.open) return;
    photo.removeAttribute('src');
    setZoom(false);
  });
  zoom.onclick = photo.onclick = () => setZoom(!viewport.classList.contains('zoomed'));
  return {
    replace,
    add(batch) {
      replace([...items,...batch]);
      onEdit();
    },
    get items(){return items;},
    get removed(){return removed;}
  };
}
