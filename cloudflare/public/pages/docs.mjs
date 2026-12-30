import './navigation.mjs';
import {catalog, excerpt, normalize, search} from './docs-search.mjs';

const id = value => document.getElementById(value);
const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const html = document.documentElement;
const content = id('docsContent');
const rail = id('rail');
const nav = id('docsNav');
const drawer = id('navigationDrawer');
const finder = id('searchDialog');
const searchInput = id('docsSearch');
const mobile = matchMedia('(max-width: 960px)');
const compact = matchMedia('(max-width: 1199px)');
const narrow = matchMedia('(max-width: 670px)');
const pages = all('.docs-home,.doc-section');
const overview = id('overview');
const tableOfContents = all('.page-toc');
const navLinks = new Map(all('#docsTOC a').map(link => [link.hash.slice(1), link]));
const supportedFind = 'onbeforematch' in document;
const initialTitle = document.title;
let current, currentHeadings = [], activeOutline;
let toastTimer;

function message(value) {
  const target = id('docsCopyStatus');
  target.textContent = value;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { target.textContent = ''; }, 2800);
}

function setTheme(theme) {
  const light = theme === 'light';
  html.dataset.theme = light ? 'light' : 'dark';
  const toggle = id('themeToggle');
  toggle.title = light ? 'Use dark theme' : 'Use light theme';
  toggle.setAttribute('aria-label', toggle.title);
  document.querySelector('meta[name=theme-color]').content = light ? '#ffffff' : '#0b161f';
}
let preference;
try { preference = localStorage.getItem('qrs.docsTheme'); } catch {}
setTheme(preference);
id('themeToggle').addEventListener('click', () => {
  setTheme(html.dataset.theme === 'dark' ? 'light' : 'dark');
  try { localStorage.setItem('qrs.docsTheme', html.dataset.theme); } catch {}
});

// The desktop rail and the modal drawer share a single navigation tree.
function keepVisible(container, target) {
  const box = container.getBoundingClientRect(), element = target.getBoundingClientRect();
  if (element.top < box.top + 8) container.scrollTop += element.top - box.top - 20;
  if (element.bottom > box.bottom - 8) container.scrollTop += element.bottom - box.bottom + 20;
}
id('menuToggle').addEventListener('click', () => {
  drawer.append(nav);
  drawer.showModal();
  const active = nav.querySelector('[aria-current="page"]');
  if (active) keepVisible(nav, active);
});
drawer.addEventListener('close', () => rail.append(nav));
mobile.addEventListener('change', () => { if (!mobile.matches) drawer.close(); });
for (const dialog of [drawer, finder]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}

function resizeContents() {
  for (const toc of tableOfContents) toc.open = !compact.matches;
}
resizeContents();
compact.addEventListener('change', resizeContents);

function updateOutline() {
  if (!currentHeadings.length) return;
  const threshold = document.querySelector('.docs-top').getBoundingClientRect().bottom + 48;
  let next = currentHeadings[0].link;
  for (const pair of currentHeadings) {
    if (pair.heading.getBoundingClientRect().top <= threshold) next = pair.link;
    else break;
  }
  if (innerHeight + scrollY >= html.scrollHeight - 2) next = currentHeadings.at(-1).link;
  if (next === activeOutline) return;
  activeOutline?.removeAttribute('aria-current');
  activeOutline = next;
  next.setAttribute('aria-current', 'location');
  if (!compact.matches) keepVisible(next.closest('.page-toc'), next);
}
let ticking = false;
function scheduleOutline() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; updateOutline(); });
}
window.addEventListener('scroll', scheduleOutline, {passive: true});
window.addEventListener('resize', scheduleOutline);

function selectTab(tab, focus = false) {
  const examples = tab.closest('.examples');
  for (const item of all('[role=tab]', examples)) {
    item.setAttribute('aria-selected', item === tab);
    item.tabIndex = item === tab ? 0 : -1;
    id(item.getAttribute('aria-controls')).hidden = item !== tab;
  }
  if (focus) tab.focus({preventScroll: true});
  const strip = tab.parentElement;
  if (tab.offsetLeft < strip.scrollLeft) strip.scrollLeft = tab.offsetLeft;
  else if (tab.offsetLeft + tab.offsetWidth > strip.scrollLeft + strip.clientWidth) {
    strip.scrollLeft = tab.offsetLeft + tab.offsetWidth - strip.clientWidth;
  }
}
for (const list of all('[role=tablist]')) {
  const tabs = all('[role=tab]', list);
  selectTab(tabs[0]);
  list.addEventListener('click', event => {
    const tab = event.target.closest('[role=tab]');
    if (tab) selectTab(tab, true);
  });
  list.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target);
    const next = {ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1}[event.key];
    if (next !== undefined) {
      event.preventDefault();
      selectTab(tabs[next], true);
    }
  });
}

const filter = id('endpointFilter');
const methods = all('.methods button');
const groups = all('.api-group');
const operations = all('.operation').map(node => ({node, method: node.dataset.method,
  content: normalize(node.querySelector('summary').textContent + ' ' + node.querySelector('.op-detail > p').textContent)}));
let method = 'all';

function applyFilter(chosen = method) {
  method = chosen;
  const terms = normalize(filter.value).split(' ');
  let total = 0;
  for (const button of methods) button.setAttribute('aria-pressed', button.dataset.method === method);
  for (const op of operations) {
    op.node.hidden = (method !== 'all' && op.method !== method) || !terms.every(term => op.content.includes(term));
    if (!op.node.hidden) total++;
  }
  for (const group of groups) {
    group.hidden = !group.querySelector('.operation:not([hidden])');
    const link = document.querySelector('.page-toc a[href="#' + group.querySelector('h2').id + '"]');
    link.hidden = group.hidden;
  }
  id('filterCount').textContent = total ? total + ' of ' + operations.length + ' endpoints' : 'No matching endpoints';
  id('resetFilter').hidden = method === 'all' && !filter.value;
  if (current === id('endpoint-reference')) collectHeadings();
}
function resetFilter() {
  filter.value = '';
  applyFilter('all');
}
for (const button of methods) button.addEventListener('click', () => applyFilter(button.dataset.method));
filter.addEventListener('input', () => applyFilter());
id('resetFilter').addEventListener('click', () => { resetFilter(); filter.focus(); });
resetFilter();

function collectHeadings() {
  activeOutline?.removeAttribute('aria-current');
  activeOutline = null;
  currentHeadings = all('.page-toc a:not([hidden])', current).map(link => ({link, heading: id(link.hash.slice(1))}));
  scheduleOutline();
}

function setPage(page) {
  if (current === page) return;
  const previous = navLinks.get(current?.id);
  previous?.removeAttribute('aria-current');
  previous?.closest('details')?.classList.remove('contains-active');
  for (const item of pages) {
    if (item === page) item.removeAttribute('hidden');
    else item.setAttribute('hidden', supportedFind ? 'until-found' : '');
  }
  current = page;
  document.title = page === overview ? initialTitle : page.querySelector('h1').textContent + ' · QRoadScan docs';
  const active = navLinks.get(page.id);
  active.setAttribute('aria-current', 'page');
  const group = active.closest('details');
  if (group) {
    group.open = true;
    group.classList.add('contains-active');
  }
  if (!mobile.matches && !drawer.open) keepVisible(rail, active);
  collectHeadings();
}

function show(hash, {focus = false, restore} = {}) {
  const slug = hash.replace(/^#/, '');
  if (slug === 'docsContent') {
    content.focus();
    return;
  }
  // Language links from the former single-page quick start remain shareable.
  const requested = id(slug.startsWith('lang-') ? 'route-code-' + slug.slice(5) : slug);
  let page = requested?.closest('.doc-section,.docs-home');
  if (!page && slug) message('Guide not found. Showing the docs overview.');
  page ||= overview;
  const target = page.contains(requested) ? requested : page;
  if (page === id('endpoint-reference') && (target === page || target.closest('.api-group')?.hidden ||
      target.closest('.operation')?.hidden)) resetFilter();
  setPage(page);
  if (target.matches('.operation')) target.open = true;
  if (target.matches('[role=tabpanel]')) selectTab(id(target.getAttribute('aria-labelledby')));
  if (target.matches('[role=tab]')) selectTab(target);
  const toc = page.querySelector('.page-toc');
  if (compact.matches && toc) toc.open = false;
  const heading = target === page ? page.querySelector('h1') : target.matches('details') ? target.querySelector('summary') : target;
  if (focus) {
    if (!heading.hasAttribute('tabindex') && !heading.matches('summary,button')) heading.tabIndex = -1;
    heading.focus({preventScroll: true});
  }
  if (restore != null) window.scrollTo(0, restore);
  else if (target === page) window.scrollTo(0, 0);
  else target.scrollIntoView({block: 'start'});
  scheduleOutline();
}

const scrollPositions = new Map();
let entry = 0;
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
history.replaceState({docs: entry}, '');
function go(slug) {
  if (drawer.open) drawer.close();
  if (finder.open) finder.close();
  const hash = '#' + slug;
  if (hash !== location.hash) {
    scrollPositions.set(history.state?.docs, scrollY);
    history.pushState({docs: ++entry}, '', hash);
  }
  show(hash, {focus: true});
}
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (link.hash === '#docsContent') {
    content.focus({preventScroll: true});
    window.scrollTo(0, 0);
    return;
  }
  go(link.hash.slice(1));
});
window.addEventListener('popstate', () => {
  show(location.hash, {focus: true, restore: scrollPositions.get(history.state?.docs)});
});
document.addEventListener('beforematch', event => {
  const page = event.target.closest('.doc-section,.docs-home');
  if (!page || page === current) return;
  history.replaceState({docs: history.state?.docs}, '', '#' + page.id);
  setPage(page);
});

function setWrapping(block, wrap) {
  block.classList.toggle('wrapped', wrap);
  block.querySelector('.wrap-code').setAttribute('aria-pressed', wrap);
}
function fitCode() {
  for (const block of all('.code-block:not([data-custom-wrap])')) setWrapping(block, narrow.matches);
}
fitCode();
narrow.addEventListener('change', fitCode);

// Keep reusable text and link copying out of the code element itself.
async function copy(value, button, confirmation) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const area = document.createElement('textarea');
    area.className = 'copy-fallback';
    area.value = value;
    document.body.append(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch {}
    area.remove();
    button.focus({preventScroll: true});
    if (!copied) {
      window.prompt('Copy the text below', value);
      return;
    }
  }
  button.classList.add('copied');
  setTimeout(() => button.classList.remove('copied'), 1500);
  message(confirmation);
}
content.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const block = button.closest('.code-block');
  if (button.matches('.permalink')) {
    copy(location.origin + location.pathname + '#' + button.dataset.anchor, button, 'Link copied');
  } else if (button.matches('.copy-url')) {
    copy('https://ride.qroadscan.com' + button.dataset.copy, button, 'Endpoint URL copied');
  } else if (button.matches('.copy-code')) {
    copy(block.querySelector('code').textContent, button, 'Code copied');
  } else if (button.matches('.download-code')) {
    const file = new Blob([block.querySelector('code').textContent + '\n'], {type: 'text/plain;charset=utf-8'});
    const link = document.createElement('a');
    link.download = button.dataset.filename;
    link.href = URL.createObjectURL(file);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } else if (button.matches('.wrap-code')) {
    block.dataset.customWrap = 'true';
    setWrapping(block, !block.classList.contains('wrapped'));
  } else if (button.matches('.expand-code')) {
    const open = block.classList.toggle('expanded');
    button.setAttribute('aria-expanded', open);
    button.textContent = open ? 'Collapse' : 'Expand';
  }
});
function selectableExample(example, controls, descriptions) {
  const buttons = all(controls, example);
  const notes = all(descriptions, example);
  function select(index) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', i === index));
    notes.forEach((text, i) => { text.hidden = i !== index; });
    example.dataset.selected = index;
  }
  buttons.forEach((button, index) => button.addEventListener('click', () => select(index)));
  select(0);
}
selectableExample(id('scoreDemo'), '.score-strip button', '.score-detail p');
selectableExample(id('entranceDemo'), '.demo-choices button', '.demo-notes p');
const readings = all('#observationDemo dd');
all('#observationDemo button').forEach((button, index) => {
  button.addEventListener('click', () => {
    const observed = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', observed);
    readings[index].textContent = observed ? button.dataset.value : 'Unknown';
    readings[index].classList.toggle('observed', observed);
  });
});

const results = id('searchResults');
const status = id('docsSearchStatus');
let index, selected, options = [];
if (/Mac|iPhone|iPad/.test(navigator.platform)) id('keyHint').textContent = '⌘ K';

function addText(parent, tag, value, query) {
  const node = document.createElement(tag);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = value.toLowerCase();
  const word = terms.find(term => lower.includes(term));
  if (word) {
    const mark = document.createElement('mark');
    const start = lower.indexOf(word);
    mark.textContent = value.slice(start, start + word.length);
    node.append(value.slice(0, start), mark, value.slice(start + word.length));
  } else node.textContent = value;
  parent.append(node);
}
function choose(index) {
  if (!options.length) return;
  selected = (index + options.length) % options.length;
  options.forEach((node, i) => node.setAttribute('aria-selected', i === selected));
  searchInput.setAttribute('aria-activedescendant', options[selected].id);
  keepVisible(results, options[selected]);
}
function renderResults() {
  const query = searchInput.value.trim();
  const list = search(index, query);
  status.textContent = !query ? 'Popular guides' : !list.length ? 'No matches' :
    list.length === 12 ? 'Top 12 matches' : list.length + (list.length === 1 ? ' match' : ' matches');
  selected = -1;
  searchInput.removeAttribute('aria-activedescendant');
  results.replaceChildren();
  results.scrollTop = 0;
  options = list.map((item, position) => {
    const option = document.createElement('div');
    option.setAttribute('role', 'option');
    option.id = 'match-' + position;
    option.dataset.slug = item.id;
    addText(option, 'small', item.parent, '');
    addText(option, 'strong', item.title, query);
    if (query) addText(option, 'p', excerpt(item.text, query), query);
    results.append(option);
    return option;
  });
  if (!list.length) {
    const help = document.createElement('div');
    help.className = 'search-empty';
    help.textContent = 'Try a feature, an error code or an API path, such as “GPS”, “429” or “/routes”.';
    results.append(help);
  }
  choose(0);
}
function openSearch() {
  if (drawer.open) drawer.close();
  index ||= catalog(content);
  if (!finder.open) finder.showModal();
  searchInput.focus({preventScroll: true});
  searchInput.select();
  renderResults();
}
id('openSearch').addEventListener('click', openSearch);
searchInput.addEventListener('input', renderResults);
id('searchForm').addEventListener('submit', event => {
  event.preventDefault();
  if (options[selected]) go(options[selected].dataset.slug);
});
searchInput.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  choose(selected + (event.key === 'ArrowDown' ? 1 : -1));
});
results.addEventListener('click', event => {
  const target = event.target.closest('[role=option]');
  if (target) go(target.dataset.slug);
});
document.addEventListener('keydown', event => {
  if (event.isComposing || event.altKey) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openSearch();
  } else if (event.key === 'Escape' && finder.open) {
    event.preventDefault();
    finder.close();
  } else if (event.key === '/' && !event.metaKey && !event.ctrlKey && !finder.open &&
             !event.target.closest('input,textarea,[contenteditable]')) {
    event.preventDefault();
    openSearch();
  }
});

html.classList.add('docs-ready');
show(location.hash);
