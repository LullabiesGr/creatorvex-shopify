import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
const reconcileCode=source.slice(source.indexOf("async function reconcile("),source.indexOf("function returnUrl("));
const row={id:"checkout-1",shop:"example.myshopify.com",kind:"pro",status:"pending",charge_id:"gid://shopify/AppSubscription/1",test:false};
const charge={id:row.charge_id,status:"PENDING",name:"CreatorVex Pro",test:false};
async function reconcileWith({stored=row,remote=charge,abandonPro=true,failRead=false}={}){
 const changes=[];
 const db={query:async(sql,params)=>{if(sql.startsWith("select"))return {rows:[stored]};changes.push({sql,params});return {rowCount:1}}};
 const admin=async()=>{if(failRead)throw Error("network");return {node:remote}};
 const reconcile=new Function("db","billingAdmin","purchaseQuery","billingMode","PRO_PLAN","verifiedPurchase","reserve",reconcileCode+";return reconcile")(db,admin,"query",()=>false,"CreatorVex Pro",()=>false,()=>{throw Error("Unexpected wallet write")});
 await reconcile({shop:row.shop},{abandonPro});return changes;
}
test("returning to billing releases only verified pending Pro approval, without deleting Shopify ID",async()=>{
 const changes=await reconcileWith();assert.equal(changes.length,1);assert.match(changes[0].sql,/set status='abandoned'/);assert.deepEqual(changes[0].params,[row.id,row.shop]);assert.doesNotMatch(changes[0].sql,/charge_id/);assert.match(changes[0].sql,/confirmation_ciphertext=null/);
});
test("ordinary balance refresh, unverified status, and pending credit purchases do not release checkout",async()=>{
 assert.deepEqual(await reconcileWith({abandonPro:false}),[]);
 assert.deepEqual(await reconcileWith({failRead:true}),[]);
 assert.deepEqual(await reconcileWith({remote:{...charge,id:"wrong"}}),[]);
 assert.deepEqual(await reconcileWith({stored:{...row,kind:"credits"}}),[]);
});
test("late approval and expiry still reconcile abandoned Pro",async()=>{
 const stored={...row,status:"abandoned"};const active=await reconcileWith({stored,remote:{...charge,status:"ACTIVE"}});
 assert.match(active[0].sql,/set status='active'/);assert.match(active[0].sql,/'abandoned'/);
 const expired=await reconcileWith({stored,remote:{...charge,status:"EXPIRED"}});assert.equal(expired[0].params[1],"expired");
});
test("new checkout excludes abandoned rows from blocking guard and never reuses a Pro approval URL",()=>{
 const start=source.slice(source.indexOf('app.post("/api/billing/start"'),source.indexOf('app.post("/api/billing/cancel"'));
 assert.ok(start.includes("status in ('creating','pending','unknown')"));
 assert.ok(!start.includes("status='abandoned' and promo_code is not distinct from"));
 assert.ok(!start.includes("resume.confirmation_ciphertext"));assert.match(start,/kind==="credits"&&pending.status==="pending"/);
 assert.ok(start.includes("await reconcile(req,{abandonPro:kind===\"pro\",test})"));
 assert.ok(start.includes("(await currentPlan(req)).pro"));
});

test("cancel then retry creates a fresh Shopify charge and URL each time; active and uncertain subscriptions stay protected",async()=>{
 const code=source.slice(source.indexOf('app.post("/api/billing/start"'),source.indexOf('app.post("/api/billing/cancel"'));
 const rows=[{id:"old",shop:row.shop,kind:"pro",status:"abandoned",charge_id:"gid://shopify/AppSubscription/old",confirmation_ciphertext:"https://admin.shopify.com/stale",credits:0,promo_code:null,amount_cents:1499,test:false}];
 let handler,mutations=0,active=false;
 const app={post:(_path,fn)=>{handler=fn}};
 const db={query:async(sql,params)=>{
  if(sql.startsWith("select *"))return {rows:rows.filter(r=>r.kind===params[1]&&["creating","pending","unknown"].includes(r.status)).slice(-1)};
  if(sql.startsWith("insert")){const r={id:"checkout-"+(rows.length+1),kind:params[1],status:"creating",credits:params[2],amount_cents:params[3],promo_code:params[5]};rows.push(r);return {rows:[r]}}
  if(sql.includes("set charge_id=")){const r=rows.find(x=>x.id===params[0]);Object.assign(r,{charge_id:params[1],confirmation_ciphertext:params[2],status:"pending"});return {rowCount:1}}
  throw Error("Unexpected SQL "+sql);
 }};
 const reconcile=async(_req,{abandonPro})=>{if(abandonPro)for(const r of rows)if(r.kind==="pro"&&r.status==="pending"){r.status="abandoned";r.confirmation_ciphertext=null}};
 const fail=(status,message)=>Object.assign(Error(message),{statusCode:status});
 const admin=async(_req,_query,vars)=>{assert.equal(vars.test,false);assert.equal(vars.replacement,"STANDARD");mutations++;return {appSubscriptionCreate:{appSubscription:{id:"gid://shopify/AppSubscription/"+mutations},confirmationUrl:"https://admin.shopify.com/new/"+mutations,userErrors:[]}}};
 new Function("app","fail","normalizePromo","baseQuote","shopProfile","reserve","ensureAccount","billingMode","reconcile","currentPlan","billingAccess","billingLock","checkoutUrl","decrypt","billingSecret","quotePromo","billingAdmin","PRO_PLAN","returnUrl","TRIAL_DAYS","recurringPricing","encrypt",code)(app,fail,()=>null,()=>1499,async()=>({}),async()=>{},()=>{},async()=>false,reconcile,async()=>({pro:active}),async()=>{},async(_shop,fn)=>fn(db),v=>v,v=>v,()=>"secret",async()=>({amountCents:1499,discountCents:0,cycles:0}),admin,"CreatorVex Pro",()=>"https://app.example/billing/return",0,()=>({}),v=>v);
 const req={shop:row.shop,body:{kind:"pro",expectedAmountCents:1499}};
 const attempt=async()=>{let result;await handler(req,{json:v=>{result=v}});return result};
 assert.equal((await attempt()).confirmationUrl,"https://admin.shopify.com/new/1");
 assert.equal((await attempt()).confirmationUrl,"https://admin.shopify.com/new/2");
 assert.equal(rows[0].charge_id,"gid://shopify/AppSubscription/old");
 assert.equal(rows.filter(r=>r.status==="abandoned").length,2);
 active=true;assert.deepEqual(await attempt(),{alreadyActive:true});assert.equal(mutations,2);
 active=false;rows.push({id:"unknown",kind:"pro",status:"unknown"});
 await assert.rejects(attempt(),e=>e.statusCode===409);assert.equal(mutations,2);
});

test("Shopify forced test charge on a non-development store reconciles active, decline and cancel without false 409",async()=>{
 const forced={...charge,test:true};
 const active=await reconcileWith({remote:{...forced,status:"ACTIVE"}});
 assert.match(active[0].sql,/set status='active'/);
 const decline=await reconcileWith({remote:{...forced,status:"DECLINED"}});
 assert.equal(decline[0].params[1],"declined");
 const cancelled=await reconcileWith({stored:{...row,status:"active"},remote:{...forced,status:"CANCELLED"}});
 assert.equal(cancelled[0].params[1],"canceled");
 assert.deepEqual(await reconcileWith({remote:{...forced,test:undefined}}),[]);
});
