export const MONTHLY_PRO_CREDITS=80;
const DAY=86400000,INTERVAL=30*DAY;
// The same eligibility rule is used for both modes. An ACTIVE subscription alone
// does not prove that the trial has ended or that a paid period has started.
// Shopify reports period dates, not settlement of the merchant's invoice.
function periodFromEnd(plan,end,now){
 if(plan?.available===false||!plan?.pro||!/^gid:\/\/shopify\/AppSubscription\/\d+$/.test(plan.subscriptionId||"")||!Number.isInteger(plan.trialDays)||plan.trialDays<0||typeof plan.subscriptionCreatedAt!=="string")return null;
 const created=Date.parse(plan.subscriptionCreatedAt),start=end-INTERVAL;
 if(!Number.isFinite(created)||!Number.isFinite(end)||end<=now||start>now||start+1000<created+plan.trialDays*DAY)return null;
 return {subscriptionId:plan.subscriptionId,start:new Date(start).toISOString(),end:new Date(end).toISOString()};
}
export function billablePeriod(plan,now=Date.now()){
 if(plan?.test!==false||typeof plan.currentPeriodEnd!=="string")return null;
 return periodFromEnd(plan,Date.parse(plan.currentPeriodEnd),now);
}
export function developmentPeriod(plan,now=Date.now()){
 if(plan?.test!==true||typeof plan.currentPeriodEnd!=="string")return null;
 // Shopify test subscriptions expose the first post-trial period end and do not
 // advance that date on renewal. Simulate only the missing period advancement;
 // never enable test entitlements before the same trial-end eligibility check.
 const firstEnd=Date.parse(plan.currentPeriodEnd);
 const created=Date.parse(plan.subscriptionCreatedAt);
 if(!Number.isFinite(firstEnd)||!Number.isFinite(now)||!Number.isFinite(created)||!Number.isInteger(plan.trialDays)||plan.trialDays<0||firstEnd-INTERVAL+1000<created+plan.trialDays*DAY)return null;
 const elapsed=Math.max(0,Math.floor((now-firstEnd)/INTERVAL)+1);
 return periodFromEnd(plan,firstEnd+elapsed*INTERVAL,now);
}
// Caller holds the same transaction/advisory lock used by the wallet.
export async function syncMonthlyCredits(c,shop,plan){
 if(!plan||plan.available===false)return;
 if(!plan.pro){
  await c.query("update creatorvex.pro_credit_grants set revoked_at=now(),remaining=0 where shop=$1 and period_end>now() and revoked_at is null",[shop]);return;
 }
 // The subscription has already been verified against Shopify, including Shopify-authorized staff test charges.
 // Only test period advancement is simulated; the trial and grant rules match production.
 if(typeof plan.test!=="boolean")return;
 await c.query("update creatorvex.pro_credit_grants set revoked_at=now(),remaining=0 where shop=$1 and test<>$2 and period_end>now() and revoked_at is null",[shop,plan.test]);
 const p=plan.test?developmentPeriod(plan):billablePeriod(plan);if(!p)return;
 // A new verified billing cycle can follow an explicitly cancelled subscription.
 // Never refill the same subscription's overlapping cycle, stack unrevoked grants,
 // accept a stale period, or treat an uninstall/unknown cancellation as a new live charge.
 // Test subscriptions may exercise the same reset without risking actual refunds.
 await c.query("insert into creatorvex.pro_credit_grants(shop,subscription_id,period_start,period_end,remaining,allocated_credits,test) select $1,$2,$3,$4,$5,$5,$6 where $3::timestamptz<=now() and $4::timestamptz>now() and not exists(select 1 from creatorvex.pro_credit_grants where shop=$1 and test=$6 and period_end>$3::timestamptz and period_start<$4::timestamptz and (subscription_id=$2 or revoked_at is null or period_start >= $3::timestamptz or (not $6::boolean and (non_prorated_cancelled_at is null or non_prorated_cancelled_at > $3::timestamptz + interval '1 second')))) on conflict do nothing",[shop,p.subscriptionId,p.start,p.end,MONTHLY_PRO_CREDITS,plan.test]);
}
export async function walletBalance(c,shop,{allowMonthly=true}={}){
 const {rows:[r]}=await c.query("select a.credits as permanent_credits,coalesce(g.remaining,0)::int as monthly_credits,g.period_end from creatorvex.shop_accounts a left join lateral (select remaining,period_end from creatorvex.pro_credit_grants where shop=a.shop and period_start<=now() and period_end>now() and revoked_at is null and $2 order by period_end desc limit 1) g on true where a.shop=$1",[shop,allowMonthly]);
 if(!r)throw Object.assign(Error("Store wallet unavailable."),{statusCode:403});
 return {credits:r.permanent_credits+r.monthly_credits,permanentCredits:r.permanent_credits,monthlyCredits:r.monthly_credits,monthlyCreditsExpireAt:r.period_end||null,monthlyCreditsPerCycle:MONTHLY_PRO_CREDITS};
}
