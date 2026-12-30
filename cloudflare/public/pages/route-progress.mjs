const R=6371000,rad=v=>v*Math.PI/180;
export function distance(a,b){const p=rad(b[1]-a[1]),l=rad(b[0]-a[0]),h=Math.sin(p/2)**2+Math.cos(rad(a[1]))*Math.cos(rad(b[1]))*Math.sin(l/2)**2;return 2*R*Math.asin(Math.min(1,Math.sqrt(h)));}
export function prepareRoute(segments){let total=0;const edges=[],sections=[];for(const [index,s] of segments.entries()){const coords=s.geometry?.coordinates??[],begin=total;for(let j=1;j<coords.length;j++){const length=distance(coords[j-1],coords[j]);if(length>.1){edges.push({a:coords[j-1],b:coords[j],begin:total,length,index});total+=length;}}sections.push({begin,end:total,instruction:s.instruction,street:s.street});}return {edges,sections,total,destination:segments.at(-1)?.geometry?.coordinates.at(-1)};}
export function progress(route,point,previous=null,maxAdvance=500){
 let best=null;
 for(const e of route.edges){const cos=Math.cos(rad(point[1])),ax=(e.a[0]-point[0])*cos,ay=e.a[1]-point[1],dx=(e.b[0]-e.a[0])*cos,dy=e.b[1]-e.a[1],t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy))),p=[e.a[0]+t*(e.b[0]-e.a[0]),e.a[1]+t*(e.b[1]-e.a[1])],along=e.begin+t*e.length;
  if(previous!==null&&(along<previous-40||along>previous+maxAdvance))continue;
  const away=distance(point,p);if(!best||away<best.offRoute)best={along,offRoute:away,index:e.index,point:p};
 }
 if(!best)return null;
 const section=route.sections[best.index],next=route.sections[best.index+1];
 return {...best,remaining:Math.max(0,route.total-best.along),beforeTurn:Math.max(0,section.end-best.along),current:section.instruction,road:section.street,next:next?.instruction??'Approach the destination and confirm its entrance',last:!next};
}
// Instructions are free text. Use only the first action and never infer a
// direction from a street name, a warning, or a later step.
export function maneuverKind(instruction) {
 const action = String(instruction ?? '').toLowerCase().trim().split(/[,.;!?]|\bthen\b/, 1)[0];
 if (/^(?:(?:at|enter|take|approach)\s+(?:the\s+)?)?roundabout\b/.test(action)) return 'roundabout';
 if (/^(?:(?:make|take|perform)\s+(?:a\s+)?)?u[ -]?turn\b/.test(action)) return 'uturn';
 const turn = action.match(/^(?:turn|bear|keep|merge|stay|go|veer|take a|make a)\s+(?:(?:slightly|sharply|slight|sharp|to the)\s+)?(left|right)\b/);
 if (turn) return turn[1];
 if (/^(?:(?:continue|go|proceed|head)\s+)?straight\b/.test(action)) return 'straight';
 if (/^(?:arrive\b|(?:approach|reach|enter)\s+(?:your |the |proposed )*(?:destination|entrance|endpoint)\b|(?:your |the )?destination\b)/.test(action)) return 'arrival';
 return 'route';
}
const longDistance = value => value < 10 ? value.toFixed(1) : Math.round(value);
export function distanceText(metres,units='imperial') {
 if (!Number.isFinite(metres)) return '—';
 const m = Math.max(0,metres);
 if (units === 'metric') return Math.round(m) < 1000 ? Math.round(m)+' m' : longDistance(m/1000)+' km';
 // Keep feet near turns. Rounding to tenths of a mile can lose 80 m.
 return m < 304.8 ? Math.round(m/.3048/5)*5+' ft' : longDistance(m/1609.344)+' mi';
}
export function accuracyText(metres,units='imperial') {
 if (!Number.isFinite(metres) || metres < 0) return '—';
 return units === 'metric' ? Math.ceil(metres)+' m' : Math.ceil(metres/.3048)+' ft';
}
export function speedText(speed,units='imperial') {
 if (!Number.isFinite(speed) || speed < 0) return '—';
 return units === 'metric' ? Math.round(speed*3.6)+' km/h' : Math.round(speed*3600/1609.344)+' mph';
}
export function timeText(seconds) {
 if (!Number.isFinite(seconds) || seconds < 0) return '—';
 if (seconds < 60) return Math.max(1,Math.round(seconds))+' sec';
 const minutes = Math.round(seconds/60);
 if (minutes < 60) return minutes+' min';
 return Math.floor(minutes/60)+' hr'+(minutes%60 ? ' '+minutes%60+' min' : '');
}
