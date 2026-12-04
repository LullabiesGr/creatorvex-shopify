export const MONTHLY_PRO_CREDITS=80;
const DAY=86400000,INTERVAL=30*DAY;
// Shopify Admin API reports the active period end, not settlement of the merchant's invoice.
// For real subscriptions currentPeriodEnd is the trial end during trial and advances by 30 days
// when billing begins. Never infer a grant from ACTIVE status alone.
export function billablePeriod(plan,now=Date.now()){
 if(plan?.available===false||!plan?.pro||plan.test!==false||!/^gid:\/\/shopify\/AppSubscription\/\d+$/.test(plan.subscriptionId||"")||!Number.isInteger(plan.trialDays)||plan.trialDays<0||typeof plan.subscriptionCreatedAt!=="string"||typeof plan.currentPeriodEnd!=="string")return null;
 const created=Date.parse(plan.subscriptionCreatedAt),end=Date.parse(plan.currentPeriodEnd),start=end-INTERVAL;
 if(!Number.isFinite(created)||!Number.isFinite(end)||end<=now||start>now||start+1000<created+plan.trialDays*DAY)return null;
 return {subscriptionId:plan.subscriptionId,start:new Date(start).toISOString(),end:new Date(end).toISOString()};
}
export function developmentPeriod(plan,now=Date.now()){
 if(plan?.available===false||!plan?.pro||plan.test!==true||!/^gid:\/\/shopify\/AppSubscription\/\d+$/.test(plan.subscriptionId||"")||typeof plan.subscriptionCreatedAt!=="string")return null;
 const created=Date.parse(plan.subscriptionCreatedAt);
 if(!Number.isFinite(created)||created>now)return null;
 const start=created+Math.floor((now-created)/INTERVAL)*INTERVAL;
 return {subscriptionId:plan.subscriptionId,start:new Date(start).toISOString(),end:new Date(start+INTERVAL).toISOString()};
}
// Caller holds the same transaction/advisory lock used by the wallet.
export async function syncMonthlyCredits(c,shop,plan){
 if(!plan||plan.available===false)return;
 if(!plan.pro){
  await c.query("update creatorvex.pro_credit_grants set revoked_at=now(),remaining=0 where shop=$1 and period_end>now() and revoked_at is null",[shop]);return;
 }
 // The subscription has already been verified against Shopify, including development-store eligibility.
 // Development grants are simulated 30-day periods from subscription creation, including the trial.
 if(typeof plan.test!=="boolean")return;
 await c.query("update creatorvex.pro_credit_grants set revoked_at=now(),remaining=0 where shop=$1 and test<>$2 and period_end>now() and revoked_at is null",[shop,plan.test]);
 const p=plan.test?developmentPeriod(plan):billablePeriod(plan);if(!p)return;
 // No catch-up grants, no overlapping grants even if the shop cancels/resubscribes.
 await c.query("insert into creatorvex.pro_credit_grants(shop,subscription_id,period_start,period_end,remaining,allocated_credits,test) select $1,$2,$3,$4,$5,$5,$6 where $3::timestamptz<=now() and $4::timestamptz>now() and not exists(select 1 from creatorvex.pro_credit_grants where shop=$1 and test=$6 and period_end>$3::timestamptz and period_start<$4::timestamptz) on conflict do nothing",[shop,p.subscriptionId,p.start,p.end,MONTHLY_PRO_CREDITS,plan.test]);
}
export async function walletBalance(c,shop,{allowMonthly=true}={}){
 const {rows:[r]}=await c.query("select a.credits as permanent_credits,coalesce(g.remaining,0)::int as monthly_credits,g.period_end from creatorvex.shop_accounts a left join lateral (select remaining,period_end from creatorvex.pro_credit_grants where shop=a.shop and period_start<=now() and period_end>now() and revoked_at is null and $2 order by period_end desc limit 1) g on true where a.shop=$1",[shop,allowMonthly]);
 if(!r)throw Object.assign(Error("Store wallet unavailable."),{statusCode:403});
 return {credits:r.permanent_credits+r.monthly_credits,permanentCredits:r.permanent_credits,monthlyCredits:r.monthly_credits,monthlyCreditsExpireAt:r.period_end||null,monthlyCreditsPerCycle:MONTHLY_PRO_CREDITS};
}
