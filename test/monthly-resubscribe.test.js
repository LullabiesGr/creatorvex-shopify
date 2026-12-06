import test from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {syncMonthlyCredits,walletBalance} from "../src/monthly-credits.js";
const DAY=86400000;
test("real SQL: resubscribe grants exactly 80 for a new eligible cycle, not refresh or uninstall",async()=>{
 const c=new PGlite();
 try{
 await c.exec("create schema creatorvex; create table creatorvex.shop_accounts(shop text primary key, credits integer not null); create table creatorvex.pro_credit_grants(shop text not null, subscription_id text not null, period_start timestamptz not null, period_end timestamptz not null, remaining integer not null, allocated_credits integer not null, test boolean not null, revoked_at timestamptz, non_prorated_cancelled_at timestamptz, unique(shop,subscription_id,period_end));");
 const now=Date.now(),first=now-2*DAY,second=now-DAY;
 const p=(n,start,test=false)=>({pro:true,available:true,test,subscriptionId:"gid://shopify/AppSubscription/"+n,trialDays:0,subscriptionCreatedAt:new Date(start).toISOString(),currentPeriodEnd:new Date(start+30*DAY).toISOString()});
 const balance=async shop=>(await walletBalance(c,shop)).monthlyCredits;
 for(const shop of ["live","uninstall","test"]){await c.query("insert into creatorvex.shop_accounts values($1,20)",[shop]);await syncMonthlyCredits(c,shop,p(1,first,shop==="test"));assert.equal(await balance(shop),80);await c.query("update creatorvex.pro_credit_grants set remaining=7 where shop=$1",[shop]);await syncMonthlyCredits(c,shop,p(1,first,shop==="test"));assert.equal(await balance(shop),7);await syncMonthlyCredits(c,shop,{pro:false,available:true});assert.equal(await balance(shop),0);}
 await c.query("update creatorvex.pro_credit_grants set non_prorated_cancelled_at=$1 where shop='live'",[new Date(first+3600000).toISOString()]);
 await syncMonthlyCredits(c,"live",p(2,second));assert.equal(await balance("live"),80);
 await c.query("update creatorvex.pro_credit_grants set remaining=15 where shop='live' and subscription_id='gid://shopify/AppSubscription/2'");
 await syncMonthlyCredits(c,"live",p(2,second));assert.equal(await balance("live"),15);
 await syncMonthlyCredits(c,"live",p(1,first));assert.equal(await balance("live"),15);
 await syncMonthlyCredits(c,"uninstall",p(2,second));assert.equal(await balance("uninstall"),0);
 await syncMonthlyCredits(c,"test",p(2,second,true));assert.equal(await balance("test"),80);
 assert.equal((await walletBalance(c,"live")).permanentCredits,20);
 assert.equal((await c.query("select count(*)::int as n from creatorvex.pro_credit_grants where shop='live'")).rows[0].n,2);
 }finally{await c.close()}
});
