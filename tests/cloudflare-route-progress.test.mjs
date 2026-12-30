import test from 'node:test';
import assert from 'node:assert/strict';
import {distance,prepareRoute,progress,distanceText,timeText,maneuverKind,speedText,accuracyText} from '../cloudflare/public/pages/route-progress.mjs';
import {positionAt,previewAdvance} from '../cloudflare/public/pages/route-walkthrough.mjs';
import {followingStep} from '../cloudflare/public/pages/route-cues.mjs';

test('following cue gives the length between turns, independent of the current countdown',()=>{
 const r=prepareRoute([
  {geometry:{coordinates:[[0,0],[0,.005]]}},
  {geometry:{coordinates:[[0,.005],[0,.006]]}},
  {geometry:{coordinates:[[0,.006],[.002,.006]]},instruction:'Turn right'}
 ]);
 const cue=followingStep(r,0);
 assert.ok(cue.gap>111 && cue.gap<112);
 assert.equal(cue.instruction,'Turn right');
 assert.equal(followingStep(r,1),null);
 assert.equal(followingStep(r,2),null);
});

test('walkthrough follows the ordered route at crossings, repeated vertices and an exact turn',()=>{
 const route=prepareRoute([
  {geometry:{coordinates:[[0,0],[0,0],[.001,0]]}},
  {geometry:{coordinates:[[.001,0],[0,0]]}},
  {geometry:{coordinates:[[0,0],[0,.001]]}}
 ]);
 const start=positionAt(route,-1);
 assert.deepEqual(start.point,[0,0]);
 assert.equal(start.heading,90);
 const turn=positionAt(route,route.sections[0].end);
 assert.equal(turn.index,1);
 assert.equal(turn.heading,270);
 assert.deepEqual(turn.point,[.001,0]);
 const back=positionAt(route,route.sections[1].end);
 assert.equal(back.index,2);
 assert.equal(back.heading,0);
 assert.deepEqual(back.point,start.point);
 const end=positionAt(route,route.total+100);
 assert.equal(end.remaining,0);
 assert.deepEqual(end.point,route.destination);
 assert.equal(positionAt(route,NaN),null);
 assert.equal(positionAt(prepareRoute([]),0),null);
});

test('walkthrough spends time on a short connector and stops exactly at the end',()=>{
 const route=prepareRoute([
  {geometry:{coordinates:[[0,0],[0,.00001]]}},
  {geometry:{coordinates:[[0,.00001],[0,.08]]}}
 ]);
 const turn=route.sections[0].end;
 assert.equal(previewAdvance(route,0,2),turn/2);
 assert.equal(previewAdvance(route,0,50),turn);
 assert.ok(previewAdvance(route,turn,6)>route.total*.49);
 assert.equal(previewAdvance(route,turn,20),route.total);
 assert.equal(previewAdvance(route,route.total,2),route.total);
 assert.equal(previewAdvance(route,turn,NaN),turn);
});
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
