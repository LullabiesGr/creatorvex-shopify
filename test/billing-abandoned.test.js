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
 const changes=await reconcileWith();assert.equal(changes.length,1);assert.match(changes[0].sql,/set status='abandoned'/);assert.deepEqual(changes[0].params,[row.id,row.shop]);assert.doesNotMatch(changes[0].sql,/charge_id|confirmation_ciphertext/);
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
test("new checkout excludes abandoned rows from blocking guard and resumes only matching Pro offers",()=>{
 const start=source.slice(source.indexOf('app.post("/api/billing/start"'),source.indexOf('app.post("/api/billing/cancel"'));
 assert.ok(start.includes("status in ('creating','pending','unknown')"));
 assert.ok(start.includes("status='abandoned' and promo_code is not distinct from"));
 assert.ok(start.includes("resume.amount_cents===req.body.expectedAmountCents"));
 assert.ok(start.includes("await reconcile(req,{abandonPro:kind===\"pro\",test})"));
 assert.ok(start.includes("(await currentPlan(req)).pro"));
});
