import test from 'node:test';
import assert from 'node:assert/strict';
import {distance,prepareRoute,progress,distanceText,timeText,maneuverKind,speedText,accuracyText} from '../cloudflare/public/pages/route-progress.mjs';
test('unit changes convert the same fix and keep useful precision near a turn',()=>{
 assert.equal(distanceText(1609.344,'metric'),'1.6 km');
 assert.equal(distanceText(230,'metric'),'230 m');
 assert.equal(distanceText(230),'755 ft');
 assert.equal(distanceText(999.8,'metric'),'1.0 km');
 assert.equal(distanceText(12043,'metric'),'12 km');
 assert.equal(distanceText(null),'—');
 assert.equal(speedText(7),'16 mph');
 assert.equal(speedText(7,'metric'),'25 km/h');
 assert.equal(speedText(null,'metric'),'—');
 assert.equal(accuracyText(6),'20 ft');
 assert.equal(accuracyText(6.1,'metric'),'7 m');
 assert.equal(timeText(3600),'1 hr');
 assert.equal(timeText(3930),'1 hr 6 min');
});
test('maneuver signs follow the first explicit action and leave uncertain directions neutral',()=>{
 for (const [text, kind] of [
  ['Turn slightly right onto Roundabout Street.', 'right'],
  ['Keep left, then turn right.', 'left'],
  ['Bear right toward the entrance', 'right'],
  ['Make a U-turn at the lights.', 'uturn'],
  ['At the roundabout, take the second exit.', 'roundabout'],
  ['Continue straight then turn left.', 'straight'],
  ['Approach the destination and confirm its entrance', 'arrival'],
  ['Do not turn left', 'route'], ['Avoid a U-turn', 'route'],
  ['Head east on Left Bank Drive, then turn right', 'route'],
  ['Follow Entrance Road', 'route'], ['Watch for a roundabout', 'route'],
  ['Check local signs.', 'route'], [null, 'route']
 ]) assert.equal(maneuverKind(text), kind, text);
});
const segments=[{instruction:'Continue east',street:'A',geometry:{coordinates:[[0,0],[.001,0]]}},{instruction:'Turn left and continue north',street:'B',geometry:{coordinates:[[.001,0],[.001,.001]]}}];
test('GPS progress identifies the current section, next turn and distance along the proposal',()=>{
 const route=prepareRoute(segments),p=progress(route,[.0005,0]);assert.equal(p.index,0);assert.match(p.next,/Turn left/);assert.ok(p.beforeTurn>50&&p.beforeTurn<60);assert.ok(p.remaining>160&&p.remaining<170);
 const after=progress(route,[.001,.0005]);assert.equal(after.index,1);assert.equal(after.last,true);assert.ok(after.remaining>50&&after.remaining<60);
});
test('GPS projection exposes off-route fixes and constrains implausible progress jumps',()=>{
 const route=prepareRoute(segments),p=progress(route,[.02,.02]);assert.ok(p.offRoute>1000);const constrained=progress(route,[.001,.001],0,40);assert.equal(constrained,null);assert.ok(distance([0,0],[.001,0])>110);
 assert.match(distanceText(1609.344),/1.0 mi/);assert.match(distanceText(30),/ft/);assert.equal(timeText(90),'2 min');assert.equal(timeText(NaN),'—');
});
