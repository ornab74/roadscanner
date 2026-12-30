import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCoordinates,scenePayload,caution,coverageText,notesForRequest} from '../cloudflare/public/pages/planner-data.mjs';
import {validateScan} from '../cloudflare/security.mjs';
import {observationChange} from '../cloudflare/public/pages/scene-fields.mjs';
import {filterSections,sectionProfile} from '../cloudflare/public/pages/planner-sections.mjs';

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
