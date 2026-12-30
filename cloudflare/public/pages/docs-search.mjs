// Local index. Search neither submits the query nor rewrites the handbook or its code.
export function normalize(text) {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/c#|\bc sharp\b/g, 'csharp').replace(/[^a-z0-9]+/g, ' ').trim();
}

const synonyms = {
  'quick-start-in-the-app': 'get started beginner tutorial first route dashboard',
  'free-access-and-usage-limits': 'pricing cost credits allowance quota free scans limit 402',
  'stripe-sandbox-billing': 'billing payments payment purchase pricing checkout subscription',
  'what-should-i-include-in-a-useful-bug-report': 'contact support report problem bug help desk',
  'scene-scanner': 'scene scanner scan scene observations conditions hazards',
  'car-route-workflow': 'planner plan route navigation driving directions pin placement map',
  'review-and-compare': 'compare routes comparison fastest easiest',
  'record-what-you-know': 'rain heavy traffic fog roadwork observations',
  'rainviewer-controls-and-basemap-troubleshooting': 'rain radar weather forecast rainviewer map tiles',
  'garage-profiles-and-vehicle-types': 'garage vehicles change vehicle add car choose profile edit',
  'aircraft-briefing-workflow': 'aircraft briefing flights aviation airport pilot',
  'road-color-and-severity-interpretation': 'risk score meaning caution colors colours severity index',
  'transparent-map-markers-and-gps-position': 'gps navigation tracking directions map marker',
  'gps-troubleshooting': 'gps not working location permission navigation paused lost signal',
  'voice-guidance': 'voice audio spoken directions sound tts microphone voice commands',
  'javascript-server-client-example': 'node.js nodejs javascript server fetch',
  'python-server-client-example': 'python standard library urllib server',
  'what-the-response-provides': 'geojson route geometry map coordinates',
  'api-quick-start': 'getting started first api request tutorial',
  'authentication-permissions-and-key-lifecycle': 'api keys authentication permissions secret rotate 401 403',
  'operation-status-and-idempotent-recovery': 'idempotency key retry timeout operation pending',
  'errors-request-ids-and-retries': 'http error codes retry troubleshooting request id',
  'http-errors': 'http error codes 400 401 402 403 404 409 413 415 422 429 503',
  'rate-limits-quotas-and-cost-controls': 'rate limit 429 throttling quotas',
  'endpoint-reference': 'api reference endpoints openapi rest',
  'troubleshooting-and-frequently-asked-questions': 'help faq support problem report bug'
};

const commonWords = new Set('a an and are at be can do does for from how i in is it my of on or the to what when where which why with'.split(' '));

export function record(id, title, parent, summary, method = '') {
  const text = summary.replace(/\s+/g, ' ').trim();
  const name = normalize(title);
  const alias = normalize(synonyms[id] || '');
  const content = normalize([title, alias, parent, text].join(' '));
  return {id, title, parent, text, method, name, alias, content, words: new Set(content.split(' '))};
}

function readable(node) {
  const text = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (!current.parentElement.closest('[aria-hidden=true],button')) text.push(current.data);
  }
  return text.join(' ').replace(/\s+([,.?!])/g, '$1');
}

export function catalog(root) {
  const items = [];
  for (const page of root.querySelectorAll('.doc-section')) {
    const title = page.querySelector('h1').textContent;
    let section = page;
    let paragraphs = [];
    function finish() {
      const isPage = section === page;
      items.push(record(section.id, isPage ? title : section.textContent,
        isPage ? page.dataset.group : title, paragraphs.join(' ')));
    }
    for (const node of page.querySelector('.prose').children) {
      if (node.matches('h2')) {
        finish();
        section = node;
        paragraphs = [];
      } else if (node.id === 'apiExplorer') {
        for (const op of node.querySelectorAll('.operation')) {
          const path = op.querySelector('summary code').textContent;
          const detail = [op.querySelector('.op-summary'), op.querySelector('.op-detail > p'),
            ...op.querySelectorAll('.api-fields dt code')].map(el => el.textContent).join(' ');
          const method = op.dataset.method.toUpperCase();
          items.push(record(op.id, method + ' ' + path, 'API reference', detail, method));
        }
      } else if (!node.matches('.examples,.code-block')) {
        paragraphs.push(readable(node));
      }
    }
    finish();
  }
  return items;
}

const popular = ['quick-start-in-the-app', 'car-route-workflow', 'scene-scanner',
  'transparent-map-markers-and-gps-position', 'api-quick-start', 'endpoint-reference'];

export function search(items, query, limit = 12) {
  const normalized = normalize(query);
  if (!query.trim()) return popular.map(id => items.find(item => item.id === id)).filter(Boolean).slice(0, limit);
  if (!normalized) return [];
  const meaningful = normalized.split(' ').filter(word => !commonWords.has(word)).join(' ');
  const needle = meaningful || normalized;
  const words = [...new Set(needle.split(' '))];
  const results = [];
  for (const item of items) {
    if (!words.every(word => item.words.has(word) || (word.length > 1 && item.content.includes(word)))) continue;
    let score = 0;
    if (item.name === needle) score += 500;
    if (item.name.startsWith(needle)) score += 75;
    if (item.name.includes(needle)) score += 90;
    if (item.alias.includes(needle)) score += 95;
    if (item.alias.startsWith(needle)) score += 70;
    if (item.content.includes(needle)) score += 15;
    for (const word of words) {
      if (item.words.has(word)) score += 22;
      else if (!item.content.includes(' '+word)) score -= 18;
      if (item.name.split(' ').includes(word)) score += 30;
      else if (item.name.includes(word)) score += 12;
      if (item.alias.split(' ').includes(word)) score += 16;
    }
    if (item.method && (needle.includes('api v1') || needle.startsWith(item.method.toLowerCase() + ' '))) score += 70;
    results.push({item, score});
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit).map(entry => entry.item);
}

export function excerpt(text, query, maxLength = 145) {
  if (text.length <= maxLength) return text;
  const source = text.toLowerCase();
  const terms = query.toLowerCase().trim().split(/\s+/).sort((a, b) => b.length - a.length);
  const index = terms.map(term => source.indexOf(term)).find(i => i !== -1) ?? 0;
  const start = Math.max(0, Math.min(text.length - maxLength, index - 45));
  return (start ? '…' : '') + text.slice(start, start + maxLength).trim() +
    (start + maxLength < text.length ? '…' : '');
}
