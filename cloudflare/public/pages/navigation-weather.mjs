import {api} from './common.mjs';
import {localForecast} from './voice-guidance.mjs';

// Share one request between live conversation and explicit weather commands.
export function navigationWeather(getUnits=()=>'imperial'){
 let area=null, cached=null, pending=null, retryAt=0;
 function clear(){
  pending?.controller.abort();
  pending=null;
  cached=null;
  area=null;
  retryAt=0;
 }
 function locate([longitude,latitude]){
  const key=JSON.stringify({latitude:Math.round(latitude*20)/20,longitude:Math.round(longitude*20)/20});
  if(key===area)return false;
  clear();
  area=key;
  return true;
 }
 function read(){
  if(!area)return Promise.resolve('Local weather unavailable.');
  if(pending)return pending.promise;
  if(Date.now()<retryAt)return Promise.resolve(localForecast(cached,getUnits()));
  const request={controller:new AbortController()};
  pending=request;
  request.promise=api('/api/route/voice/weather',{method:'POST',body:area,signal:request.controller.signal})
   .catch(()=>null).then(result=>{
    if(pending!==request)return null;
    pending=null;
    cached=result;
    retryAt=Date.now()+(result?300000:60000);
    return localForecast(result,getUnits());
   });
  return request.promise;
 }
 return {locate,read,clear};
}
