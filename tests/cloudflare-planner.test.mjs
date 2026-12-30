import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCoordinates,scenePayload,caution,coverageText,notesForRequest} from '../cloudflare/public/pages/planner-data.mjs';
import {validateScan} from '../cloudflare/security.mjs';
import {observationChange,conditionChange} from '../cloudflare/public/pages/scene-fields.mjs';
import {inspectInputs} from '../cloudflare/public/pages/planner-inputs.mjs';
import {filterSections,sectionProfile} from '../cloudflare/public/pages/planner-sections.mjs';
import {blankDraft,hasDraft,reportDraft,linkedDraft} from '../cloudflare/public/pages/planner-drafts.mjs';
import {historyRows} from '../cloudflare/public/pages/planner-history.mjs';
import {captureOutdated} from '../cloudflare/public/pages/planner-images.mjs';

test('linked drafts use the selected mapped start, never an unaligned or estimated section',()=>{
  const defaults = {routeVehicle:'other',sceneVehicle:'Car',routeNotes:'',travelMode:'driving'};
  const points = [{label:'Origin'},{label:'Loading dock',point:{latitude:50,longitude:7}}];
  const section = {geometry_provenance:'IMPORTED',geometry:{coordinates:[[4,49],[6,50]]}};
  const result = {status:'proposal',geometry_alignment:{status:'matched'},segments:[{},section]};
  const source = {mode:'route',points,fields:{travelMode:'walking',routeNotes:'Private note'},result,index:1};
  const scene = linkedDraft(source,defaults);
  assert.deepEqual(scene.points[0].point,{latitude:49,longitude:4});
  assert.equal(scene.fields.sceneVehicle,'Pedestrian');
  assert.equal(scene.fields.routeNotes,'');
  assert.deepEqual(scene.observations,{});
  assert.notEqual(scene.points[1].point,points[1].point);
  const route = linkedDraft(scene,defaults);
  assert.equal(route.fields.travelMode,'walking');
  assert.equal(route.fields.routeVehicle,'');
  assert.deepEqual(route.points,scene.points);
  assert.equal(linkedDraft({...source,index:0},defaults),null);
  section.geometry_provenance = 'UNSUPPORTED';
  assert.equal(linkedDraft(source,defaults),null);
  section.geometry_provenance = 'IMPORTED';
  result.geometry_alignment.status = 'unmatched';
  assert.equal(linkedDraft(source,defaults),null);
});

test('condition picker accepts exact choices without deleting unrecognized observations',()=>{
  assert.deepEqual(conditionChange('traffic','Slow after the exit','Heavy'),{conflict:true,selected:false,value:'Slow after the exit'});
  assert.deepEqual(conditionChange('traffic',' light ','Light'),{selected:true,value:''});
  assert.deepEqual(conditionChange('road_type','City street','Ramp'),{selected:false,value:'Ramp'});
  assert.equal(conditionChange('weather','Unknown','Snow').value,'Snow');
  assert.equal(conditionChange('weather','Fog on bridge, Rain','Fog').value,'Fog on bridge, Rain, Fog');
  assert.equal(conditionChange('obstacles','Ice near curb\nIce','Ice').value,'Ice near curb');
  assert.throws(()=>conditionChange('traffic','Light','Fog'),/Unknown condition/);
});

test('input check handles a free-text scene destination, observations and unplaced pins independently',()=>{
  const draft = blankDraft('scene',{sceneVehicle:'Car',modelName:'Model',routeNotes:''});
  draft.points = [{label:'40.75, -73.99'},{label:'West door'}];
  draft.observations = {weather:' UNKNOWN '};
  const errors = () => inspectInputs(draft).filter(row=>row.error).map(row=>row.id);
  assert.deepEqual(errors(),['weather']);
  draft.observations.sensor_notes = 'Wet pavement.';
  assert.deepEqual(errors(),[]);
  assert.equal(inspectInputs(draft)[0].detail,'');
  draft.points[1].label = 'a'.repeat(257);
  assert.deepEqual(errors(),['endPlace']);
  draft.mode = 'route';
  draft.points = [{label:'86, 180'},{label:'West door'}];
  assert.deepEqual(errors(),['startPlace','endPlace']);
  draft.points = [{label:'40.75, -73.99'},{label:'40.750001,-73.99'}];
  assert.match(inspectInputs(draft)[1].error,/overlap/);
  draft.points[1].label = '40.751, -73.99';
  assert.deepEqual(errors(),[]);
});

test('review uses the final note budget, checks stale captures and leaves draft data unchanged',()=>{
  const draft = blankDraft('route',{travelMode:'walking',routeNotes:'x'.repeat(1170)});
  draft.points = [{label:'South gate',point:{latitude:45,longitude:0},context:'side entrance'},{label:'45.01,0'}];
  draft.images = [{caption:'Door at the west side',view:{pins:[{latitude:46,longitude:0},null]}}];
  const before = structuredClone(draft);
  const rows = inspectInputs(draft);
  assert.deepEqual(draft,before);
  assert.ok(!rows.find(row=>row.id==='routeVehicle'));
  assert.match(rows[0].detail,/45.000000, 0.000000 · side entrance/);
  assert.match(rows.find(row=>row.id==='imagePreviews').warning,/pin moved/);
  const message = rows.find(row=>row.id==='routeNotes').error;
  assert.throws(()=>notesForRequest({start:draft.points[0].context},draft.fields.routeNotes,[draft.images[0].caption]),
    error => error.message.includes(message.match(/\d+ characters/)[0]));
});

test('planner parses signed latitude, longitude and rejects out-of-map coordinates',()=>{
  assert.deepEqual(parseCoordinates('  -0.5, +.25\n'),{latitude:-.5,longitude:.25});
  assert.deepEqual(parseCoordinates('85, -180'),{latitude:85,longitude:-180});
  for (const typed of ['Seattle, WA','123 Main Street','12,34,56','1,','',',']) assert.equal(parseCoordinates(typed),null);
  for (const typed of ['85.1, -180','-86,0','0,180.1','0,-181']) assert.throws(()=>parseCoordinates(typed),/latitude/);
});
test('scene form sends only supported observations and marks blank fields as unknown',()=>{
  const point = {latitude:46.21,longitude:3.1};
  const fields = {vehicle:'Truck',model:'openai',road_type:'',weather:'  Fog ',image:'unused'};
  const scan = scenePayload(point,' Loading entrance ',fields);
  assert.deepEqual(validateScan(scan),scan);
  assert.equal(scan.weather,'Fog');
  assert.equal(scan.traffic,'unknown');
  assert.equal(scan.road_type,'unknown');
  assert.equal(scan.destination,'Loading entrance');
  assert.equal(scan.vehicle_type,'Truck');
  assert.throws(()=>scenePayload(point,' ',fields),/destination/);
  assert.throws(()=>scenePayload(point,'A',{...fields,model:''}),/model/);
  assert.throws(()=>scenePayload(point,'A',{...fields,weather:' Unknown '}),/observation/);
});
test('caution labels preserve the published cutoffs and never count unknown scores as zero',()=>{
  for (const n of [undefined,null,NaN,10.5,-1,101,'0']) assert.equal(caution(n).level,'unknown');
  for (const [score,level] of [[0,'lower'],[39,'lower'],[40,'moderate'],[74,'moderate'],[75,'elevated'],[100,'elevated']]) {
    assert.equal(caution(score).level,level);
  }
  assert.equal(coverageText(null),'Coverage unknown');
  assert.equal(coverageText({caution_coverage:.001}),'<1% scored');
  assert.equal(coverageText({caution_coverage:.9999}),'99% scored');
  assert.equal(coverageText({caution_coverage:.29}),'29% scored');
  assert.equal(coverageText({caution_coverage:1}),'100% scored');
});
test('notes, geocoding context and image captions share a single validation budget',()=>{
  const text = notesForRequest({start:'Approximate',destination:''},'  West gate  ',['Plan']);
  assert.equal(text,'start endpoint geocoding: Approximate\nWest gate\nPlan');
  assert.equal(notesForRequest({},'x'.repeat(1200),[]).length,1200);
  assert.throws(()=>notesForRequest({},'x'.repeat(1200),['Plan']),/5 characters/);
});
test('quick picks toggle exact observations without replacing typed details',()=>{
  const manual='Fog near the west gate';
  assert.deepEqual(observationChange(manual,'Fog'),{selected:false,value:manual+', Fog'});
  assert.deepEqual(observationChange(manual+', fog','Fog'),{selected:true,value:manual});
  assert.equal(observationChange('Unknown','Rain').value,'Rain');
  assert.equal(observationChange('Truck\nRoadwork','Roadwork','\n').value,'Truck');
  assert.equal(observationChange('Roadwork ahead','Roadwork','\n').value,'Roadwork ahead\nRoadwork');
});
test('section filters preserve geometry indices, unmatched distances and unknown caution',()=>{
  const {items,counts}=sectionProfile([
    {risk_score:0,distance_m:135,street:'Lake Road',instruction:'Continue on Lake Road.'},
    {risk_score:null,distance_m:0,street:'Hill Street',instruction:'Turn left.'},
    {risk_score:75,distance_m:410,street:'Lake Road',instruction:'Turn right.'},
    {risk_score:55,street:'Bayview'}
  ]);
  assert.deepEqual(counts,{lower:1,moderate:1,elevated:1,unknown:1});
  assert.equal(items[1].score,'Unscored');
  assert.equal(items[1].length,null);
  assert.deepEqual(filterSections(items,'','  LAKE  ').map(i=>i.index),[0,2]);
  assert.deepEqual(filterSections(items,'','right Lake').map(i=>i.index),[2]);
  assert.deepEqual(filterSections(items,'elevated','Lake').map(i=>i.index),[2]);
  assert.equal(filterSections(items,'lower','Turn').length,0);
  assert.equal(filterSections(items,'unknown','2')[0].index,1);
  assert.equal(filterSections(items,'','').length,4);
});

test('history uses local calendar boundaries and searches the report number without matching the date',()=>{
  const now = new Date(2026,0,1,0,10);
  const rows = [
    {report_id:210,created_at:+now/1000,operation_kind:'route'},
    {report_id:25,created_at:+new Date(2025,11,31,23,50)/1000,operation_kind:'scan'},
    {report_id:31,created_at:+new Date(2025,11,21,10,40)/1000,operation_kind:'route'}
  ];
  const ids = (query,kind='') => historyRows(rows,kind,query,now).map(r=>r.report_id);
  assert.deepEqual(ids('  tODAy  '),[210]);
  assert.deepEqual(ids('Yesterday','scan'),[25]);
  assert.deepEqual(ids('yesterday','route'),[]);
  assert.deepEqual(ids('21'),[210]);
  assert.deepEqual(ids('2025-12-21'),[31]);
  assert.deepEqual(ids('#2'),[210,25]);
  assert.deepEqual(ids('route  #2'),[210]);
  assert.deepEqual(ids('2025-12-31'),[25]);
  assert.deepEqual(ids(''),[210,25,31]);
  assert.equal(historyRows([], '', '', now).length,0);
});

test('drafts isolate notes, image references, saved geometry and vehicle choices',()=>{
  const defaults = {routeNotes:'',routeVehicle:'my-car',travelMode:'driving',routeObjective:'balanced',sceneVehicle:'Truck',sceneModel:'openai'};
  const available = {vehicles:['my-car'],models:['openai'],types:['Car','Truck','Other'],objectives:['fuel','balanced']};
  const before = blankDraft('route',defaults);
  assert.equal(hasDraft(before),false);
  before.images.push({image:'local only'});
  before.fields.routeNotes = 'Loading gate';
  assert.equal(hasDraft(before),true);
  const route = reportDraft({operation_kind:'route'},{mode:'walking',vehicle:{id:'removed'},objective:'fuel',
    start:{latitude:0,longitude:20,other:'not part of coordinates'},destination:{latitude:0,longitude:21}},defaults,available);
  assert.equal(route.fields.routeVehicle,'');
  assert.equal(route.fields.travelMode,'walking');
  assert.equal(route.fields.routeObjective,'balanced');
  assert.deepEqual(route.points[0].point,{latitude:0,longitude:20});
  assert.equal(route.fields.routeNotes,'');
  assert.deepEqual(route.images,[]);
  const scene = reportDraft({operation_kind:'scan'},{observations:{
    destination:'School',weather:'Rain',road_type:'unknown',latitude:33,longitude:-114,model:'missing',vehicle_type:'car'
  }},defaults,available);
  assert.equal(scene.fields.sceneModel,'openai');
  assert.equal(scene.fields.sceneVehicle,'Car');
  assert.equal(scene.observations.weather,'Rain');
  assert.equal(scene.observations.road_type,'');
  assert.equal(scene.points[1].label,'School');
  assert.equal(scene.points[1].point,undefined);
  assert.equal(defaults.routeVehicle,'my-car');
  assert.equal(before.fields.routeNotes,'Loading gate');
  assert.equal(before.images.length,1);
});
test('only map images with changed or removed captured pins need a warning',()=>{
  const a = {latitude:0,longitude:0}, b = {latitude:0,longitude:1};
  const items = [{image:'upload'},{image:'map',view:{pins:[a,b]}}];
  assert.equal(captureOutdated(items,[{...a},{...b}]),false);
  assert.equal(captureOutdated(items,[b,a]),true);
  assert.equal(captureOutdated(items,[a,null]),true);
  assert.equal(captureOutdated([{image:'upload'}],[b,a]),false);
  assert.equal(captureOutdated([{view:{pins:[null,b]}}],[a,b]),false);
});
