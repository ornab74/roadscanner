import test from 'node:test';
import assert from 'node:assert/strict';
import {navigationDisplay} from '../cloudflare/public/pages/navigation-display.mjs';

test('screen wake requests cannot outlive guidance', async t=>{
 const elements={gpsWake:{checked:true,parentElement:{}},gpsFloat:{},gpsCompact:{},gpsDisplayNote:{}};
 const pending=[];
 const globals={
  document:{getElementById:id=>elements[id]},
  window:{},
  navigator:{wakeLock:{request:type=>{
   assert.equal(type,'screen');
   return new Promise(resolve=>pending.push(resolve));
  }}}
 };
 for(const [name,value] of Object.entries(globals)){
  const original=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{configurable:true,value});
  t.after(()=>original?Object.defineProperty(globalThis,name,original):delete globalThis[name]);
 }
 const display=navigationDisplay({});
 assert.equal(elements.gpsFloat.hidden,true);
 let released=0;
 const sentinel=()=>({release:async()=>{released++},addEventListener(){}});
 display.start();
 display.stop();
 display.start();
 pending[1](sentinel());
 pending[0](sentinel());
 await Promise.resolve();
 assert.equal(released,1);
 elements.gpsWake.checked=false;
 elements.gpsWake.onchange();
 assert.equal(released,2);
 display.stop();
 assert.equal(released,2);
});
