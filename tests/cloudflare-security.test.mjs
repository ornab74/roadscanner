import test from 'node:test';
import assert from 'node:assert/strict';
import {strictJSON,validateScan,passwordHash,verifyPassword,sameSecret,hex,unhex,encryptReport,decryptReport} from '../cloudflare/security.mjs';
test('versioned password hashes require the correct independent pepper and retain legacy verification',async()=>{
 const password='a-long-test-password',salt='11'.repeat(16),pepper='p'.repeat(48);
 const legacy=await passwordHash(password,salt),modern=await passwordHash(password,salt,pepper);
 assert.match(modern,/^qrs-pbkdf2-sha256-hmac-v1\$100000\$/);
 assert.equal(await verifyPassword(password,salt,legacy,pepper),true);
 assert.equal(await verifyPassword(password,salt,modern,pepper),true);
 assert.equal(await verifyPassword(password,salt,modern,'x'.repeat(48)),false);
 assert.equal(await verifyPassword('incorrect-password',salt,modern,pepper),false);
 assert.equal(await verifyPassword(password,salt,modern.replace('100000','999999999'),pepper),false);
 await assert.rejects(verifyPassword(password,salt,modern));
});
test('strict JSON rejects nested duplicate keys, malformed tokens and excessive depth',()=>{
 assert.deepEqual(strictJSON('{"x":[true,null,{"a":1}]}'),{x:[true,null,{a:1}]});
 for(const text of ['{"x":1,"x":2}','{"a":{"x":1,"x":2}}','[1,]','{"x":1e999}','[NaN]','{','[] x','['.repeat(20)+']'.repeat(20)])assert.throws(()=>strictJSON(text));
 assert.deepEqual(strictJSON('{"\\u0061":1,"b":"escaped \\\" string"}'),{a:1,b:'escaped " string'});
 assert.throws(()=>strictJSON('{"a":1,"\\u0061":2}'));
});
test('scan validation keeps weather context and rejects invalid coordinates and fields',()=>{
 const input={latitude:40.7,longitude:-74,vehicle_type:'car',destination:'Midtown',weather:'rain',traffic:'heavy'};
 assert.equal(validateScan(input).weather,'rain');
 for(const invalid of [{...input,latitude:91},{...input,longitude:NaN},{...input,latitude:true},{...input,latitude:'40.7'},{...input,weather:'x'.repeat(97)},{...input,unexpected:true},{...input,model:'llama_local',model_selection:'openai'}])assert.throws(()=>validateScan(invalid));
});
test('password hashes are salted and comparisons reject incorrect passwords',async()=>{
 const a=await passwordHash('a-long-test-password','11'.repeat(16));
 assert.notEqual(a,await passwordHash('a-long-test-password','22'.repeat(16)));
 assert.equal(await sameSecret(a,await passwordHash('a-long-test-password','11'.repeat(16))),true);
 assert.equal(await sameSecret(a,await passwordHash('a-wrong-test-password','11'.repeat(16))),false);
 await assert.rejects(passwordHash('short','11'.repeat(16)));
});
test('R2 report encryption binds both owner and report identity and detects tampering',async()=>{
 const key='ab'.repeat(32),data={result:'private report',harm_level:'High'};
 const encoded=await encryptReport(key,'owner','report-1',data);
 assert.ok(!encoded.includes('private report'));
 assert.deepEqual(await decryptReport(key,'owner','report-1',encoded),data);
 await assert.rejects(decryptReport(key,'other-owner','report-1',encoded));
 await assert.rejects(decryptReport(key,'owner','report-2',encoded));
 const value=JSON.parse(encoded);
 assert.equal(value.v,2);
 assert.equal(value.kem.length,2176);
 assert.equal(value.sig.length,9254);
 await assert.rejects(decryptReport('cd'.repeat(32),'owner','report-1',encoded));
 for(const field of ['kem','iv','ct','sig']){
  const changed={...value,[field]:(value[field][0]==='0'?'1':'0')+value[field].slice(1)};
  await assert.rejects(decryptReport(key,'owner','report-1',JSON.stringify(changed)),/Invalid report signature/);
 }
});

test('v1 AES-GCM records remain readable',async()=>{
 const secret='ab'.repeat(32);
 const key=await crypto.subtle.importKey('raw',unhex(secret),'AES-GCM',false,['encrypt']);
 const iv=new Uint8Array(12);
 const encode=new TextEncoder();
 const ct=await crypto.subtle.encrypt({
  name:'AES-GCM',iv,additionalData:encode.encode('owner\0legacy-id'),
 },key,encode.encode('{"result":"old report"}'));
 const record=JSON.stringify({v:1,iv:hex(iv),ct:hex(ct)});
 assert.deepEqual(await decryptReport(secret,'owner','legacy-id',record),{result:'old report'});
 await assert.rejects(decryptReport(secret,'other-owner','legacy-id',record));
});
