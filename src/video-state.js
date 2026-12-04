import {refundBeforeSubmission} from "./credits.js";
export const failedVideo=status=>["failed","nsfw","canceled"].includes(status);
export const rejectedVideo=error=>[400,401,402,403,404,413,415,422,429].includes(error?.httpStatus);
// Called under the wallet transaction lock. Only a confirmed terminal state may refund.
export async function persistVideoState(c,shop,id,state,{providerId=null,initial=false}={}){
 const failed=failedVideo(state.status),message=failed?(state.error||"Video generation failed")+"; credits returned to original wallet.":state.error??null;
 const {rows:[row]}=await c.query("update creatorvex.jobs set provider_id=coalesce($1,provider_id),status=$2,video_url=$3,error=$4,updated_at=now() where id=$5 and shop=$6 and status "+(initial?"='submitting'":"in ('queued','in_progress')")+" returning id,status,video_url,error,created_at,updated_at,concept_index,model_id,duration,aspect_ratio,resolution,publish_status,publish_error",[providerId,state.status,state.video_url??null,message,id,shop]);
 if(row&&failed)await refundBeforeSubmission(c,shop,id);
 return row||null;
}
export async function recoverVideoRefunds(c,shop,id=null){
 const {rows}=await c.query("select j.id from creatorvex.jobs j where j.shop=$1 and ($2::uuid is null or j.id=$2) and j.status in ('failed','nsfw','canceled') and exists(select 1 from creatorvex.credit_ledger l where l.shop=j.shop and l.job_id=j.id and l.kind='generation') and not exists(select 1 from creatorvex.credit_ledger l where l.shop=j.shop and l.job_id=j.id and l.kind='refund') order by j.created_at limit 50",[shop,id]);
 let refunded=0;
 for(const row of rows)if(await refundBeforeSubmission(c,shop,row.id)){await c.query("update creatorvex.jobs set error=coalesce(error,'Video generation failed')||'; credits returned to original wallet.',updated_at=now() where id=$1 and shop=$2",[row.id,shop]);refunded++}
 return refunded;
}
