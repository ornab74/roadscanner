export async function beginBillableWork(env,requestID,startedAt){
 const result=await env.DB.prepare("UPDATE api_requests SET billable_started_at=?,updated_at=? WHERE id=? AND status='reserved' AND billable_started_at IS NULL").bind(startedAt,startedAt,requestID).run();
 if(result.meta.changes!==1)throw new Error('reservation_expired');
}
