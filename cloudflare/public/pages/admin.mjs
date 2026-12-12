import {loadAdminContent} from './admin-content-ui.mjs';
import {api,byId,bindLogout,requireSession,status} from './common.mjs';
import {date,record,action,verified,verifyIdentity} from './security-ui.mjs';
bindLogout();let offset=0,nextOffset=null,selected=null,reference=null;
const message=(m,error=false)=>status('adminMessage',m,error),protect=fn=>async()=>{try{await fn();}catch(e){message(e.message,true);}};
async function overview(privateRefresh=true){const user=await requireSession();if(!user)return;if(!user.is_admin){location.replace('/dashboard');return;}const data=await api('/api/admin/overview');byId('adminMetrics').replaceChildren(...Object.entries(data.metrics).map(([key,value])=>{const a=document.createElement('article'),label=document.createElement('span'),n=document.createElement('strong');label.textContent=key.replaceAll('_',' ');n.textContent=String(value);a.append(label,n);return a;}));byId('providerStatus').replaceChildren(...Object.entries(data.providers).map(([name,ready])=>record(name,ready?'Configured':'Not configured')),record('Route model',data.models.route??'Not set'),record('Home model',data.models.home??'Not set'),record('Payments','Disabled'));byId('securityStatus').replaceChildren(...Object.entries(data.security).map(([name,value])=>record(name.toUpperCase(),value)));if(data.admin_elevated&&privateRefresh)await loadPrivate();}
async function loadPrivate(){await loadAdminContent();const storage=await api('/api/admin/storage');byId('storageStatus').replaceChildren(record('Encrypted payloads',`${(storage.used_bytes/1048576).toFixed(2)} MiB reserved / ${(storage.max_bytes/1048576).toFixed(0)} MiB`),record('Objects',`${storage.object_count} / ${storage.max_objects}`),record('Write guard',storage.initialized?'Active':'Waiting for safe initialization')); const [data,audit]=await Promise.all([api('/api/admin/users?q='+encodeURIComponent(byId('searchEmail').value)+'&offset='+offset),api('/api/admin/audit')]);nextOffset=data.next_offset;byId('previousUsers').disabled=offset===0;byId('nextUsers').disabled=nextOffset===null;byId('usersRows').replaceChildren(...data.users.map(user=>{const tr=document.createElement('tr');for(const value of [user.email,user.plan+' · '+user.credits+' credits',user.security_keys+' security keys · '+user.api_keys+' API keys']){const td=document.createElement('td');td.textContent=value;tr.append(td);}const td=document.createElement('td');td.append(action('Manage',()=>{selected=user;reference=crypto.randomUUID();byId('actionAccount').textContent=user.email;byId('actionReason').value='';byId('actionMessage').textContent='';byId('adminActionDialog').showModal();}));tr.append(td);return tr;}));byId('auditList').replaceChildren(...audit.map(a=>record(a.action,date(a.created_at)+' · Actor '+a.actor_id.slice(0,8)+' · Target '+a.target_id.slice(0,12)+' · '+JSON.stringify(JSON.parse(a.detail)))));byId('unlockAdmin').textContent='Verify again';message('Admin access verified. Sensitive actions require verification every five minutes.');}
byId('unlockAdmin').onclick=protect(async()=>{await verifyIdentity();await loadPrivate();});byId('refreshAdmin').onclick=protect(overview);
byId('userSearch').onsubmit=event=>{event.preventDefault();offset=0;protect(()=>verified(loadPrivate))();};byId('nextUsers').onclick=protect(async()=>{if(nextOffset!==null){offset=nextOffset;await verified(loadPrivate);}});byId('previousUsers').onclick=protect(async()=>{offset=Math.max(0,offset-25);await verified(loadPrivate);});
byId('adminAction').onchange=()=>{byId('grantAmountLabel').hidden=byId('adminAction').value!=='grant_credits';reference=crypto.randomUUID();};byId('cancelAction').onclick=()=>byId('adminActionDialog').close();
byId('adminActionForm').onsubmit=async event=>{event.preventDefault();const b=byId('applyAction');b.disabled=true;try{const action=byId('adminAction').value;await verified(()=>api('/api/admin/actions',{method:'POST',body:JSON.stringify({action,user_id:selected.id,reason:byId('actionReason').value,amount:Number(byId('grantAmount').value),reference})}));byId('adminActionDialog').close();message('Support action recorded.');await overview();await loadPrivate();}catch(e){byId('actionMessage').textContent=e.message;}finally{b.disabled=false;}};
overview().catch(e=>message(e.message,true));

document.addEventListener('qrs-admin-content-changed',()=>overview(false).catch(e=>message(e.message,true)));

byId('runPalette').onclick=async event=>{
 const button=event.currentTarget;
 button.disabled=true;
 const output=byId('paletteStatus');
 output.textContent='Checking access and running the private test…';
 try{
  const result=await verified(()=>api('/api/admin/palette-test',{method:'POST',body:'{}'}));
  if(!result?.ok||!result.replayRejected)throw Error();
  output.textContent='Passed. The test job decrypted and the duplicate claim was rejected.';
 }catch(error){
  output.textContent=error?.status===429?'Test limit reached. Try again in five minutes.':'Test incomplete. Verify admin access and try again.';
 }finally{button.disabled=false;}
};
