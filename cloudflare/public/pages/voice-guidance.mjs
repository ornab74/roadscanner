import {distanceText, prepareRoute} from './route-progress.mjs';

// Pure functions shared by the Worker and browser. Distances in metres, speed in m/s.
export function guidanceStage(metres, speed) {
  if (metres < 25) return 3;
  if (metres < Math.max(100, speed * 8)) return 2;
  if (metres < Math.max(400, speed * 25)) return 1;
  return 0;
}

function spokenDistance(metres) {
  return distanceText(metres).replace('1.0 mi', 'one mile').replace(/ mi$/, ' miles').replace(' ft', ' feet');
}

export function advancedText(cue, segments) {
  if (cue.cue === 'preview') return 'In half a mile, turn right onto Oak Street. Then, in 300 feet, turn left onto Pine Avenue. That was a sample of advanced guidance.';
  if (cue.cue === 'arrival') return 'You’re near the mapped destination. Check the address and confirm the entrance before continuing.';
  const route = prepareRoute(segments);
  if (cue.cue === 'summary') {
    return ['Proposed route.', route.total ? 'About ' + spokenDistance(route.total) + ' in total.' : '',
      segments[0].instruction, segments[1] ? 'Next, ' + segments[1].instruction : '',
      'Check signs and local restrictions before following this route.'].filter(Boolean).join(' ').slice(0,1200);
  }
  const index = cue.cue === 'approach' ? segments.length : cue.section_index;
  const current = route.sections[index - 1];
  const next = route.sections[index];
  const metres = cue.distance_m;
  if (!next) return metres < 25 ? 'The mapped endpoint is close. Check the entrance.' :
    'About ' + spokenDistance(metres) + ' to the proposed destination. Check the address and entrance.';
  if (metres < 25) return ('Proposed turn ahead. ' + next.instruction).slice(0,600);
  const parts = ['In ' + spokenDistance(metres) + ', ' + next.instruction];
  if (metres >= 250 && current?.street) parts.unshift('On ' + current.street + '.');
  const following = route.sections[index + 1];
  const gap = next.end - next.begin;
  if (metres >= 150 && following && gap >= 5 && gap <= 200) {
    parts.push('Then, after ' + spokenDistance(gap) + ', ' + following.instruction);
  } else if (metres >= 400 && next.street && gap >= 500) {
    parts.push('The next stretch on ' + next.street + ' is about ' + spokenDistance(gap) + '.');
  }
  return parts.join(' ').slice(0,600);
}

export function voiceCommand(transcript) {
  const words = transcript.trim().toLowerCase().replace(/[?.!]$/, '');
  if (/\b(weather|forecast|raining|rain|wind|temperature)\b/.test(words)) return 'weather';
  if (/\b(risk|score|caution|how risky|section risk)\b/.test(words)) return 'risk';
  if (/^(where (do i|should i|do we) go next|what is my next turn|what is next)$/.test(words)) return 'repeat';
  if (['repeat','repeat next step','next turn','what’s next',"what's next"].includes(words)) return 'repeat';
  if (['trip status','how far','how far is left','status'].includes(words)) return 'status';
  if (['overview','route overview'].includes(words)) return 'overview';
  if (['mute','mute voice'].includes(words)) return 'mute';
  return null;
}

export function tripStatus(progress, speed) {
  const minutes = speed >= 1.5 ? Math.round(progress.remaining / speed / 60) : null;
  const duration = minutes === null ? '' : minutes < 1 ? ' Less than a minute at this pace.' :
    ' About ' + minutes + (minutes === 1 ? ' minute' : ' minutes') + ' at this pace.';
  return (progress.road ? 'On ' + progress.road + '. ' : '') +
    spokenDistance(progress.remaining) + ' left on the proposed route.' + duration;
}

export function sectionRisk(section,index,count) {
  const score=section?.risk_score;
  const label='Section '+(index+1)+' of '+count+'. ';
  if(!Number.isInteger(score)||score<0||score>100)return label+'No risk score is available for this section.';
  const reason=String(section.risk_reason??'').trim().slice(0,160);
  return label+'The saved route estimates risk at '+score+' out of 100.'+(reason?' '+reason:'');
}

export function localForecast(weather) {
  if(!weather || !(Math.abs(Date.now()-Date.parse(weather.valid_at))<=90*60000))return 'Local weather unavailable.';
  const temperature=Math.round(weather.temperature_c*1.8+32);
  const wind=Math.round(weather.wind_speed_ms*2.23694);
  const hours=weather.precipitation_period_hours;
  const conditions=weather.conditions.replace(/ (day|night|polartwilight)$/,'').replace('partlycloudy','partly cloudy').replace('clearsky','clear sky');
  return 'MET Norway forecast near you: '+conditions+', '+temperature+' degrees Fahrenheit, wind '+wind+
    ' miles per hour. '+weather.precipitation_mm+' millimeters of precipitation forecast over the next '+(hours===1?'hour.':'six hours.');
}
