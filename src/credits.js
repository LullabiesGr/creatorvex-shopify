// All mutations use a server-controlled transaction. Never trust client prices or balances.
export const WELCOME_CREDITS=20;
export const CREDIT_VALUE_CENTS=20;
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
export function generationCredits(amount){
 if(!Number.isSafeInteger(amount)||amount<1||amount>10000)throw fail(400,"Invalid credit charge.");
 return amount;
}
export async function ensureAccount(c,shop,profile){
 if(!/^gid:\/\/shopify\/Shop\/\d+$/.test(profile?.id||"")||profile.myshopifyDomain!==shop)throw fail(403,"Shop identity could not be confirmed.");
 const existing=await c.query("select shop,uninstalled_at from creatorvex.shop_accounts where shopify_id=$1",[profile.id]);
 if(existing.rows[0]&&existing.rows[0].shop!==shop)throw fail(409,"Store domain changed. Contact support to recover your credits.");
 const reinstalled=Boolean(existing.rows[0]?.uninstalled_at);
 const args=[shop,profile.id,profile.name||null,profile.email||null];
 const created=await c.query("insert into creatorvex.shop_accounts(shop,shopify_id,store_name,email,credits) values($1,$2,$3,$4,$5) on conflict(shop) do nothing returning shop",[...args,WELCOME_CREDITS]);
 if(created.rowCount)await c.query("insert into creatorvex.credit_ledger(shop,kind,delta) values($1,'welcome',$2)",[shop,WELCOME_CREDITS]);
 const {rows:[account]}=await c.query("update creatorvex.shop_accounts set store_name=$3,email=coalesce($4,email),last_seen_at=now(),uninstalled_at=null where shop=$1 and shopify_id=$2 returning credits",args);
 if(!account)throw fail(409,"Shop identity changed. Contact support.");
 // A Shopify reinstall is a new billing session. Never resume approval links from the removed installation.
 if(reinstalled)await c.query("update creatorvex.billing_checkouts set status='canceled',confirmation_ciphertext=null,updated_at=now() where shop=$1 and status in ('creating','pending','abandoned','unknown','active')",[shop]);
 return account.credits;
}
export async function debitCredits(c,shop,jobId,credits,{allowMonthly=true}={}){
 const amount=generationCredits(credits);
 const {rows:[grant]}=await c.query("select id,remaining from creatorvex.pro_credit_grants where shop=$1 and period_start<=now() and period_end>now() and revoked_at is null and $2 order by period_end desc limit 1 for update",[shop,allowMonthly]);
 const monthly=Math.min(amount,grant?.remaining||0),permanent=amount-monthly;
 const {rows:[account]}=await c.query("update creatorvex.shop_accounts set credits=credits-$2 where shop=$1 and credits >= $2 and uninstalled_at is null returning credits",[shop,permanent]);
 if(!account)throw fail(402,"Not enough credits. This video needs "+amount+" credits.");
 if(monthly)await c.query("update creatorvex.pro_credit_grants set remaining=remaining-$2 where id=$1 and shop=$3",[grant.id,monthly,shop]);
 await c.query("insert into creatorvex.credit_ledger(shop,job_id,kind,delta,pro_grant_id,pro_credits) values($1,$2,'generation',$3,$4,$5)",[shop,jobId,-amount,monthly?grant.id:null,monthly]);
 return account.credits+(grant?.remaining||0)-monthly;
}
export async function refundBeforeSubmission(c,shop,jobId){
 const result=await c.query("insert into creatorvex.credit_ledger(shop,job_id,kind,delta,pro_grant_id,pro_credits) select shop,job_id,'refund',-delta,pro_grant_id,pro_credits from creatorvex.credit_ledger where shop=$1 and job_id=$2 and kind='generation' on conflict do nothing returning delta,pro_grant_id,pro_credits",[shop,jobId]);
 if(result.rowCount){
  const row=result.rows[0],permanent=row.delta-row.pro_credits;
  if(permanent)await c.query("update creatorvex.shop_accounts set credits=credits+$2 where shop=$1",[shop,permanent]);
  if(row.pro_credits)await c.query("update creatorvex.pro_credit_grants set remaining=least(allocated_credits,remaining+$2) where id=$1 and shop=$3 and period_end>now() and revoked_at is null",[row.pro_grant_id,row.pro_credits,shop]);
 }
 return Boolean(result.rowCount);
}

export async function communityEarnings(db,shop){
 const {rows:[earned]}=await db.query(
  "select coalesce(sum(delta),0)::text as credits, count(*)::text as videos from creatorvex.credit_ledger where shop=$1 and kind='community_reward'",
  [shop]
 );
 return {credits:Number(earned.credits),videos:Number(earned.videos)};
}
