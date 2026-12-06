import test from "node:test";import assert from "node:assert/strict";
import {billablePeriod,developmentPeriod,syncMonthlyCredits,MONTHLY_PRO_CREDITS} from "../src/monthly-credits.js";
const sub={pro:true,available:true,test:false,subscriptionId:"gid://shopify/AppSubscription/1",trialDays:7,subscriptionCreatedAt:"2026-12-01T10:00:00Z",currentPeriodEnd:"2027-01-07T10:00:00Z"};
test("no monthly grant during trial, test, expired or unverified period",()=>{const now=Date.parse("2026-12-08T10:00:00Z");assert.equal(MONTHLY_PRO_CREDITS,80);assert.ok(billablePeriod(sub,now));for(const p of [{...sub,currentPeriodEnd:"2026-12-08T10:00:00Z"},{...sub,test:true},{...sub,pro:false},{...sub,available:false},{...sub,currentPeriodEnd:"2027-02-06T10:00:00Z"}])assert.equal(billablePeriod(p,now),null);assert.equal(billablePeriod(sub,now-1),null)});
test("monthly grant uses overlapping period guard and database expiry; unavailable state does not revoke",async()=>{let calls=0;const c={query:async(sql,args)=>{calls++;if(sql.startsWith("update")){assert.equal(args[1],false);return}assert.match(sql,/not exists/);assert.match(sql,/period_end>\$3/);assert.equal(args[4],80)}};const now=Date.now();await syncMonthlyCredits(c,"shop",{...sub,trialDays:0,subscriptionCreatedAt:new Date(now-86400000).toISOString(),currentPeriodEnd:new Date(now+29*86400000).toISOString()});await syncMonthlyCredits(c,"shop",{available:false,pro:false});assert.equal(calls,2)});

test("development and production follow identical trial and grant boundaries",()=>{const p={...sub,test:true};const trialEnd=Date.parse("2026-12-08T10:00:00Z");const trialLive={...sub,currentPeriodEnd:"2026-12-08T10:00:00Z"};assert.equal(developmentPeriod(p,trialEnd-1),null);assert.equal(billablePeriod(trialLive,trialEnd-1),null);assert.deepEqual(developmentPeriod(p,trialEnd),billablePeriod(sub,trialEnd));const next=trialEnd+30*86400000;assert.deepEqual(developmentPeriod(p,next),billablePeriod({...sub,currentPeriodEnd:"2027-02-06T10:00:00Z"},next));assert.equal(billablePeriod(sub,next),null);for(const invalid of [{...p,test:false},{...p,pro:false},{...p,available:false},{...p,subscriptionCreatedAt:"bad"},{...p,subscriptionId:"bad"},{...p,currentPeriodEnd:null},{...p,currentPeriodEnd:"bad"}])assert.equal(developmentPeriod(invalid,trialEnd),null);});
test("no-trial approved test and live subscriptions receive the same first period",()=>{const now=Date.parse("2026-12-01T10:01:00Z");const p={...sub,trialDays:0,currentPeriodEnd:"2026-12-31T10:00:00Z"};assert.deepEqual(developmentPeriod({...p,test:true},now),billablePeriod(p,now));});
test("test grants use an isolated mode and protect the same subscription cycle from refill",async()=>{const calls=[];const c={query:async(sql,args)=>calls.push({sql,args})};await syncMonthlyCredits(c,"shop",{...sub,test:true,trialDays:0,subscriptionCreatedAt:new Date(Date.now()-1000).toISOString(),currentPeriodEnd:new Date(Date.now()-1000+30*86400000).toISOString()});assert.equal(calls.length,2);assert.match(calls[0].sql,/test<>\$2/);assert.equal(calls[0].args[1],true);assert.match(calls[1].sql,/test=\$6 and period_end>/);assert.equal(calls[1].args[4],80);assert.equal(calls[1].args[5],true);});

test("overlap guard preserves same subscription idempotency and requires confirmed live cancellation",async()=>{
 const calls=[];const c={query:async(sql,args)=>calls.push({sql,args})};
 const now=Date.now()-2000;const plan={...sub,trialDays:0,subscriptionCreatedAt:new Date(now).toISOString(),currentPeriodEnd:new Date(now+30*86400000).toISOString()};
 await syncMonthlyCredits(c,"shop",plan);
 const sql=calls[1].sql;
 assert.match(sql,/subscription_id=\$2 or revoked_at is null/);
 assert.match(sql,/period_start >= \$3/);
 assert.match(sql,/not \$6::boolean and \(non_prorated_cancelled_at is null/);
 assert.match(sql,/on conflict do nothing/);
});
