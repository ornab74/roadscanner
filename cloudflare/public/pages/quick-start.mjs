import {api,byId} from './common.mjs';

const steps = [
  {
    title:'Choose a route or a scene',
    body:'Use Route to plan between two points. Use Scene scan to assess road conditions you’ve observed at one location.',
    tips:[
      'Search for an address or enter coordinates. To set a pin, tap the map or move it under the center target and confirm.',
      'For a scene, mark A where you observed the conditions. A destination name is enough for B.'
    ]
  },
  {
    title:'Check the details',
    body:'Drag pins to the actual entrances. Choose Review to check your inputs and edit any row before spending a scan.',
    tips:[
      'For a route, check Vehicle & notes and attach up to two images under Entrances & images. OpenAI receives the route, notes and imagery.',
      'For a scene, add at least one observation. More opens all condition choices. The selected model receives your location, destination and observations.'
    ]
  },
  {
    title:'Review the result',
    body:'Planning a route or scanning a scene uses one scan. Comparing four route preferences can use four. Failed free attempts count toward your daily limit.',
    tips:[
      'If a request is interrupted, choose Check pending scan to reuse the original request.',
      'Select a colored section to read its caution estimate and explanation. Gray means the score is unknown.',
      'Browse History without losing your drafts. Route and Scene scan each keep a separate draft until you reload or leave this page.'
    ]
  },
  {
    title:'Preview before traveling',
    body:'Open Guidance on a matched route. Press Play to preview it or drag the slider to a turn. Follow zooms in. GPS stays off during preview.',
    tips:[
      'Choose miles or kilometers in Guidance settings. Start guidance requests GPS access. Keep the planner visible. Turn cues pause if the signal is weak or you leave the route.',
      'Check the proposed turns, restrictions and access yourself. Follow posted signs. Stop somewhere safe before using the controls.'
    ]
  }
];

export async function quickStart() {
  const dialog = byId('quickStartDialog'), opener = byId('openQuickStart');
  if (!dialog || !opener) return;
  let index = 0, interacted = false;

  function render() {
    const step = steps[index];
    byId('quickStartTitle').textContent = step.title;
    byId('quickStartBody').textContent = step.body;
    byId('quickStartProgress').textContent = 'Step '+(index+1)+' of '+steps.length;
    byId('quickStartBar').value = index + 1;
    byId('quickStartTips').replaceChildren(...step.tips.map(text => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }));
    byId('quickStartBack').disabled = index === 0;
    byId('quickStartNext').textContent = index === steps.length - 1 ? 'Done' : 'Next';
    dialog.scrollTop = 0;
    byId('quickStartTitle').focus({preventScroll:true});
  }
  function open() {
    if (dialog.open) return;
    interacted = true;
    index = 0;
    dialog.showModal();
    render();
  }
  async function finish(action) {
    if (!dialog.open) return;
    dialog.close();
    opener.focus({preventScroll:true});
    try {
      await api('/api/onboarding',{method:'POST',body:JSON.stringify({version:1,action}),keepalive:true,signal:AbortSignal.timeout(10000)});
      opener.removeAttribute('title');
    } catch {
      opener.title = 'The guide preference could not be saved. It may appear again after signing in.';
    }
  }
  opener.onclick = open;
  byId('quickStartBack').onclick = () => { if (index > 0) {index--; render();} };
  byId('quickStartNext').onclick = () => {
    if (index === steps.length - 1) finish('complete');
    else {index++; render();}
  };
  byId('skipQuickStart').onclick = () => finish('skip');
  dialog.addEventListener('cancel',event => {event.preventDefault();finish('skip');});

  // A late onboarding response must not interrupt an active map or input session.
  const markInteraction = () => {interacted = true;};
  for (const type of ['keydown','pointerdown']) document.addEventListener(type,markInteraction,{once:true});
  try {
    const state = await api('/api/onboarding',{signal:AbortSignal.timeout(10000)});
    if (state.show_automatically === true && !interacted && !opener.closest('[hidden]')) open();
  } finally {
    for (const type of ['keydown','pointerdown']) document.removeEventListener(type,markInteraction);
  }
}
