import {RiskWheel,breath,current} from './wheel-base.mjs';
import {api,byId} from './common.mjs';
import './navigation.mjs';

const wheel = new RiskWheel(byId('wheelCanvas'));
const cadence = 60000;
const colors = {'Clear':'#22d3a6','Light Caution':'#b3f442','Caution':'#ffb300','Elevated':'#ff8f1f','Critical':'#ff3b1f'};
const providers = {grok:'Grok',openai:'OpenAI'};
let lastRequest = 0, busy = false, automatic = true, timer;
const refreshButton = byId('btnRefresh');
const autoButton = byId('btnAuto');
const details = byId('debugBox');

function schedule() {
  clearTimeout(timer);
  if (automatic && !document.hidden) timer = setTimeout(refresh,Math.max(0,lastRequest+cadence-Date.now()));
}
function render(data) {
  const provider = providers[data.provider];
  const summary = data.blurb ?? data.summary;
  if (!provider || !(data.label in colors) || !Number.isFinite(data.harm_ratio) ||
      data.harm_ratio < 0 || data.harm_ratio > 1 || !summary || !Array.isArray(data.reasons)) {
    throw Error('The simulation returned an incomplete reading. Try a new scene.');
  }
  current.last = data;
  current.harm = data.harm_ratio;
  document.documentElement.style.setProperty('--accent',data.color ?? colors[data.label]);
  wheel.setTarget(current.harm);
  breath.setFromRisk(current.harm,{confidence:data.confidence});
  byId('hudNumber').textContent = Math.round(current.harm*100)+'%';
  byId('hudLabel').textContent = data.label.toUpperCase();
  byId('hudNote').textContent = summary;
  byId('homeModel').textContent = [provider,data.model_used].filter(Boolean).join(' · ');
  byId('confidencePill').hidden = !Number.isFinite(data.confidence);
  if (Number.isFinite(data.confidence)) byId('confidencePill').textContent = 'Confidence '+Math.round(data.confidence*100)+'%';
  byId('reasonsList').replaceChildren(...data.reasons.map(reason => {
    const li = document.createElement('li');
    li.textContent = reason;
    return li;
  }));
  if (!details.hidden) details.textContent = JSON.stringify(data,null,2);
}
async function refresh() {
  if (busy || document.hidden) return;
  busy = true;
  lastRequest = Date.now();
  refreshButton.disabled = true;
  try {
    if (!current.last) byId('hudNote').textContent = 'Generating a sample road scene…';
    const data = await api('/api/home/preview',{
      method:'POST',body:JSON.stringify({mode:'simulation'}),signal:AbortSignal.timeout(45000)
    });
    render(data);
  } catch (error) {
    current.last = null;
    current.harm = 0;
    document.documentElement.style.removeProperty('--accent');
    wheel.setTarget(0);
    breath.setFromRisk(0);
    byId('hudNumber').textContent = '--%';
    byId('hudLabel').textContent = 'UNAVAILABLE';
    byId('hudNote').textContent = error.status ? error.message : 'Could not load a sample scene. Check your connection and try again.';
    byId('confidencePill').hidden = true;
    byId('homeModel').textContent = '';
    byId('reasonsList').replaceChildren();
    details.textContent = 'No current reading.';
  } finally {
    busy = false;
    refreshButton.disabled = false;
    schedule();
  }
}
refreshButton.onclick = refresh;
autoButton.onclick = () => {
  automatic = !automatic;
  autoButton.textContent = automatic ? 'Auto: On' : 'Auto: Off';
  autoButton.setAttribute('aria-pressed',String(automatic));
  schedule();
};
byId('btnDebug').onclick = () => {
  details.hidden = !details.hidden;
  byId('btnDebug').setAttribute('aria-expanded',String(!details.hidden));
  byId('btnDebug').textContent = details.hidden ? 'Show data' : 'Hide data';
  if (!details.hidden) details.textContent = current.last ? JSON.stringify(current.last,null,2) : 'No current reading.';
};
document.addEventListener('visibilitychange',schedule);
refresh();
