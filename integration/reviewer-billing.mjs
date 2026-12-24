import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {activeInstallationPro,activePro,billingTest,planFromSubscription,verifiedPurchase,creditPurchaseName,PRO_PLAN} from "../src/billing.js";
import {syncMonthlyCredits,walletBalance} from "../src/monthly-credits.js";
const source=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
const shop="staff-review.myshopify.com", DAY=86400000;
test("staff review checkout end-to-end handlers: forced test, approval, 80 credits, cancel, retry and one-time purchase",async()=>{
 const c=new PGlite();
 try{
 await c.exec(`create schema creatorvex;
 create table creatorvex.shop_accounts(shop text primary key, credits integer not null, uninstalled_at timestamptz);
 create table creatorvex.billing_checkouts(id uuid primary key default gen_random_uuid(),shop text not null,kind text,credits integer,amount_cents integer,test boolean,promo_code text,discount_cents integer,promo_cycles integer,charge_id text unique,confirmation_ciphertext text,status text default 'creating',created_at timestamptz default now(),updated_at timestamptz default now());
 create table creatorvex.pro_credit_grants(shop text not null,subscription_id text not null,period_start timestamptz not null,period_end timestamptz not null,remaining integer not null,allocated_credits integer not null,test boolean not null,revoked_at timestamptz,non_prorated_cancelled_at timestamptz,unique(shop,subscription_id,period_end));`);
 await c.query("insert into creatorvex.shop_accounts(shop,credits) values($1,20)",[shop]);
 const db={query:async(sql,params)=>{const r=await c.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length}}}, rows=new Map(), handlers=new Map();
 let requested=0;const now=Date.now()-1000;
 const app={get:(p,f)=>handlers.set("GET "+p,f),post:(p,f)=>handlers.set("POST "+p,f)};
 const payload=()=>({shop:{plan:{partnerDevelopment:false}},currentAppInstallation:{activeSubscriptions:[...rows.values()].filter(r=>r.id.includes("AppSubscription/")&&r.status==="ACTIVE")}});
 const admin=async(_req,q,v)=>{
  if(q.includes("appSubscriptionCreate(")){
   assert.equal(v.test,false);const id="gid://shopify/AppSubscription/"+(++requested);
   const item={id,name:PRO_PLAN,test:true,status:"PENDING",trialDays:0,createdAt:new Date(now).toISOString(),currentPeriodEnd:new Date(now+30*DAY).toISOString(),lineItems:[{plan:{pricingDetails:{__typename:"AppRecurringPricing",interval:"EVERY_30_DAYS",price:{amount:"14.99",currencyCode:"USD"}}}}]};
   rows.set(id,item);return {appSubscriptionCreate:{appSubscription:item,confirmationUrl:"https://admin.shopify.com/charge/"+requested,userErrors:[]}};
  }
  if(q.includes("appPurchaseOneTimeCreate(")){
   assert.equal(v.test,false);const id="gid://shopify/AppPurchaseOneTime/"+(++requested);
   const item={id,name:v.name,test:true,status:"PENDING",price:v.price};rows.set(id,item);
   return {appPurchaseOneTimeCreate:{appPurchaseOneTime:item,confirmationUrl:"https://admin.shopify.com/charge/"+requested,userErrors:[]}};
  }
  if(q.includes("appSubscriptionCancel(")){
   const item=rows.get(v.id);assert.ok(item);item.status="CANCELLED";
   return {appSubscriptionCancel:{appSubscription:item,userErrors:[]}};
  }
  if(q.includes("node("))return {node:rows.get(v.id)};
  return payload();
 };
 const currentPlan=async()=>planFromSubscription(await activeInstallationPro(db,shop,payload()));
 const reserve=async(_shop,fn)=>fn(db),billingLock=reserve;
 const reconcileCode=source.slice(source.indexOf("async function reconcile("),source.indexOf("function returnUrl("));
 const purchaseQuery=source.match(/const purchaseQuery="([^"]+)"/)[1];
 const reconcile=new Function("db","billingAdmin","purchaseQuery","billingMode","PRO_PLAN","verifiedPurchase","reserve",reconcileCode+";return reconcile")(db,admin,purchaseQuery,()=>false,PRO_PLAN,verifiedPurchase,reserve);
 const routeStart=source.indexOf('app.get("/api/billing"'),routeEnd=source.indexOf('app.get("/api/account"');
 const scope={app,db,fail:(statusCode,message)=>Object.assign(Error(message),{statusCode}),normalizePromo:()=>null,baseQuote:()=>1499,shopProfile:async()=>({}),reserve,ensureAccount:()=>{},billingMode:async()=>false,reconcile,currentPlan,billingAccess:async()=>{},billingLock,checkoutUrl:v=>v,encrypt:v=>v,decrypt:v=>v,billingSecret:()=>"test-secret",quotePromo:async(_c,_s,kind,qty)=>({amountCents:kind==="pro"?1499:qty*20,discountCents:0,cycles:0}),billingAdmin:admin,PRO_PLAN,returnUrl:()=>"https://app.example/billing/return",TRIAL_DAYS:0,recurringPricing:()=>({}),creditPurchaseName,entitlementCache:new Map(),offlineToken:async()=>{},cacheEntitlement:()=>{},syncMonthlyCredits,communityEarnings:async()=>({credits:0,videos:0}),CREDIT_VALUE_CENTS:20,WELCOME_CREDITS:20,MONTHLY_PRO_CREDITS:80};
 new Function(...Object.keys(scope),source.slice(routeStart,routeEnd))(...Object.values(scope));
 const call=async(method,path,body={})=>{let result;await handlers.get(method+" "+path)({shop,body},{json:x=>result=x});return result};
 const start=kind=>call("POST","/api/billing/start",kind==="credits"?{kind,quantity:10,expectedAmountCents:200}:{kind,expectedAmountCents:1499});
 const get=()=>call("GET","/api/billing");
 // Before approval (including a declined attempt), no test entitlement or credits.
 assert.equal((await start("pro")).confirmationUrl,"https://admin.shopify.com/charge/1");
 assert.equal((await get()).pro,false);assert.equal((await walletBalance(c,shop)).monthlyCredits,0);
 rows.get("gid://shopify/AppSubscription/1").status="DECLINED";
 assert.equal((await start("pro")).confirmationUrl,"https://admin.shopify.com/charge/2");
 const first=rows.get("gid://shopify/AppSubscription/2");first.status="ACTIVE";
 // Reproduces old bug; its plan check rejects Shopify's actual test subscription.
 assert.equal(activePro(payload(),{allowTest:billingTest(payload())}),null);
 let plan=await get();assert.equal(plan.pro,true);assert.equal(plan.test,true);assert.equal(plan.testMode,true);
 assert.equal((await walletBalance(c,shop)).credits,100);
 assert.deepEqual(await start("pro"),{alreadyActive:true});assert.equal(requested,2);
 await get();assert.equal((await walletBalance(c,shop)).credits,100);
 assert.equal((await call("POST","/api/billing/cancel")).cancelled,true);
 assert.equal((await walletBalance(c,shop)).credits,20);
 // Advance the clock of the new Shopify subscription so it represents a new cycle.
 assert.equal((await start("pro")).confirmationUrl,"https://admin.shopify.com/charge/3");
 const second=rows.get("gid://shopify/AppSubscription/3");second.status="ACTIVE";second.createdAt=new Date(now+500).toISOString();second.currentPeriodEnd=new Date(now+500+30*DAY).toISOString();
 assert.equal((await get()).pro,true);assert.equal((await walletBalance(c,shop)).monthlyCredits,80);
 // One-time purchase uses exact charge ID, name and amount, even when Shopify overrides mode.
 assert.equal((await start("credits")).confirmationUrl,"https://admin.shopify.com/charge/4");
 rows.get("gid://shopify/AppPurchaseOneTime/4").status="ACTIVE";
 await get();await get();assert.equal((await walletBalance(c,shop)).permanentCredits,30);
 assert.equal((await c.query("select status from creatorvex.billing_checkouts where kind='credits'")).rows[0].status,"credited");
 }finally{await c.close()}
});
