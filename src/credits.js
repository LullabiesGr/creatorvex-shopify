// All mutations use a server-controlled transaction. Never trust client prices or balances.
export const WELCOME_CREDITS=10;
export const CREDIT_VALUE_CENTS=20;
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
export function generationCredits(amount){
 if(!Number.isSafeInteger(amount)||amount<1||amount>10000)throw fail(400,"Invalid credit charge.");
 return amount;
}
export async function ensureAccount(c,shop,profile){
 if(!/^gid:\/\/shopify\/Shop\/\d+$/.test(profile?.id||"")||profile.myshopifyDomain!==shop)throw fail(403,"Shop identity could not be confirmed.");
 const existing=await c.query("select shop from creatorvex.shop_accounts where shopify_id=$1",[profile.id]);
 if(existing.rows[0]&&existing.rows[0].shop!==shop)throw fail(409,"Store domain changed. Contact support to recover your credits.");
 const args=[shop,profile.id,profile.name||null,profile.email||null];
 const created=await c.query("insert into creatorvex.shop_accounts(shop,shopify_id,store_name,email,credits) values($1,$2,$3,$4,$5) on conflict(shop) do nothing returning shop",[...args,WELCOME_CREDITS]);
 if(created.rowCount)await c.query("insert into creatorvex.credit_ledger(shop,kind,delta) values($1,'welcome',$2)",[shop,WELCOME_CREDITS]);
 const {rows:[account]}=await c.query("update creatorvex.shop_accounts set store_name=$3,email=$4,last_seen_at=now(),uninstalled_at=null where shop=$1 and shopify_id=$2 returning credits",args);
 if(!account)throw fail(409,"Shop identity changed. Contact support.");
 return account.credits;
}
export async function debitCredits(c,shop,jobId,credits){
 const amount=generationCredits(credits);
 const {rows:[account]}=await c.query("update creatorvex.shop_accounts set credits=credits-$2 where shop=$1 and credits >= $2 and uninstalled_at is null returning credits",[shop,amount]);
 if(!account)throw fail(402,"Not enough credits. This video needs "+amount+" credits.");
 await c.query("insert into creatorvex.credit_ledger(shop,job_id,kind,delta) values($1,$2,'generation',$3)",[shop,jobId,-amount]);
 return account.credits;
}
export async function refundBeforeSubmission(c,shop,jobId){
 const result=await c.query("insert into creatorvex.credit_ledger(shop,job_id,kind,delta) select shop,job_id,'refund',-delta from creatorvex.credit_ledger where shop=$1 and job_id=$2 and kind='generation' on conflict do nothing returning delta",[shop,jobId]);
 if(result.rowCount)await c.query("update creatorvex.shop_accounts set credits=credits+$2 where shop=$1",[shop,result.rows[0].delta]);
 return Boolean(result.rowCount);
}
