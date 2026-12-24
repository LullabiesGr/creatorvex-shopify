import test from "node:test";import assert from "node:assert/strict";import {createHmac} from "node:crypto";import {readFileSync} from "node:fs";import {billingTest,PRO_PRICE_CENTS,TRIAL_DAYS,planFromSubscription,activePro,activeInstallationPro,checkoutPrice,checkoutUrl,encrypt,decrypt,verifiedPurchase,creditPurchaseName,proxyShop} from "../src/billing.js";
const sub={id:"gid://shopify/AppSubscription/1",name:"CreatorVex Pro",status:"ACTIVE",test:false,lineItems:[{plan:{pricingDetails:{__typename:"AppRecurringPricing",interval:"EVERY_30_DAYS",price:{amount:"14.99",currencyCode:"USD"}}}}]};
const data=s=>({currentAppInstallation:{activeSubscriptions:[s]}});
test("only exact active Pro grants access",()=>{assert.equal(activePro(data(sub)).id,sub.id);assert.equal(activePro(data({...sub,status:"FROZEN"})),null);assert.equal(activePro(data({...sub,test:true})),null);assert.ok(activePro(data({...sub,test:true}),{allowTest:true}));assert.equal(activePro(data({...sub,name:"Free"})),null)});
test("credit checkout price and amount validation",()=>{assert.equal(checkoutPrice(10),200);assert.equal(checkoutPrice(50),1000);assert.throws(()=>checkoutPrice(9));assert.throws(()=>checkoutPrice(10.1));assert.throws(()=>checkoutPrice("10"))});
test("verified purchase requires matching amount, shop-owned ID, name, authoritative mode and active status",()=>{const row={id:"abc",charge_id:"gid://shopify/AppPurchaseOneTime/1",credits:10,amount_cents:200,test:false};const node={id:row.charge_id,status:"ACTIVE",name:creditPurchaseName(row),test:false,price:{amount:"2.00",currencyCode:"USD"}};assert.ok(verifiedPurchase(row,node));assert.ok(!verifiedPurchase(row,{...node,status:"PENDING"}));assert.ok(verifiedPurchase(row,{...node,test:true}));assert.ok(!verifiedPurchase(row,{...node,test:null}));assert.ok(!verifiedPurchase(row,{...node,id:"wrong"}));assert.ok(!verifiedPurchase(row,{...node,name:"wrong"}));assert.ok(!verifiedPurchase(row,{...node,price:{amount:"1.00",currencyCode:"USD"}}))});
test("encrypted tokens and checkout URLs are authenticated and shop-bound",()=>{const v=encrypt({refresh_token:"test"},"a.myshopify.com","secret");assert.deepEqual(decrypt(v,"a.myshopify.com","secret"),{refresh_token:"test"});assert.throws(()=>decrypt(v,"b.myshopify.com","secret"));assert.throws(()=>decrypt(v,"a.myshopify.com","wrong"));assert.throws(()=>checkoutUrl("https://shopify.com.evil.test/"));assert.equal(checkoutUrl("https://admin.shopify.com/charge"),"https://admin.shopify.com/charge")});
test("signed storefront query rejects tampering and stale request",()=>{const now=Date.parse("2026-12-01T12:00:00Z"),p=new URLSearchParams({shop:"example.myshopify.com",timestamp:String(now/1000),path_prefix:"/apps/creatorvex",logged_in_customer_id:""});const msg=[...p].map(([k,v])=>k+"="+v).sort().join("");p.set("signature",createHmac("sha256","secret").update(msg).digest("hex"));const url="/proxy/showcase-access?"+p;assert.equal(proxyShop(url,"secret",now),"example.myshopify.com");assert.equal(proxyShop(url.replace("example","other"),"secret",now),null);assert.equal(proxyShop(url,"secret",now+301000),null)});

test("new Pro price is $14.99 with no trial; legacy active Pro remains entitled",()=>{assert.equal(PRO_PRICE_CENTS,1499);assert.equal(TRIAL_DAYS,0);assert.equal(planFromSubscription(activePro(data(sub))).subscriptionPriceCents,1499);const legacy=structuredClone(sub);legacy.lineItems[0].plan.pricingDetails.price.amount="6.99";assert.equal(planFromSubscription(activePro(data(legacy))).subscriptionPriceCents,699);const invalid=structuredClone(sub);invalid.lineItems[0].plan.pricingDetails.price.amount="9.99";assert.equal(activePro(data(invalid)),null);});

test("billing mode is verified per shop and missing or malformed plan fails closed",()=>{const data=value=>({shop:{plan:{partnerDevelopment:value}}});assert.equal(billingTest(data(true)),true);assert.equal(billingTest(data(false)),false);for(const invalid of [undefined,null,"true",0])assert.throws(()=>billingTest(data(invalid)));assert.throws(()=>billingTest({}));});
test("development test subscriptions are accepted only in verified development mode",()=>{const testSub={...sub,test:true};assert.ok(activePro(data(testSub),{allowTest:billingTest({shop:{plan:{partnerDevelopment:true}}})}));assert.equal(activePro(data(testSub),{allowTest:billingTest({shop:{plan:{partnerDevelopment:false}}})}),null);assert.equal(activePro(data({...sub,test:undefined})),null);assert.ok(activePro(data(sub),{allowTest:false}));});

test("billing launches Shopify approval directly and uses the deployed callback URL",()=>{
 const server=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
 const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
 const flow=app.slice(app.indexOf("async function startCheckout"),app.indexOf("async function refreshCredits"));
 assert.match(server,/process\.env\.APP_URL\|\|process\.env\.SHOPIFY_APP_URL/);
 assert.match(server,/replacementBehavior:\$replacement/);
 assert.match(server,/replacement:"STANDARD"/);
 assert.doesNotMatch(flow,/confirm\(/);
 assert.match(flow,/openShopifyApproval\(result\.confirmationUrl\)/);
});

test("billing uses app-level offline authorization for dev and live shops",async()=>{
 const source=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
 const code=source.slice(source.indexOf("async function billingAccess("),source.indexOf("async function currentPlan("));
 for(const testMode of [true,false]){
  const calls=[];
  const db={query:async(sql,params)=>({rows:[{shop:params[0]}]})};
  const offlineToken=async(shop,req)=>{calls.push(["offline",shop]);return "offline-token"};
  const graphqlWithToken=async(shop,token,query,variables)=>{calls.push(["graphql",shop,token,query,variables]);return {shop:{plan:{partnerDevelopment:testMode}}}};
  const billingAdmin=new Function("db","shopProfile","reserve","ensureAccount","offlineToken","graphqlWithToken",code+";return billingAdmin")(db,()=>{throw Error("Unexpected profile lookup")},()=>{throw Error("Unexpected account creation")},()=>{},offlineToken,graphqlWithToken);
  const req={shop:"example.myshopify.com"};
  const responses=await Promise.all([billingAdmin(req,"shop plan",{}),billingAdmin(req,"subscription mutation",{test:testMode})]);
  assert.equal(billingTest(responses[0]),testMode);
  assert.equal(calls.filter(x=>x[0]==="offline").length,1);
  assert.ok(calls.filter(x=>x[0]==="graphql").every(x=>x[2]==="offline-token"));
 }
 const start=source.slice(source.indexOf('app.post("/api/billing/start"'),source.indexOf('app.post("/api/billing/cancel"'));
 assert.ok(start.indexOf("await billingAccess(req)")<start.indexOf("const checkout=await billingLock"));
 assert.match(start,/await billingAdmin\(req,"mutation/);
 const cancel=source.slice(source.indexOf('app.post("/api/billing/cancel"'),source.indexOf('app.get("/api/account"'));
 assert.match(cancel,/await billingAdmin\(req,"mutation/);
});

test("review downgrade has a visible action, no native browser confirm, and verifies Shopify",()=>{
 const source=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
 const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
 const client=app.slice(app.indexOf("async function cancelPro("),app.indexOf("async function refreshCredits("));
 assert.doesNotMatch(client,/confirm\(/);
 assert.match(client,/api\("billing\/cancel",\{\}\)/);
 assert.match(client,/pendingDowngrade/);
 assert.match(app,/\$\("cancelPlan"\)\.onclick=cancelPro/);
 const route=source.slice(source.indexOf('app.post("/api/billing/cancel"'),source.indexOf('app.get("/api/account"'));
 assert.match(route,/appSubscriptionCancel/);
 assert.match(route,/await currentPlan\(req\)/);
 assert.match(route,/pendingDowngrade:plan\.pro/);
});
test("fresh installation and catalog use authenticated app-level scopes",()=>{
 const source=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
 const catalog=source.slice(source.indexOf('app.get("/api/products"'),source.indexOf("async function reserve("));
 assert.match(catalog,/await billingAdmin\(req,/);
 const token=source.slice(source.indexOf("async function offlineToken("),source.indexOf("async function billingAccess("));
 assert.match(token,/if\(!account&&!req\)/);
 assert.match(token,/profileWithToken\(shop,result\.access_token\)/);
 assert.ok(token.indexOf("await ensureAccount(c,shop,profile)")<token.indexOf('insert into creatorvex.billing_sessions'));
 const profile=source.slice(source.indexOf("async function shopProfile("),source.indexOf("async function billingMode("));
 assert.match(profile,/billingAccess\(req\)/);
});

test("explicit downgrade uses no proration and records only verified cancellation",()=>{
 const source=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
 const route=source.slice(source.indexOf('app.post("/api/billing/cancel"'),source.indexOf('app.get("/api/account"'));
 assert.match(route,/appSubscriptionCancel\(id:\$id,prorate:false\)/);
 assert.match(route,/if\(result\.appSubscription\.status==="CANCELLED"\)/);
 assert.match(route,/non_prorated_cancelled_at=coalesce/);
 assert.match(route,/await syncMonthlyCredits\(c,req.shop,plan\)/);
});

test("reviewer on non-development staff store: Shopify-confirmed test subscription created from a live request is Pro",async()=>{
 const testSub={...sub,test:true},shop="review-shop.myshopify.com";
 const payload={...data(testSub),shop:{plan:{partnerDevelopment:false}}};
 let requestedLive=true;const db={query:async(sql,args)=>{
  assert.match(sql,/shop=\$1 and kind='pro' and test=false and charge_id=\$2/);
  assert.deepEqual(args,[shop,testSub.id]);return {rows:requestedLive?[{charge_id:testSub.id}]:[]}
 }};
 assert.equal(billingTest(payload),false); // checkout still requests live
 const plan=planFromSubscription(await activeInstallationPro(db,shop,payload));
 assert.equal(plan.pro,true);assert.equal(plan.test,true);
 // No local match (old developer test after transfer, different shop or foreign charge) => no entitlement.
 requestedLive=false;assert.equal(await activeInstallationPro(db,shop,payload),null);
 requestedLive=true;
 for(const status of ["PENDING","DECLINED","CANCELLED","EXPIRED","FROZEN"]){
  assert.equal(await activeInstallationPro(db,shop,{...payload,...data({...testSub,status})}),null);
 }
 const malformed=structuredClone(testSub);malformed.lineItems[0].plan.pricingDetails.price.amount="0.00";
 assert.equal(await activeInstallationPro(db,shop,{...payload,...data(malformed)}),null);
 assert.equal(await activeInstallationPro(db,shop,{...payload,...data({...testSub,test:null})}),null);
 assert.equal(await activeInstallationPro(db,shop,{...payload,...data(sub)}),sub);
 assert.equal(await activeInstallationPro(db,shop,{...payload,shop:{plan:{partnerDevelopment:true}}}),testSub);
});
