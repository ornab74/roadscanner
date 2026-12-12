import test from 'node:test';
import assert from 'node:assert/strict';
import {checkWindow, exercise, WINDOW} from '../cloudflare/pq-timed.mjs';
import {TIMED_SUITE} from '../cloudflare/pq-booklets.mjs';

test('both clocks must stay in the half-open window',()=>{
  checkWindow(100,10,100,10);
  checkWindow(100,10,99+WINDOW,9+WINDOW);
  for (const [wall,tick] of [[99,10],[100,9],[100+WINDOW,10],[100,10+WINDOW],[NaN,10],[100,Infinity]]) {
    assert.throws(()=>checkWindow(100,10,wall,tick),/expired/);
  }
});

test('timed exercise claims a single offer and checks duplicate rejection',async()=>{
  const calls=[];
  const result=await exercise({claim(...args){calls.push(args);return calls.length===1;}});
  assert.equal(result.suite,TIMED_SUITE);
  assert.equal(result.replayRejected,true);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],calls[1]);
  const [id,start,expires]=calls[0];
  assert.match(id,/^[0-9a-f]{64}$/);
  assert.ok(expires>start && expires<=start+WINDOW);
});
