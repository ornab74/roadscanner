import {hasSecurityKeys,beginPasswordFactor,passwordFactor,cancelPasswordFactor,issuePasskeySession,clearPendingCookie,factorPolicySQL} from './login-factor.mjs';
export {issuePasskeySession} from './login-factor.mjs';
import {reportStorageStatus} from './report-storage.mjs';
import {validateScopes} from './api-contract.mjs';
import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {cookieValue,hmac,sha256,passwordHash,verifyPassword,sameSecret,randomToken,readJSON} from './security.mjs';
const now=()=>Math.floor(Date.now()/1000),json=(v,s=200,h={})=>Response.json(v,{status:s,headers:{'Cache-Control':'no-store',...h}});
const fail=(m,s)=>{throw Object.assign(new Error(m),{status:s});};
const q=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);
const audit=(env,p,action,target,detail={})=>q(env,'INSERT INTO security_audit VALUES (?,?,?,?,?,?)',crypto.randomUUID(),p.user_id,action,target,JSON.stringify(detail),now());
const currentAdminSQL=`EXISTS(SELECT 1 FROM sessions s JOIN user_roles r ON r.user_id=s.user_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND s.elevated_until>? AND ${factorPolicySQL()} AND r.role='admin')`;
const adminActionAuditSQL="EXISTS(SELECT 1 FROM security_audit WHERE id=? AND actor_id=? AND action=? AND target_id=?)";
const bytes64=bytes=>btoa(String.fromCharCode(...bytes));
const from64=value=>Uint8Array.from(atob(value),x=>x.charCodeAt(0));
function label(value,fallback){const s=value??fallback;if(typeof s!=='string'||!s.trim()||s.length>60||/[\x00-\x1f\x7f]/.test(s))fail('invalid_name',400);return s.trim();}
export async function isAdmin(env,id){return !!await q(env,"SELECT user_id FROM user_roles WHERE user_id=? AND role='admin'",id).first();}
export async function requireElevated(env,p){if(!p.session_hash)fail('login_required',401);const r=await q(env,`SELECT s.elevated_until,c.password_hash,c.password_salt FROM sessions s JOIN user_credentials c ON c.user_id=s.user_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND ${factorPolicySQL()}`,p.session_hash,p.user_id,now()).first();if(!r||r.elevated_until<=now())fail('reauthentication_required',403);return r;}
export async function securityRoutes(request,env,{principal,limit}){
 const url=new URL(request.url),path=url.pathname,method=request.method;
 if(!path.startsWith('/api/security/')&&!path.startsWith('/api/admin/')&&!path.startsWith('/auth/passkey/')&&path!=='/api/keys'&&!path.startsWith('/api/keys/'))return null;
 const auth=path.startsWith('/auth/passkey/');
 const p=auth?null:await principal(request,env);
 if(!auth&&!p.session_hash)fail('login_required',401);
 const ip=await hmac(env.QRS_API_KEY_PEPPER,request.headers.get('CF-Connecting-IP')??'local');
 if(method!=='GET')await limit(env,'security:'+(p?.user_id??ip),30,300);
 const binding=auth?await sha256(cookieValue(request,'__Host-qrs_preview')??''):p.session_hash;
 const rpID=url.hostname,origin=url.origin;
 async function challenge(purpose){const data=await readJSON(request,32768);if(typeof data.challenge_id!=='string'||!data.response||typeof data.response!=='object')fail('invalid_credential',400);const row=await q(env,'DELETE FROM security_challenges WHERE id=? AND binding=? AND purpose=? AND expires_at>? RETURNING *',data.challenge_id,binding,purpose,now()).first();if(!row||p&&row.user_id!==p.user_id)fail('invalid_challenge',400);return {data,row};}
 async function saveChallenge(options,purpose,name=null,intent=null){const id=crypto.randomUUID();await q(env,'INSERT INTO security_challenges(id,user_id,binding,purpose,challenge,name,expires_at,login_intent_hash) VALUES (?,?,?,?,?,?,?,?)',id,intent?.user_id??p?.user_id??null,binding,purpose,options.challenge,name,now()+120,intent?.token_hash??null).run();return json({challenge_id:id,options});}
 if(path==='/auth/passkey/cancel'&&method==='POST')return cancelPasswordFactor(request,env);
 if(path==='/api/security/reauth'&&method==='POST'){
  await limit(env,'reauth:'+p.user_id,5,300);const data=await readJSON(request,2048),c=await q(env,'SELECT password_hash,password_salt FROM user_credentials WHERE user_id=?',p.user_id).first();let hash;
  if(!env.QRS_PASSWORD_PEPPER)fail('password_service_unavailable',503);
  try{hash=await verifyPassword(data.password,c.password_salt,c.password_hash,env.QRS_PASSWORD_PEPPER);}catch{fail('invalid_credentials',401);}
  if(!hash)fail('invalid_credentials',401);
  if(await hasSecurityKeys(env,p.user_id))return beginPasswordFactor(request,env,p.user_id,c,p.session_hash);
  const elevated=await q(env,'UPDATE sessions SET elevated_until=? WHERE token_hash=? AND user_id=? AND expires_at>? AND EXISTS (SELECT 1 FROM user_credentials WHERE user_id=? AND password_hash=? AND password_salt=?) AND NOT EXISTS(SELECT 1 FROM security_keys WHERE user_id=?)',now()+300,p.session_hash,p.user_id,now(),p.user_id,c.password_hash,c.password_salt,p.user_id).run();if(elevated.meta.changes!==1)fail('invalid_credentials',401);
  await audit(env,p,'session.reauthenticated',p.user_id).run();return json({elevated_until:now()+300});
 }
 if(path==='/api/security/keys'&&method==='GET')return json((await q(env,'SELECT id,name,created_at,last_used_at,backed_up FROM security_keys WHERE user_id=? ORDER BY created_at DESC',p.user_id).all()).results);
 if(path==='/api/security/keys/options'&&method==='POST'){
  await requireElevated(env,p);const data=await readJSON(request,1024),keys=(await q(env,'SELECT id,transports FROM security_keys WHERE user_id=?',p.user_id).all()).results;if(keys.length>=10)fail('security_key_limit',409);
  const options=await generateRegistrationOptions({rpName:'QRoadScan',rpID,userID:new TextEncoder().encode(p.user_id),userName:p.email,attestationType:'none',excludeCredentials:keys.map(k=>({id:k.id,transports:JSON.parse(k.transports)})),authenticatorSelection:{residentKey:'required',userVerification:'required'},supportedAlgorithmIDs:[-7,-257],timeout:120000});
  return saveChallenge(options,'register',label(data.name,'Security key'));
 }
 if(path==='/api/security/keys/verify'&&method==='POST'){
  await requireElevated(env,p);const {data,row}=await challenge('register');let result;try{result=await verifyRegistrationResponse({response:data.response,expectedChallenge:row.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});}catch{fail('credential_verification_failed',400);}
  if(!result.verified||!result.registrationInfo)fail('credential_verification_failed',400);const info=result.registrationInfo,k=info.credential;
  const inserted=await env.DB.batch([q(env,`INSERT INTO security_keys SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>unixepoch() AND s.elevated_until>unixepoch() AND ${factorPolicySQL()}) RETURNING id`,k.id,p.user_id,row.name,bytes64(k.publicKey),k.counter,JSON.stringify(k.transports??[]),info.credentialBackedUp?1:0,now(),null,p.session_hash,p.user_id),q(env,"INSERT INTO security_audit SELECT ?,?,'security_key.enrolled',?,'{}',? WHERE EXISTS(SELECT 1 FROM security_keys WHERE id=? AND user_id=?)",crypto.randomUUID(),p.user_id,k.id,now(),k.id,p.user_id)]);if(!inserted[0].results.length)fail('reauthentication_required',403);return json({enrolled:true,mfa_required:true,sessions_revoked:true},201);
 }
 if(path.startsWith('/api/security/keys/')&&method==='DELETE'){
  await requireElevated(env,p);const id=decodeURIComponent(path.slice('/api/security/keys/'.length));if(!await q(env,'SELECT id FROM security_keys WHERE id=? AND user_id=?',id,p.user_id).first())fail('key_not_found',404);
  const removed=await env.DB.batch([q(env,`DELETE FROM security_keys WHERE id=? AND user_id=? AND EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>unixepoch() AND s.elevated_until>unixepoch() AND ${factorPolicySQL()}) RETURNING id`,id,p.user_id,p.session_hash,p.user_id),audit(env,p,'security_key.removed',id)]);if(!removed[0].results.length)fail('reauthentication_required',403);return json({removed:true,sessions_revoked:true});
 }
 if(path==='/auth/passkey/options'&&method==='POST'){
  const intent=await passwordFactor(request,env);await limit(env,'mfa-options:'+intent.token_hash,10,300);
  const keys=(await q(env,'SELECT id,transports FROM security_keys WHERE user_id=?',intent.user_id).all()).results;
  return saveChallenge(await generateAuthenticationOptions({rpID,userVerification:'required',timeout:120000,allowCredentials:keys.map(k=>({id:k.id,transports:JSON.parse(k.transports)}))}),'authenticate',null,intent);
 }
 if(path==='/auth/passkey/verify'&&method==='POST'){
  const intent=await passwordFactor(request,env);await limit(env,'mfa-verify:'+intent.token_hash,5,300);
  const {data,row}=await challenge('authenticate');if(row.login_intent_hash!==intent.token_hash||row.user_id!==intent.user_id)fail('invalid_challenge',400);
  const key=await q(env,'SELECT * FROM security_keys WHERE id=? AND user_id=?',data.response.id??'',intent.user_id).first();if(!key)fail('credential_verification_failed',400);
  let result;try{result=await verifyAuthenticationResponse({response:data.response,expectedChallenge:row.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,credential:{id:key.id,publicKey:from64(key.public_key),counter:key.counter,transports:JSON.parse(key.transports)}});}catch{fail('credential_verification_failed',400);}
  if(!result.verified)fail('credential_verification_failed',400);const token=randomToken();
  await issuePasskeySession(env,key,result.authenticationInfo.newCounter,token,intent);
  const headers=new Headers({'Cache-Control':'no-store'});headers.append('Set-Cookie',`__Host-qrs_session=${token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`);headers.append('Set-Cookie',clearPendingCookie);
  return Response.json({authenticated:true,mfa_verified:true},{headers});
 }
 if(path==='/api/security/sessions'&&method==='GET')return json((await q(env,'SELECT token_hash,created_at,expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY expires_at DESC',p.user_id,now()).all()).results.map(s=>({id:s.token_hash,current:s.token_hash===p.session_hash,created_at:s.created_at,expires_at:s.expires_at})));
 if(path==='/api/security/sessions/revoke-others'&&method==='POST'){
  await requireElevated(env,p);await env.DB.batch([q(env,'DELETE FROM sessions WHERE user_id=? AND token_hash!=?',p.user_id,p.session_hash),audit(env,p,'session.revoked_others',p.user_id)]);return json({revoked:true});
 }
 if(path==='/api/admin/palette-test'&&method==='POST'){
  if(!await isAdmin(env,p.user_id))fail('admin_required',403);
  await requireElevated(env,p);
  const data=await readJSON(request,64);
  if(!data||Array.isArray(data)||typeof data!=='object'||Object.keys(data).length)fail('invalid_request',400);
  if(!env.PALETTE_PQ)fail('palette_unavailable',503);
  await limit(env,'palette-test:global',3,300);
  await audit(env,p,'palette.self_test',p.user_id).run();
  try{
   const result=await env.PALETTE_PQ.fetch('https://palette.internal/self-test',{
    method:'POST',signal:AbortSignal.timeout(45000)
   });
   if(result.ok){
    const check=await result.json();
    if(check.ok===true&&check.replayRejected===true&&check.records===1&&
       check.suite==='QRS-Palette-Worker-v2/ML-KEM-1024+P384/HKDF-SHA-512/AES-256-GCM/ML-DSA-87+SLH-DSA-SHA2-256s')
      return json({ok:true,replayRejected:true});
   }
  }catch{ /* Keep internal diagnostics out of the browser. */ }
  fail('palette_test_failed',503);
 }
 if(path==='/api/admin/storage'&&method==='GET'){if(!await isAdmin(env,p.user_id))fail('admin_required',403);await requireElevated(env,p);return json(await reportStorageStatus(env));}
 if(path==='/api/security/activity'&&method==='GET')return json((await q(env,'SELECT action,created_at FROM security_audit WHERE actor_id=? ORDER BY created_at DESC LIMIT 30',p.user_id).all()).results);
 if(path==='/api/keys'&&method==='GET')return json((await q(env,"SELECT id,name,scopes,created_at,expires_at,last_used_at,revoked_at FROM api_keys WHERE user_id=? AND id NOT LIKE 'web:%' ORDER BY created_at DESC LIMIT 100",p.user_id).all()).results);
 if(path==='/api/keys'&&method==='POST'){
  const authorization=await requireElevated(env,p),data=await readJSON(request,2048),name=label(data.name,'API key'),scopes=validateScopes(data.scopes),days=data.expires_in_days??90;if(!Number.isInteger(days)||days<1||days>365)fail('invalid_expiry',400);
  if((await q(env,"SELECT COUNT(*) AS n FROM api_keys WHERE user_id=? AND id NOT LIKE 'web:%' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)",p.user_id,now()).first()).n>=20)fail('api_key_limit',409);
  const token='qrs_live_'+randomToken().slice(0,10)+'_'+randomToken(),id=crypto.randomUUID(),created=now(),expires=created+days*86400,detail=JSON.stringify({name,days,scopes});const issued=await env.DB.batch([q(env,`INSERT INTO api_keys(id,user_id,key_hash,created_at,name,expires_at,scopes) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions s JOIN user_credentials c ON c.user_id=s.user_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>unixepoch() AND s.elevated_until>unixepoch() AND ${factorPolicySQL()} AND c.password_hash=? AND c.password_salt=?) RETURNING id`,id,p.user_id,await hmac(env.QRS_API_KEY_PEPPER,token),created,name,expires,JSON.stringify(scopes),p.session_hash,p.user_id,authorization.password_hash,authorization.password_salt),q(env,"INSERT INTO security_audit SELECT ?,?,'api_key.created',?,?,? WHERE EXISTS(SELECT 1 FROM api_keys WHERE id=? AND user_id=?)",crypto.randomUUID(),p.user_id,id,detail,created,id,p.user_id)]);if(!issued[0].results.length)fail('reauthentication_required',403);return json({id,key:token,scopes,expires_at:expires},201);
 }
 if(path.startsWith('/api/keys/')&&method==='DELETE'){
  await requireElevated(env,p);const id=path.slice('/api/keys/'.length);if(!await q(env,"SELECT id FROM api_keys WHERE id=? AND user_id=? AND id NOT LIKE 'web:%'",id,p.user_id).first())fail('key_not_found',404);await env.DB.batch([q(env,'UPDATE api_keys SET revoked_at=? WHERE id=? AND user_id=?',now(),id,p.user_id),audit(env,p,'api_key.revoked',id)]);return json({revoked:true});
 }
 if(path.startsWith('/api/admin/')){
  if(!await isAdmin(env,p.user_id))fail('admin_required',403);
  if(path==='/api/admin/overview'&&method==='GET'){
   const metrics={};for(const [name,sql] of Object.entries({users:'SELECT COUNT(*) AS n FROM users',published_posts:"SELECT COUNT(*) AS n FROM blog_posts WHERE status='published'",draft_posts:"SELECT COUNT(*) AS n FROM blog_posts WHERE status='draft'",sessions:'SELECT COUNT(*) AS n FROM sessions WHERE expires_at>'+now(),security_keys:'SELECT COUNT(*) AS n FROM security_keys',completed_scans:"SELECT COUNT(*) AS n FROM api_requests WHERE status='completed' AND operation_kind!='image'",generated_images:"SELECT COUNT(*) AS n FROM api_requests WHERE status='completed' AND operation_kind='image'",active_keys:"SELECT COUNT(*) AS n FROM api_keys WHERE revoked_at IS NULL AND id NOT LIKE 'web:%' AND (expires_at IS NULL OR expires_at>"+now()+')'}))metrics[name]=(await q(env,sql).first()).n;
   return json({metrics,providers:{openai:!!env.OPENAI_API_KEY,grok:!!env.GROK_API_KEY,local:env.LOCAL_SCANNER_ENABLED==='true'&&!!env.QRS_LLAMA_API_TOKEN},models:{route:env.ROUTE_MODEL,home:env.HOME_PROVIDER==='grok'?env.GROK_HOME_MODEL:env.OPENAI_HOME_MODEL},payments_enabled:false,security:{csrf:'Signed cookie + request token + same-origin',csp:'Self-hosted scripts; no inline execution',passkeys:'WebAuthn · user verification required',reports:'AES-GCM encrypted'},admin_elevated:(await q(env,'SELECT elevated_until FROM sessions WHERE token_hash=?',p.session_hash).first()).elevated_until>now()});
  }
  await requireElevated(env,p);
  if(path==='/api/admin/users'&&method==='GET'){
   const search=(url.searchParams.get('q')??'').trim();if(search.length>100)fail('invalid_search',400);const offset=Number(url.searchParams.get('offset')??0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)fail('invalid_page',400);
   const rows=(await q(env,"SELECT u.id,u.email,u.created_at,a.plan,a.credits,(SELECT COUNT(*) FROM security_keys s WHERE s.user_id=u.id) AS security_keys,(SELECT COUNT(*) FROM api_keys k WHERE k.user_id=u.id AND k.revoked_at IS NULL AND k.id NOT LIKE 'web:%' AND (k.expires_at IS NULL OR k.expires_at>?)) AS api_keys FROM users u JOIN accounts a ON a.user_id=u.id WHERE instr(lower(u.email),lower(?))>0 ORDER BY u.created_at DESC,u.id LIMIT 25 OFFSET ?",now(),search,offset).all()).results;
   return json({users:rows,offset,next_offset:rows.length===25?offset+25:null});
  }
  if(path==='/api/admin/audit'&&method==='GET')return json((await q(env,'SELECT id,actor_id,action,target_id,detail,created_at FROM security_audit ORDER BY created_at DESC LIMIT 100').all()).results);
  if(path==='/api/admin/actions'&&method==='POST'){
   const d=await readJSON(request,2048);if(!['revoke_sessions','revoke_api_keys','grant_credits'].includes(d.action)||typeof d.user_id!=='string'||typeof d.reason!=='string'||d.reason.trim().length<5||d.reason.length>200)fail('invalid_admin_action',400);
   if(!await q(env,'SELECT id FROM users WHERE id=?',d.user_id).first())fail('user_not_found',404);
   const detail={reason:d.reason.trim()};
   if(d.action==='grant_credits'){
    if(!Number.isInteger(d.amount)||d.amount<1||d.amount>100||typeof d.reference!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(d.reference))fail('invalid_credit_grant',400);
    detail.amount=d.amount;detail.reference=d.reference;const id='admin:'+d.reference;
    const existing=await q(env,'SELECT user_id,delta FROM credit_ledger WHERE external_ref=?',id).first();if(existing){if(existing.user_id!==d.user_id||existing.delta!==d.amount)fail('idempotency_conflict',409);return json({applied:true,replayed:true});}
   }
   const action='admin.'+d.action,actionTime=now(),auditId=crypto.randomUUID();
   // D1 batches are one transaction. The guarded audit row is also a request-local
   // capability, so no support mutation can run when the final authorization fails.
   const statements=[q(env,`INSERT INTO security_audit SELECT ?,?,?,?,?,? WHERE ${currentAdminSQL} RETURNING id`,auditId,p.user_id,action,d.user_id,JSON.stringify(detail),actionTime,p.session_hash,p.user_id,actionTime,actionTime)];
   if(d.action==='grant_credits'){
    const id='admin:'+d.reference;
    statements.push(q(env,`INSERT INTO credit_ledger SELECT ?,?,?,'operator_support_grant',?,? WHERE ${currentAdminSQL} AND ${adminActionAuditSQL}`,id,d.user_id,d.amount,id,actionTime,p.session_hash,p.user_id,actionTime,actionTime,auditId,p.user_id,action,d.user_id));
   }else if(d.action==='revoke_sessions'){
    statements.push(q(env,`WITH current_admin AS MATERIALIZED (SELECT 1 FROM sessions s JOIN user_roles r ON r.user_id=s.user_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND s.elevated_until>? AND ${factorPolicySQL()} AND r.role='admin' AND ${adminActionAuditSQL}) DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM current_admin)`,p.session_hash,p.user_id,actionTime,actionTime,auditId,p.user_id,action,d.user_id,d.user_id));
   }else{
    statements.push(q(env,`UPDATE api_keys SET revoked_at=? WHERE user_id=? AND id NOT LIKE 'web:%' AND revoked_at IS NULL AND ${currentAdminSQL} AND ${adminActionAuditSQL}`,actionTime,d.user_id,p.session_hash,p.user_id,actionTime,actionTime,auditId,p.user_id,action,d.user_id));
   }
   const applied=await env.DB.batch(statements);if(applied[0].results.length!==1){if(!await isAdmin(env,p.user_id))fail('admin_required',403);await requireElevated(env,p);fail('reauthentication_required',403);}return json({applied:true});
  }
 }
 fail('not_found',404);
}
