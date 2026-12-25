import {publicModels,PURPOSES,settings} from "./models.js";
import {normalizeStore,installDestination,isEmbeddedEntry} from "./landing.js";
import {installPreviews,resolvePreviewReference,enqueueConceptPreviews} from "./previews.js";
import {referencePlan,referenceInstructions,confirmPlan} from "../public/reference-plan.js";
import {installAnalytics} from "./analytics.js";
import {installPurchaseTracking,redactPurchaseOrders} from "./purchase-tracking.js";
import {installCreators,resolveCreator,ugcOptions,assertUgcConfirmation,assertCreatorCurrent,referencePrompt} from "./creators.js";
import {stageVideo,removeGalleryReference,createPublishingAdmin,isRetryableFileState} from "./publish.js";
import {sendVideoDownload} from "./video-download.js";
import {PRO_PLAN,PRO_PRICE_CENTS,TRIAL_DAYS,billingTest,free,subscriptionQuery,activeInstallationPro,planFromSubscription,checkoutPrice,checkoutUrl,encrypt,decrypt,creditPurchaseName,verifiedPurchase,proxyShop} from "./billing.js";
import {communityEarnings,ensureAccount,debitCredits,refundBeforeSubmission,CREDIT_VALUE_CENTS,generationCredits,WELCOME_CREDITS} from "./credits.js";
import {syncMonthlyCredits,walletBalance,MONTHLY_PRO_CREDITS} from "./monthly-credits.js";
import {persistVideoState,recoverVideoRefunds,rejectedVideo} from "./video-state.js";
import {getShowcase,updateShowcase,videoEntry,layouts,showcaseCount,publicShowcase} from "./showcase.js";
import {installAdminSupport,normalizePromo,quotePromo,baseQuote,recurringPricing} from "./admin-support.js";
import {installRecreate} from "./recreate.js";
import {installInspiration} from "./inspiration.js";
import {installImagePublishing} from "./image-publishing.js";
import {previewClips,creationClips} from "./settings-preview.js";
import {libraryQuery,productDirectorySql,pageResult,PAGE_SIZE} from "./creation-library.js";
import express from "express";
import {installQuality} from "./quality.js";
import {validateShopifyToken} from "./auth.js";
import pg from "pg";
import {createHmac,timingSafeEqual} from "node:crypto";
import {readFile} from "node:fs/promises";
import {makeConcepts,makePrompt,submitVideo,getVideo,normalizeStatus,jsonRequest} from "./providers.js";
import {automaticConcepts,historyConcepts} from "./concept-diversity.js";
const app=express(), {Pool}=pg;
const required=["SHOPIFY_API_KEY","SHOPIFY_API_SECRET","HF_KEY","DATABASE_URL"];
for(const k of required)if(!process.env[k]?.trim())throw new Error("Missing "+k);
const db=new Pool({connectionString:process.env.DATABASE_URL,max:8});
const entitlementCache=new Map();
function cacheEntitlement(shop,pro){if(entitlementCache.size>2000)entitlementCache.clear();entitlementCache.set(shop,{pro,until:Date.now()+30000})}
const shopPattern=/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limit=(name,fallback)=>{const n=Number(process.env[name]||fallback);return Number.isSafeInteger(n)&&n>0?n:fallback};
const fail=(code,message)=>Object.assign(new Error(message),{code,statusCode:code});
app.disable("x-powered-by");
app.use((req,res,next)=>{res.set({"X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cache-Control":"no-store"});next()});
app.get("/health",async(req,res)=>{try{await db.query("select 1 from creatorvex.jobs limit 1");await db.query("select 1 from creatorvex.shop_accounts limit 1");res.json({ok:true})}catch{res.status(503).json({ok:false})}});
app.post("/webhooks",express.raw({type:"application/json",limit:"1mb"}),async(req,res)=>{
  if(!Buffer.isBuffer(req.body))return res.sendStatus(400);
  const mac=createHmac("sha256",process.env.SHOPIFY_API_SECRET.trim()).update(req.body).digest();
  const supplied=Buffer.from(req.get("X-Shopify-Hmac-Sha256")||"","base64");
  if(mac.length!==supplied.length||!timingSafeEqual(mac,supplied))return res.sendStatus(401);
  const shop=(req.get("X-Shopify-Shop-Domain")||"").toLowerCase(),topic=req.get("X-Shopify-Topic");
  if(!shopPattern.test(shop))return res.sendStatus(400);
  // Only pseudonymous order attribution is retained. Honor Shopify order redaction.
  if(topic==="customers/redact"){const body=JSON.parse(req.body.toString("utf8"));await redactPurchaseOrders(db,shop,body.orders_to_redact)}
  if(topic==="app/uninstalled")await reserve(shop,async c=>{await c.query("delete from creatorvex.billing_sessions where shop=$1",[shop]);await c.query("update creatorvex.billing_checkouts set status='canceled',confirmation_ciphertext=null,updated_at=now() where shop=$1 and status in ('creating','pending','abandoned','unknown','active')",[shop]);await c.query("update creatorvex.shop_accounts set uninstalled_at=now(),email=null,store_name=null where shop=$1",[shop])});
  if(topic==="shop/redact")await reserve(shop,async c=>{
    await c.query("delete from creatorvex.concept_sets where shop=$1",[shop]);
    await c.query("delete from creatorvex.shop_accounts where shop=$1",[shop]);
  });
  entitlementCache.delete(shop);
  if(topic==="app/uninstalled"||topic==="shop/redact")ensurePurchasePixel.clear(shop);
  return res.sendStatus(200);
});
app.use(express.json({limit:"32kb"}));
app.get("/static/storefront-showcase.css",(req,res)=>res.sendFile(new URL("../extensions/creatorvex-showcase/assets/showcase.css",import.meta.url).pathname));
app.use("/static",express.static(new URL("../public/",import.meta.url).pathname,{index:false}));
app.get(["/","/welcome"],async(req,res,next)=>{
  if(req.path==="/"&&isEmbeddedEntry(req.query))return next();
  res.set("Content-Security-Policy","default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; form-action 'self' https://admin.shopify.com; base-uri 'none'; frame-ancestors 'none'");
  res.type("html").send(await readFile(new URL("../public/landing.html",import.meta.url),"utf8"));
});
app.get("/auth/login",(req,res)=>{
  const store=normalizeStore(req.query.shop);
  if(!store)return res.redirect(303,"/?error=invalid-shop#connect");
  res.redirect(303,installDestination(store,process.env.SHOPIFY_API_KEY.trim()));
});
app.get(["/","/studio","/creators","/creations","/public-library","/settings","/billing","/analytics","/admin","/support"],async(req,res)=>{
  const key=process.env.SHOPIFY_API_KEY.trim();
  if(!/^[a-zA-Z0-9_-]+$/.test(key))return res.sendStatus(500);
  const shop=typeof req.query.shop==="string"&&shopPattern.test(req.query.shop)?req.query.shop:null;
  res.set("Content-Security-Policy","frame-ancestors https://admin.shopify.com "+(shop?"https://"+shop:"https://*.myshopify.com")+";");
  res.type("html").send((await readFile(new URL("../public/index.html",import.meta.url),"utf8")).replace("__SHOPIFY_API_KEY__",key));
});
// Public storefront access is bound to Shopify's signed app-proxy request.
app.get("/proxy/showcase-access",async(req,res)=>{
 const shop=proxyShop(req.originalUrl,process.env.SHOPIFY_API_SECRET.trim());
 if(!shop){console.warn("Showcase access: invalid proxy signature");return res.status(401).json({pro:false})}
 const {rows:[account]}=await db.query("select shopify_id from creatorvex.shop_accounts where shop=$1 and uninstalled_at is null",[shop]);
 if(!account)return res.json({pro:false});
 const productId=req.query.productId;
 if(productId!==undefined&&(typeof productId!=="string"||!/^\d{1,24}$/.test(productId)))return res.status(400).json({pro:false});
 const hit=entitlementCache.get(shop);
 try{
  let token,pro;
  if(hit&&hit.until>Date.now())pro=hit.pro;
  else{token=await offlineToken(shop);const data=await graphqlWithToken(shop,token,subscriptionQuery,{});pro=Boolean(await activeInstallationPro(db,shop,data));cacheEntitlement(shop,pro);}
  if(!pro){console.info("Showcase access: no active eligible Pro subscription");return res.json({pro:false})}
  if(productId!==undefined){token=token||await offlineToken(shop);const showcase=await publicShowcase((q,v)=>graphqlWithToken(shop,token,q,v),productId);return res.json({pro:true,showcase})}
  res.json({pro:true});
 }catch(e){console.warn("Showcase access: verification unavailable",e.statusCode||e.httpStatus||"unknown");res.set("Retry-After","5").status(503).json({pro:false,available:false})}
});
app.use("/api",(req,res,next)=>{
  try{
    const token=(req.get("Authorization")||"").match(/^Bearer (\S+)$/i)?.[1];
    req.shop=validateShopifyToken(token,process.env.SHOPIFY_API_KEY,process.env.SHOPIFY_API_SECRET);
    req.token=token;next();
  }catch(e){
    // Diagnostic codes only: never emit tokens, claims, or secrets.
    const reason=["missing_bearer","expired_token","token_not_active","client_id_mismatch","client_secret_mismatch","invalid_token","missing_time_claims","invalid_shop_claims"].includes(e.message)?e.message:"invalid_token";
    console.warn("Shopify authentication rejected:",reason);
    const message=reason==="client_secret_mismatch"||reason==="client_id_mismatch"?"Shopify app credentials do not match this installation. Contact support.":"Shopify session could not be verified. Reload the app from Shopify Admin.";
    res.set("X-Shopify-Retry-Invalid-Session-Request","1").status(401).json({error:message});
  }
});
async function exchange(req,requireOwner=false){
  const base="https://"+req.shop;
  const {access_token,associated_user}=await jsonRequest(base+"/admin/oauth/access_token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({client_id:process.env.SHOPIFY_API_KEY.trim(),client_secret:process.env.SHOPIFY_API_SECRET.trim(),grant_type:"urn:ietf:params:oauth:grant-type:token-exchange",subject_token:req.token,subject_token_type:"urn:ietf:params:oauth:token-type:id_token",requested_token_type:"urn:shopify:params:oauth:token-type:online-access-token"})});
  if(!access_token)throw fail(401,"Shopify installation or session is not authorized.");
  if(requireOwner&&associated_user?.account_owner!==true)throw fail(403,"Store owner access required.");
  return access_token;
}
async function admin(req,query,variables){
  const base="https://"+req.shop;
  const access_token=await exchange(req);
  return graphqlWithToken(req.shop,access_token,query,variables);
}
async function graphqlWithToken(shop,access_token,query,variables){
  const r=await jsonRequest("https://"+shop+"/admin/api/"+(process.env.SHOPIFY_API_VERSION||"2026-10")+"/graphql.json",{method:"POST",headers:{"Content-Type":"application/json","X-Shopify-Access-Token":access_token},body:JSON.stringify({query,variables})},10000);
  if(r.errors?.length||!r.data){const codes=(r.errors||[]).map(e=>String(e.extensions?.code||"UNKNOWN").replace(/[^A-Z0-9_]/gi,"").slice(0,40));console.warn("Shopify Admin GraphQL rejected request",shop,codes.join(",")||"NO_DATA");throw fail(codes.includes("ACCESS_DENIED")?403:502,codes.includes("ACCESS_DENIED")?"Shopify denied access to this resource. Check the app permissions and reopen CreatorVex.":"Shopify could not verify the request. Retry or contact support.")}
  return r.data;
}
const showcaseDefaults={autoplay:false,loop:true,heading:"See it in action",size:"compact",layout:"carousel"};
app.get("/api/showcase-settings",async(req,res)=>{
 const d=await admin(req,'{currentAppInstallation{id metafield(namespace:"creatorvex",key:"display_settings"){value}}}');
 let saved={};try{saved=JSON.parse(d.currentAppInstallation.metafield?.value||"{}")}catch{}
 res.json({...showcaseDefaults,...saved});
});
app.get("/api/showcase-preview",async(req,res)=>{
 const {rows}=await db.query("select j.video_url,j.shopify_file_id,c.product->>'id' as product_id,c.product->>'title' as product_title,c.product->'images'->>0 as poster from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id and c.shop=j.shop where j.shop=$1 and j.status='completed' and j.video_url is not null order by j.created_at desc limit 30",[req.shop]);
 const {rows:imageRows}=await db.query("select p.shopify_file_id,c.product->>'id' as product_id,c.product->>'title' as product_title,c.product->'images'->>0 as poster from creatorvex.scene_previews p join creatorvex.concept_sets c on c.id=p.concept_set_id and c.shop=p.shop where p.shop=$1 and p.status='completed' and p.shopify_file_id is not null order by p.created_at desc limit 30",[req.shop]);
 const candidates=[...new Set([...rows.filter(r=>r.shopify_file_id),...imageRows].map(r=>r.product_id))].slice(0,6);
 for(const id of candidates){
  try{const {config}=await getShowcase((q,v)=>admin(req,q,v),id),clips=previewClips(config.videos,config.images);if(clips.length){const p=[...rows,...imageRows].find(r=>r.product_id===id);return res.json({source:"published",productTitle:p?.product_title||"Product",productImage:p?.poster||null,clips})}}catch{}
 }
 const clips=creationClips(rows);res.json({source:clips.length?"creations":"demo",productImage:rows[0]?.poster||null,productTitle:rows[0]?.product_title||null,clips});
});
app.post("/api/showcase-settings",async(req,res)=>{
 const b=req.body||{};
 if(typeof b.autoplay!=="boolean"||typeof b.loop!=="boolean"||typeof b.heading!=="string"||b.heading.length>80||!["compact","medium","large","full"].includes(b.size)||!layouts.includes(b.layout))throw fail(400,"Invalid display settings.");
 const settings={autoplay:b.autoplay,loop:b.loop,heading:b.heading,size:b.size,layout:b.layout};
 const d=await admin(req,"{currentAppInstallation{id}}");
 const result=await admin(req,"mutation($m:[MetafieldsSetInput!]!){metafieldsSet(metafields:$m){userErrors{message}}}",{m:[{ownerId:d.currentAppInstallation.id,namespace:"creatorvex",key:"display_settings",type:"json",value:JSON.stringify(settings)}]});
 if(result.metafieldsSet.userErrors.length)throw fail(400,result.metafieldsSet.userErrors[0].message);
 res.json(settings);
});
const productFields="id title description vendor productType images(first:3){nodes{url}}";
function cleanProduct(p){
  const images=(p.images?.nodes||[]).map(x=>x.url).filter(x=>{try{const u=new URL(x);return u.protocol==="https:"&&u.hostname==="cdn.shopify.com"}catch{return false}});
  return {id:p.id,title:p.title,description:(p.description||"").slice(0,4000),vendor:p.vendor,productType:p.productType,images};
}
app.get("/api/products",async(req,res)=>{
  const after=typeof req.query.after==="string"?req.query.after:null;
  const query=typeof req.query.q==="string"?req.query.q.slice(0,120):null;
  const data=await billingAdmin(req,"query($after:String,$q:String){products(first:24,after:$after,query:$q){nodes{"+productFields+"}pageInfo{hasNextPage endCursor}}}",{after,q:query});
  res.json({products:data.products.nodes.map(cleanProduct),pageInfo:data.products.pageInfo});
});
async function reserve(shop,fn){
  const client=await db.connect();
  try{await client.query("begin");await client.query("select pg_advisory_xact_lock(726613, 1)");await client.query("select pg_advisory_xact_lock(hashtext($1))",[shop]);const result=await fn(client);await client.query("commit");return result}
  catch(e){await client.query("rollback");throw e}finally{client.release()}
}
// Shop identity and catalog reads are installation-level, using the app's granted scopes.
// Keep merchant-specific mutations on the online Admin API and the owner-only checks unchanged.
async function profileWithToken(shop,token){
 const minimal="query { shop { id name myshopifyDomain plan { partnerDevelopment } } }";
 try{return (await graphqlWithToken(shop,token,"query { shop { id name email myshopifyDomain plan { partnerDevelopment } } }",{})).shop}
 catch(e){if(e.statusCode!==502&&e.statusCode!==403&&e.httpStatus!==403)throw e;return (await graphqlWithToken(shop,token,minimal,{})).shop}
}
async function shopProfile(req){
 if(!req.shopProfilePromise)req.shopProfilePromise=billingAccess(req).then(token=>profileWithToken(req.shop,token));
 return req.shopProfilePromise;
}
async function billingMode(req){return billingTest(await billingAdmin(req,"query { shop { plan { partnerDevelopment } } }",{}))}
const billingSecret=()=>process.env.SHOPIFY_API_SECRET.trim();
async function billingLock(shop,fn){
 const c=await db.connect();try{await c.query("begin");await c.query("set local lock_timeout='12s'");await c.query("select pg_advisory_xact_lock(726614,hashtext($1))",[shop]);const result=await fn(c);await c.query("commit");return result}catch(e){await c.query("rollback");throw e}finally{c.release()}
}
// Shopify expiring offline tokens; serialized refresh with encrypted storage.
async function offlineToken(shop,req=null){
 return billingLock(shop,async c=>{
  const {rows:[account]}=await c.query("select shop from creatorvex.shop_accounts where shop=$1 and uninstalled_at is null",[shop]);if(!account&&!req)throw fail(403,"Store is not installed.");
  const {rows:[row]}=await c.query("select * from creatorvex.billing_sessions where shop=$1",[shop]);
  let saved=null;try{if(account&&row)saved=decrypt(row.token_ciphertext,shop,billingSecret())}catch{}
  if(saved&&new Date(row.expires_at).getTime()>Date.now()+60000)return saved.access_token;
  const exchangeOffline=()=>{if(!req)throw fail(503,"Reopen CreatorVex from Shopify Admin to renew access.");return {grant_type:"urn:ietf:params:oauth:grant-type:token-exchange",subject_token:req.token,subject_token_type:"urn:ietf:params:oauth:token-type:id_token",requested_token_type:"urn:shopify:params:oauth:token-type:offline-access-token",expiring:1}};
  const tokenRequest=body=>jsonRequest("https://"+shop+"/admin/oauth/access_token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({client_id:process.env.SHOPIFY_API_KEY.trim(),client_secret:billingSecret(),...body})},10000);
  let result;
  if(saved?.refresh_token&&new Date(row.refresh_expires_at).getTime()>Date.now()){
   try{result=await tokenRequest({grant_type:"refresh_token",refresh_token:saved.refresh_token})}catch(e){if(!req)throw e;result=await tokenRequest(exchangeOffline())}
  }else result=await tokenRequest(exchangeOffline());
  if(!result.access_token||!result.refresh_token||!Number.isFinite(result.expires_in)||!Number.isFinite(result.refresh_token_expires_in))throw fail(503,"Shopify did not return an expiring offline token.");
  // A fresh authenticated installation must not depend on an online staff token.
  // Verify Shopify's shop identity before creating the account required by the session FK.
  if(!account){
   const profile=await profileWithToken(shop,result.access_token);
   await c.query("select pg_advisory_xact_lock(hashtext($1))",[shop]);
   await ensureAccount(c,shop,profile);
  }
  await c.query("insert into creatorvex.billing_sessions(shop,token_ciphertext,expires_at,refresh_expires_at) values($1,$2,$3,$4) on conflict(shop) do update set token_ciphertext=excluded.token_ciphertext,expires_at=excluded.expires_at,refresh_expires_at=excluded.refresh_expires_at,updated_at=now()",[shop,encrypt({access_token:result.access_token,refresh_token:result.refresh_token},shop,billingSecret()),new Date(Date.now()+result.expires_in*1000),new Date(Date.now()+result.refresh_token_expires_in*1000)]);
  return result.access_token
 });
}
// Billing is app-level, not tied to the staff member's online Admin API permissions.
// The authenticated Shopify session still determines the shop; Shopify hosts charge approval.
async function billingAccess(req){
 if(!req.billingAccessPromise)req.billingAccessPromise=offlineToken(req.shop,req);
 return req.billingAccessPromise;
}
async function billingAdmin(req,query,variables){
 const accessToken=await billingAccess(req);
 return graphqlWithToken(req.shop,accessToken,query,variables);
}
async function currentPlan(req){
 const data=await billingAdmin(req,subscriptionQuery,{});
 const state=planFromSubscription(await activeInstallationPro(db,req.shop,data));
 return state;
}
async function walletPlan(req){try{return await currentPlan(req)}catch{return {pro:false,available:false}}}
async function requirePro(req){
 let state;try{state=await currentPlan(req)}catch{throw fail(503,"Shopify billing verification unavailable. Try again later.")}
 if(!state.pro)throw fail(403,"CreatorVex Pro is required for the Video Showcase.");
 // Storefront must work after the merchant closes the app.
 const profile=await shopProfile(req);await reserve(req.shop,c=>ensureAccount(c,req.shop,profile));
 try{await offlineToken(req.shop,req)}catch(e){console.warn("Showcase offline authorization unavailable",e.statusCode||e.httpStatus||"unknown");throw fail(503,"Storefront authorization is unavailable. Reopen CreatorVex in Shopify Admin and retry.")}
 cacheEntitlement(req.shop,true);
}
const purchaseQuery="query($id:ID!){node(id:$id){... on AppPurchaseOneTime{id name status test price{amount currencyCode}} ... on AppSubscription{id name status test}}}";
async function reconcile(req,{abandonPro=false,test}={}){
 const mode=test??await billingMode(req);
 const {rows}=await db.query("select * from creatorvex.billing_checkouts where shop=$1 and test=$2 and status in ('pending','abandoned','active') and charge_id is not null order by case when status='pending' then 0 when status='abandoned' then 1 else 2 end,created_at desc limit 50",[req.shop,mode]);
 for(const row of rows){
  let charge;try{charge=(await billingAdmin(req,purchaseQuery,{id:row.charge_id})).node}catch(e){console.warn("Billing charge verification unavailable",{shop:req.shop,kind:row.kind,code:e.statusCode||e.httpStatus||"error"});continue}
  if(!charge||charge.id!==row.charge_id||typeof charge.test!=="boolean")continue;
  // billing_checkouts.test records the mode requested by our app. Shopify
  // can override it for staff stores. Reconcile this exact shop-owned charge
  // using its authoritative status; never use the request flag for entitlement.
  if(charge.test!==row.test)console.info("Shopify billing mode overridden",{shop:req.shop,kind:row.kind,requestedTest:row.test,actualTest:charge.test,status:charge.status});
  // Returning to billing abandons the local approval attempt, not the Shopify subscription.
  // Retain the Shopify charge ID and offer for reconciliation, but discard the abandoned Pro approval URL.
  if(abandonPro&&row.kind==="pro"&&row.status==="pending"&&charge.name===PRO_PLAN&&charge.status==="PENDING"){
   await db.query("update creatorvex.billing_checkouts set status='abandoned',confirmation_ciphertext=null,updated_at=now() where id=$1 and shop=$2 and status='pending'",[row.id,req.shop]);
   continue;
  }
  if(row.kind==="credits"&&verifiedPurchase(row,charge)){
   // One transaction: only a single successful pending->credited transition increments the wallet.
   await reserve(req.shop,async c=>{
    const claim=await c.query("update creatorvex.billing_checkouts set status='credited',confirmation_ciphertext=null,updated_at=now() where id=$1 and shop=$2 and status='pending' returning credits",[row.id,req.shop]);
    if(claim.rowCount)await c.query("update creatorvex.shop_accounts set credits=credits+$2 where shop=$1",[req.shop,claim.rows[0].credits]);
   });
  }else if(row.kind==="pro"&&charge.status==="ACTIVE"&&charge.name===PRO_PLAN){
   await db.query("update creatorvex.billing_checkouts set status='active',confirmation_ciphertext=null,updated_at=now() where id=$1 and status in ('pending','abandoned')",[row.id]);
  }else{
   const terminal={DECLINED:"declined",EXPIRED:"expired",CANCELLED:"canceled"}[charge.status];
   if(terminal)await db.query("update creatorvex.billing_checkouts set status=$2,confirmation_ciphertext=null,updated_at=now() where id=$1 and status in ('pending','abandoned','active')",[row.id,terminal]);
  }
 }
}
function returnUrl(shop){
 const base=process.env.APP_URL||process.env.SHOPIFY_APP_URL;
 if(!base)throw fail(503,"Public app URL is not configured.");
 const url=new URL("/billing/return",base);
 if(url.protocol!=="https:"||url.username||url.password)throw fail(503,"Secure billing return URL is required.");
 url.searchParams.set("shop",shop);return url.toString()
}
app.get("/billing/return",(req,res)=>{
 const shop=String(req.query.shop||""),key=process.env.SHOPIFY_API_KEY.trim();
 if(!shopPattern.test(shop)||!/^[a-zA-Z0-9_-]+$/.test(key))return res.sendStatus(400);
 // Return URL conveys no entitlement. The authenticated app reconciles using Shopify's API.
 res.redirect(303,"https://"+shop+"/admin/apps/"+key+"?billing=return");
});
app.get("/api/billing",async(req,res)=>{
 const profile=await shopProfile(req);await reserve(req.shop,c=>ensureAccount(c,req.shop,profile));const test=await billingMode(req);await reconcile(req,{abandonPro:true,test});
 const state=await currentPlan(req);entitlementCache.delete(req.shop);if(state.pro){try{await offlineToken(req.shop,req);cacheEntitlement(req.shop,true)}catch{state.storefrontUnavailable=true}}
 await reserve(req.shop,c=>syncMonthlyCredits(c,req.shop,state));
 res.json({...state,communityEarnings:await communityEarnings(db,req.shop),testMode:state.pro?state.test:test,creditValueCents:CREDIT_VALUE_CENTS,welcomeCredits:WELCOME_CREDITS,monthlyCreditsPerCycle:MONTHLY_PRO_CREDITS});
});
app.post("/api/billing/start",async(req,res)=>{
 const kind=req.body?.kind;if(!["pro","credits"].includes(kind))throw fail(400,"Invalid checkout type.");
 const credits=kind==="credits"?req.body.quantity:0,code=normalizePromo(req.body.promoCode);baseQuote(kind,credits);
 const profile=await shopProfile(req);await reserve(req.shop,c=>ensureAccount(c,req.shop,profile));
 const test=await billingMode(req);
 await reconcile(req,{abandonPro:kind==="pro",test});
 if(kind==="pro"&&(await currentPlan(req)).pro)return res.json({alreadyActive:true});
 // Resolve the offline token before taking the checkout lock: offlineToken uses the same lock.
 await billingAccess(req);
 const checkout=await billingLock(req.shop,async c=>{
  const {rows:[pending]}=await c.query("select * from creatorvex.billing_checkouts where shop=$1 and kind=$2 and test=$3 and status in ('creating','pending','unknown') order by created_at desc limit 1",[req.shop,kind,test]);
  if(pending){
   if(kind==="credits"&&pending.status==="pending"&&pending.confirmation_ciphertext&&pending.promo_code===code&&pending.credits===credits&&(req.body.expectedAmountCents===undefined||pending.amount_cents===req.body.expectedAmountCents))return {confirmationUrl:checkoutUrl(decrypt(pending.confirmation_ciphertext,req.shop,billingSecret()))};
   throw fail(409,kind==="pro"?"Shopify has not confirmed the earlier subscription attempt. Refresh Billing and try again; contact support if it remains unresolved.":"An earlier checkout is unresolved. Finish or decline it in Shopify and refresh; contact support if it cannot be found.");
  }
  // A new explicit Pro attempt must obtain a fresh Shopify-hosted approval URL.
  // Never reuse an abandoned approval, even when Shopify still reports PENDING.
  if(kind==="pro"&&(await currentPlan(req)).pro)return {alreadyActive:true};
  const quote=await quotePromo(c,req.shop,kind,credits,code,{lock:true,test}),amount=quote.amountCents;
  if(req.body.expectedAmountCents!==undefined&&req.body.expectedAmountCents!==amount||code&&req.body.expectedAmountCents!==amount)throw fail(409,"Price changed. Apply the discount again before checkout.");
  const {rows:[row]}=await c.query("insert into creatorvex.billing_checkouts(shop,kind,credits,amount_cents,test,promo_code,discount_cents,promo_cycles) values($1,$2,$3,$4,$5,$6,$7,$8) returning *",[req.shop,kind,credits,amount,test,code,quote.discountCents,quote.cycles]);
  // A fully discounted credit pack is a free promotional redemption, not a Shopify charge.
  // The promo row and per-shop billing lock remain held; checkout record and wallet update commit together.
  if(kind==="credits"&&amount===0){
   if(!code||quote.discountCents!==quote.baseCents)throw fail(400,"Invalid free credit redemption.");
   const claim=await c.query("update creatorvex.billing_checkouts set status='credited',updated_at=now() where id=$1 and shop=$2 and status='creating' returning credits",[row.id,req.shop]);
   if(claim.rowCount!==1)throw fail(409,"Credit redemption could not be confirmed.");
   const wallet=await c.query("update creatorvex.shop_accounts set credits=credits+$2 where shop=$1 and uninstalled_at is null returning credits",[req.shop,claim.rows[0].credits]);
   if(wallet.rowCount!==1)throw fail(409,"Store account could not be credited.");
   return {freeCreditsGranted:claim.rows[0].credits};
  }
  // Commit the local intent even if Shopify's response is ambiguous. Never blindly retry a mutation.
  let result;
  try{
   if(kind==="pro"){
    const data=await billingAdmin(req,"mutation($name:String!,$url:URL!,$test:Boolean!,$trial:Int!,$replacement:AppSubscriptionReplacementBehavior!,$items:[AppSubscriptionLineItemInput!]!){appSubscriptionCreate(name:$name,returnUrl:$url,test:$test,trialDays:$trial,replacementBehavior:$replacement,lineItems:$items){appSubscription{id test status} confirmationUrl userErrors{message}}}",{name:PRO_PLAN,url:returnUrl(req.shop),test,trial:TRIAL_DAYS,replacement:"STANDARD",items:[{plan:{appRecurringPricingDetails:recurringPricing(quote)}}]});
    result=data.appSubscriptionCreate;
   }else{
    const data=await billingAdmin(req,"mutation($name:String!,$url:URL!,$test:Boolean!,$price:MoneyInput!){appPurchaseOneTimeCreate(name:$name,returnUrl:$url,test:$test,price:$price){appPurchaseOneTime{id test status} confirmationUrl userErrors{message}}}",{name:creditPurchaseName(row),url:returnUrl(req.shop),test,price:{amount:(amount/100).toFixed(2),currencyCode:"USD"}});
    result=data.appPurchaseOneTimeCreate;
   }
   if(result?.userErrors?.length&&!result?.appSubscription?.id&&!result?.appPurchaseOneTime?.id){
    const reason=String(result.userErrors[0]?.message||"Shopify rejected the checkout.").slice(0,300);
    console.warn("Shopify checkout rejected",{shop:req.shop,kind,test,reason});
    await c.query("update creatorvex.billing_checkouts set status='declined',updated_at=now() where id=$1",[row.id]);return {error:"Shopify could not start checkout: "+reason};
   }
   const id=kind==="pro"?result?.appSubscription?.id:result?.appPurchaseOneTime?.id;
   if(!id)throw Error("Missing Shopify charge ID.");
   const createdCharge=kind==="pro"?result.appSubscription:result.appPurchaseOneTime;
   if(typeof createdCharge.test==="boolean"&&createdCharge.test!==test)console.info("Shopify billing mode overridden at checkout",{shop:req.shop,kind,requestedTest:test,actualTest:createdCharge.test,status:createdCharge.status});
   const url=checkoutUrl(result.confirmationUrl);
   await c.query("update creatorvex.billing_checkouts set charge_id=$2,confirmation_ciphertext=$3,status='pending',updated_at=now() where id=$1",[row.id,id,encrypt(url,req.shop,billingSecret())]);
   return {confirmationUrl:url};
  }catch(error){
   console.warn("Shopify checkout result unavailable",{shop:req.shop,kind,test,code:error?.httpStatus||error?.statusCode||error?.code||"checkout_error"});
   await c.query("update creatorvex.billing_checkouts set status='unknown',updated_at=now() where id=$1",[row.id]);return {error:"Checkout could not be confirmed. Contact support before retrying."};
  }
 });
 if(checkout.error)throw fail(502,checkout.error);
 res.json(checkout)
});
app.post("/api/billing/cancel",async(req,res)=>{
 const state=await currentPlan(req);
 if(!state.pro){await reserve(req.shop,c=>syncMonthlyCredits(c,req.shop,state));return res.json({...state,cancelled:true})}
 console.info("Billing downgrade requested",{shop:req.shop,test:state.test});
 const data=await billingAdmin(req,"mutation($id:ID!){appSubscriptionCancel(id:$id,prorate:false){appSubscription{id status} userErrors{message}}}",{id:state.subscriptionId});
 const result=data.appSubscriptionCancel;
 if(result?.userErrors?.length||result?.appSubscription?.id!==state.subscriptionId){
  const reason=String(result?.userErrors?.[0]?.message||"Shopify could not confirm cancellation.").slice(0,300);
  console.warn("Billing downgrade rejected",{shop:req.shop,reason});throw fail(502,reason);
 }
 entitlementCache.delete(req.shop);
 // Shopify may briefly return the old active subscription. Report pending, never claim Free until verified.
 let plan=await currentPlan(req);
 for(let i=0;plan.pro&&i<3;i++){await new Promise(r=>setTimeout(r,500));plan=await currentPlan(req)}
 await reserve(req.shop,async c=>{
  // Only Shopify-confirmed explicit non-prorated cancellations unlock a new overlapping live cycle.
  if(result.appSubscription.status==="CANCELLED"){
   await c.query("update creatorvex.pro_credit_grants set non_prorated_cancelled_at=coalesce(non_prorated_cancelled_at,now()) where shop=$1 and subscription_id=$2 and test=$3 and period_end>now()",[req.shop,state.subscriptionId,state.test]);
  }
  await syncMonthlyCredits(c,req.shop,plan);
 });
 await reconcile(req).catch(e=>console.warn("Billing downgrade reconciliation deferred",{shop:req.shop,code:e.statusCode||e.httpStatus||"error"}));
 console.info("Billing downgrade result",{shop:req.shop,shopifyStatus:result.appSubscription.status,pro:plan.pro});
 res.json({...plan,cancelled:!plan.pro,pendingDowngrade:plan.pro})
});
app.get("/api/account",async(req,res)=>{
 const profile=await shopProfile(req);
 await reserve(req.shop,c=>ensureAccount(c,req.shop,profile));await reconcile(req);
 const plan=await walletPlan(req);const balance=await reserve(req.shop,async c=>{await syncMonthlyCredits(c,req.shop,plan);await recoverVideoRefunds(c,req.shop);return walletBalance(c,req.shop,{allowMonthly:plan.available!==false&&plan.pro})});
 res.json({...balance,pro:plan.pro,available:plan.available,creditValueCents:CREDIT_VALUE_CENTS,welcomeCredits:WELCOME_CREDITS});
 if(plan.available!==false&&plan.pro)void ensurePurchasePixel(req);
});
installCreators(app,{db,reserve,shopProfile,currentPlan});
const previewWorker=installPreviews(app,{db,reserve,shopProfile,walletPlan});
installAnalytics(app,{db,currentPlan});
const ensurePurchasePixel=installPurchaseTracking(app,{db,currentPlan,admin,textParser:express.text({type:"text/plain",limit:"32kb"})});
installImagePublishing(app,{db,admin,currentPlan,requirePro,publishingAdmin});
installAdminSupport(app,{db,reserve,shopProfile,billingMode});
installInspiration(app,{db,reserve,shopProfile});
installRecreate(app,{db,reserve,shopProfile,walletPlan,ownerProfile:async req=>{
 const token=await exchange(req,true);
 return (await graphqlWithToken(req.shop,token,"{ shop { id myshopifyDomain } }",{})).shop;
},liveProduct:async(req,id)=>{
 if(typeof id!=="string"||!/^gid:\/\/shopify\/Product\/\d+$/.test(id))throw fail(400,"Invalid product.");
 const {product}=await billingAdmin(req,"query($id:ID!){product(id:$id){"+productFields+"}}",{id});
 if(!product)throw fail(404,"Product unavailable.");
 return cleanProduct(product);
}});
app.get("/api/models",(req,res)=>res.json({models:publicModels()}));
app.post("/api/concepts",async(req,res)=>{
  const purpose=req.body?.purpose??"advertising";if(!PURPOSES.includes(purpose))throw fail(400,"Invalid video purpose.");
  const customPrompt=req.body?.customPrompt;
  if(customPrompt!==undefined&&(typeof customPrompt!=="string"||!customPrompt.trim()||customPrompt.length>2000))throw fail(400,"Enter a prompt of 1–2000 characters.");
  const id=req.body?.productId;
  if(typeof id!=="string"||!/^gid:\/\/shopify\/Product\/\d+$/.test(id))throw fail(400,"Invalid product.");
  const regenerateFrom=req.body?.regenerateFrom;let previous=null,exclusions=[];
  if(regenerateFrom!==undefined){
   if(typeof regenerateFrom!=="string"||!uuid.test(regenerateFrom)||customPrompt!==undefined)throw fail(400,"Invalid concept refresh.");
   const {rows:[row]}=await db.query("select id,product,purpose,concepts from creatorvex.concept_sets where id=$1 and shop=$2",[regenerateFrom,req.shop]);
   if(!row||row.product?.id!==id||row.purpose!==purpose||!automaticConcepts(row.concepts))throw fail(404,"Previous concepts not found for this product and mode.");
   previous=row;
   const {rows:recent}=await db.query("select concepts from creatorvex.concept_sets where shop=$1 and product->>\x27id\x27=$2 and purpose=$3 and id<>$4 and concepts is not null and jsonb_typeof(concepts)=\x27array\x27 and jsonb_array_length(case when jsonb_typeof(concepts)=\x27array\x27 then concepts else \x27[]\x27::jsonb end)=4 order by created_at desc,id desc limit 5",[req.shop,id,purpose,row.id]);
   exclusions=historyConcepts([row.concepts,...recent.map(r=>r.concepts)]);
  }
  const {product:p}=await billingAdmin(req,"query($id:ID!){product(id:$id){"+productFields+"}}",{id});
  if(!p)throw fail(404,"Product not found.");
  const product=cleanProduct(p);if(!product.images.length)throw fail(400,"This product needs at least one Shopify-hosted photo.");if(purpose==="ugc"){const c=previous?previous.product.creator:req.body?.creator,options=ugcOptions(c);const avatar=await resolveCreator(db,req.shop,c.id);product.creator={id:avatar.id,name:avatar.name,gender:avatar.gender,age:avatar.age,image_url:avatar.image_url,...options};}
  const setId=await reserve(req.shop,async c=>{
    const {rows:[r]}=await c.query("select count(*)::int as n from creatorvex.concept_sets where shop=$1 and created_at > now()-interval '24 hours'",[req.shop]);
    if(r.n>=limit("DAILY_CONCEPT_LIMIT",20))throw fail(429,"Daily concept limit reached.");
    const {rows:[total]}=await c.query("select count(*)::int as n from creatorvex.concept_sets where created_at > now()-interval '24 hours'");
    if(total.n>=limit("GLOBAL_DAILY_CONCEPT_LIMIT",200))throw fail(429,"Studio daily capacity reached. Try again later.");
    const {rows:[row]}=await c.query("insert into creatorvex.concept_sets(shop,product,purpose) values($1,$2,$3) returning id",[req.shop,JSON.stringify(product),purpose]);return row.id
  });
  const concepts=customPrompt===undefined?await makeConcepts(product,purpose,product.creator,exclusions):[{title:"Custom prompt",style:"Custom",hook:"",storyboard:customPrompt.trim(),visual_direction:"",cta:"",customPrompt:customPrompt.trim()}];
  await db.query("update creatorvex.concept_sets set concepts=$1 where id=$2 and shop=$3",[JSON.stringify(concepts),setId,req.shop]);
  let includedPreviews=[];
  if(customPrompt===undefined){
   try{const profile=await shopProfile(req);includedPreviews=await reserve(req.shop,async c=>{await ensureAccount(c,req.shop,profile);return enqueueConceptPreviews(c,req.shop,setId,concepts.length)})}
   catch(e){console.warn("Could not queue included concept previews:",e.code||"error")}
  }
  res.json({id:setId,product,concepts,purpose,includedPreviews});
  if(includedPreviews.length)void previewWorker.drainAuto();
});
installQuality(app,db);
const publicJob="id,status,video_url,error,created_at,updated_at,concept_index,model_id,duration,aspect_ratio,resolution,publish_status,publish_error";
app.post("/api/creations/reuse",async(req,res)=>{
 const {kind,id}=req.body||{};
 if(!["video","image"].includes(kind)||typeof id!=="string"||!uuid.test(id))throw fail(400,"Invalid creation.");
 const query=kind==="video"
  ?"select c.id,c.product,c.purpose,c.concepts,j.concept_index,j.model_id,j.duration,j.aspect_ratio,j.resolution from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id and c.shop=j.shop where j.id=$1 and j.shop=$2 and j.status='completed' and j.video_url is not null"
  :"select c.id,c.product,c.purpose,c.concepts,p.concept_index,p.id as preview_id from creatorvex.scene_previews p join creatorvex.concept_sets c on c.id=p.concept_set_id and c.shop=p.shop where p.id=$1 and p.shop=$2 and p.status='completed' and p.image_bytes is not null";
 const {rows:[source]}=await db.query(query,[id,req.shop]);
 if(!source||!source.concepts?.[source.concept_index]||!PURPOSES.includes(source.purpose))throw fail(404,"Creation unavailable.");
 const {product:live}=await billingAdmin(req,"query($id:ID!){product(id:$id){id}}",{id:source.product.id});
 if(!live)throw fail(404,"The original product is no longer available.");
 // Reuse the saved concept and exact existing preview; no duplicate assets, credits or AI requests.
 // Refresh expired creator signatures in the original set under the wallet transaction lock.
 const set=await reserve(req.shop,async c=>{
  const {rows:[row]}=await c.query("select id,product,purpose,concepts from creatorvex.concept_sets where id=$1 and shop=$2 for update",[source.id,req.shop]);
  if(!row||!row.concepts?.[source.concept_index])throw fail(404,"Original concept unavailable.");
  if(row.purpose==="ugc"){
   try{await assertCreatorCurrent(c,req.shop,row.product.creator)}
   catch{
    const avatar=await resolveCreator(c,req.shop,row.product.creator?.id);
    row.product={...row.product,creator:{...row.product.creator,image_url:avatar.image_url}};
    await assertCreatorCurrent(c,req.shop,row.product.creator);
    await c.query("update creatorvex.concept_sets set product=$3 where id=$1 and shop=$2",[row.id,req.shop,JSON.stringify(row.product)]);
   }
  }
  return row;
 });
 res.json({...set,conceptIndex:source.concept_index,previewId:source.preview_id||null,videoSettings:kind==="video"?{modelId:source.model_id,duration:source.duration,aspectRatio:source.aspect_ratio,resolution:source.resolution}:null});
});
app.get("/api/creation-products",async(req,res)=>{
 const {page,offset,search}=libraryQuery(req.query);
 const {rows}=await db.query(productDirectorySql,[req.shop,search,PAGE_SIZE+1,offset]);
 const result=pageResult(rows,page);res.json({products:result.items,page:result.page,hasNext:result.hasNext});
});
app.get("/api/jobs",async(req,res)=>{
 const {page,offset,productId}=libraryQuery(req.query);
 const {rows}=await db.query("select j.id,j.status,j.video_url,j.error,j.created_at,j.updated_at,j.concept_index,j.model_id,j.duration,j.aspect_ratio,j.resolution,j.publish_status,j.publish_error,c.product->>'title' as product_title,c.concepts->j.concept_index->>'title' as concept_title from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id and c.shop=j.shop where j.shop=$1 and ($2::text is null or c.product->>'id'=$2) order by j.created_at desc,j.id desc limit $3 offset $4",[req.shop,productId,PAGE_SIZE+1,offset]);
 const result=pageResult(rows,page);res.json({jobs:result.items,page:result.page,hasNext:result.hasNext});
});
app.post("/api/jobs",async(req,res)=>{
  const {conceptSetId,conceptIndex,idempotencyKey}=req.body||{};
  let s;try{s=settings(req.body||{})}catch(e){throw fail(400,e.message)}
  if(!uuid.test(conceptSetId||"")||!uuid.test(idempotencyKey||"")||!Number.isInteger(conceptIndex)||conceptIndex<0||conceptIndex>3)throw fail(400,"Invalid selection.");
  // Recheck the live Shopify grant before reserving any paid video request.
  const profile=await shopProfile(req),plan=await walletPlan(req);
  const {job,set,existing,sceneDirection,finalPlan}=await reserve(req.shop,async c=>{
    await ensureAccount(c,req.shop,profile);await syncMonthlyCredits(c,req.shop,plan);
    const allowMonthly=plan.available!==false&&plan.pro;
    const {credits:balance}=await walletBalance(c,req.shop,{allowMonthly});
    const previous=await c.query("select "+publicJob+" from creatorvex.jobs where shop=$1 and idempotency_key=$2",[req.shop,idempotencyKey]);
    if(previous.rows[0])return {job:previous.rows[0],existing:true};
    if(req.body.expectedCredits!==s.credits)throw fail(409,"Credit price changed. Reload the app and confirm the new price.");
    if(balance<generationCredits(s.credits))throw fail(402,"Not enough credits. This video needs "+s.credits+" credits.");
    const {rows:[set]}=await c.query("select * from creatorvex.concept_sets where id=$1 and shop=$2",[conceptSetId,req.shop]);
    if(!set?.concepts?.[conceptIndex])throw fail(404,"Concept not found.");
    const usage=req.body.previewUsage??(req.body.previewId?"prompt_only":"none");
    if(!["none","prompt_only","add_preview","replace_creator","replace_product"].includes(usage))throw fail(400,"Invalid preview usage.");
    const preview=usage==="none"?{direction:"",url:null}:await resolvePreviewReference(c,req.shop,conceptSetId,conceptIndex,req.body.previewId,req.body.previewReferenceUrl,usage);
    const sceneDirection=preview.direction;
    let finalPlan;
    try{finalPlan=referencePlan(set.product,s.model,set.purpose,usage,req.body.replaceProductIndex,preview.url,req.body.removedProductIndices??[]);
     if(req.body.confirmedFinalReferences!==undefined||usage==="add_preview"||usage.startsWith("replace_")||req.body.removedProductIndices!==undefined)confirmPlan(finalPlan,req.body);
     else{const refs=s.model.mode==="first_frame"?set.product.images.slice(0,1):set.product.images.slice(0,3);if(JSON.stringify(req.body.confirmedImages)!==JSON.stringify(refs))throw Error("Confirm the exact product reference photos before generating.");if(set.purpose==="ugc")assertUgcConfirmation(set.product,s,req.body);}
    }catch(e){throw fail(400,e.message)}
    if(set.purpose==="ugc"){if(s.audio!==true)throw fail(400,"UGC requires audio.");await assertCreatorCurrent(c,req.shop,set.product.creator);}
    const {rows:[job]}=await c.query("insert into creatorvex.jobs(shop,concept_set_id,concept_index,idempotency_key,status,model_id,duration,aspect_ratio,resolution) values($1,$2,$3,$4,'submitting',$5,$6,$7,$8) returning "+publicJob,[req.shop,conceptSetId,conceptIndex,idempotencyKey,s.model.id,s.duration,s.ratio,s.resolution]);await debitCredits(c,req.shop,job.id,s.credits,{allowMonthly});return {job,set,existing:false,sceneDirection,finalPlan}
  });
  if(existing)return res.json(job);
  let prompt;
  try{prompt=set.concepts[conceptIndex].customPrompt||await makePrompt(set.product,set.concepts[conceptIndex],s,set.purpose);if(sceneDirection)prompt+="\nApproved scene direction: "+sceneDirection;if(set.purpose==="ugc"||finalPlan.some(e=>e.role==="preview"))prompt=referenceInstructions(finalPlan,set.purpose,set.product,s.model.mode==="first_frame")+prompt}
  catch{
    await reserve(req.shop,async c=>{
      const updated=await c.query("update creatorvex.jobs set status='failed',error='Prompt generation failed; credits returned',updated_at=now() where id=$1 and shop=$2 and status='submitting'",[job.id,req.shop]);
      if(updated.rowCount)await refundBeforeSubmission(c,req.shop,job.id);
    });
    throw fail(502,"Prompt generation failed. No video was submitted.")
  }
  const prepared=await db.query("update creatorvex.jobs set prompt=$1,updated_at=now() where id=$2 and shop=$3 and status='submitting'",[prompt,job.id,req.shop]);
  if(!prepared.rowCount)throw fail(409,"Generation state changed. Contact support before retrying.");
  try{
    const r=await submitVideo(set.product,prompt,s,set.purpose,finalPlan.map(e=>e.url));
    if(typeof r.request_id!=="string"||!r.request_id)throw Error("Missing request ID");
    const state=normalizeStatus(r)||{status:"queued",video_url:null,error:null};
    const row=await reserve(req.shop,c=>persistVideoState(c,req.shop,job.id,state,{providerId:r.request_id,initial:true}));
    res.status(202).json(row||job)
  }catch(e){
    if(rejectedVideo(e)){const row=await reserve(req.shop,c=>persistVideoState(c,req.shop,job.id,{status:"failed",error:"Provider rejected the video request"},{initial:true}));if(row)return res.status(202).json(row)}
    await db.query("update creatorvex.jobs set status='submission_unknown',error='Submission could not be confirmed; do not retry automatically.',updated_at=now() where id=$1 and shop=$2 and status='submitting'",[job.id,req.shop]);
    res.status(502).json({error:"Video submission could not be confirmed. Check My Creations before trying again."})
  }
});
app.get("/api/jobs/:id",async(req,res)=>{
  if(!uuid.test(req.params.id))throw fail(400,"Invalid job.");
  const {rows:[job]}=await db.query("select "+publicJob+",provider_id from creatorvex.jobs where id=$1 and shop=$2",[req.params.id,req.shop]);
  if(!job)throw fail(404,"Creation not found.");
  if(job.status==="submitting"&&Date.now()-new Date(job.updated_at).getTime()>180000){
    const {rows:[row]}=await db.query("update creatorvex.jobs set status='submission_unknown',error='Submission interrupted; check with support.',updated_at=now() where id=$1 and shop=$2 and status='submitting' returning "+publicJob,[job.id,req.shop]);
    if(row)return res.json(row);
  }
  if(job.provider_id&&["queued","in_progress"].includes(job.status)){
    try{
      const state=normalizeStatus(await getVideo(job.provider_id));
      if(state){
        const row=await reserve(req.shop,c=>persistVideoState(c,req.shop,job.id,state));if(row)return res.json(row);
      }
    }catch{ /* Temporary polling failure: retain state, retry on next poll. */ }
  }
  if(["failed","nsfw","canceled"].includes(job.status)){await reserve(req.shop,c=>recoverVideoRefunds(c,req.shop,job.id));const {rows:[latest]}=await db.query("select "+publicJob+" from creatorvex.jobs where id=$1 and shop=$2",[job.id,req.shop]);if(latest)return res.json(latest)}
  delete job.provider_id;res.json(job)
});
// Merchant-triggered only. Source and product are read from the authenticated shop's job.
app.get("/api/jobs/:id/download",async(req,res)=>{
 if(!uuid.test(req.params.id))throw fail(400,"Invalid job.");
 const {rows:[job]}=await db.query("select id,video_url from creatorvex.jobs where id=$1 and shop=$2 and status='completed' and video_url is not null",[req.params.id,req.shop]);
 if(!job)throw fail(404,"Completed video not found.");
 const plan=await walletPlan(req);
 if(plan.available===false)throw fail(503,"Shopify billing verification unavailable. Try again later.");
 await sendVideoDownload(job,res,plan.pro===true);
});
// Publishing retains online staff authorization. Only a rejected, pre-mutation
// token exchange is eligible for the App Bridge session retry.
async function publishingAdmin(req){
 return createPublishingAdmin({exchange:()=>exchange(req),graphql:(token,q,v)=>graphqlWithToken(req.shop,token,q,v),log:(stage,code)=>console.warn("Shopify publishing request rejected",{shop:req.shop,jobId:req.params.id,stage,code})});
}
async function showcaseJob(req){
  if(!uuid.test(req.params.id))throw fail(400,"Invalid job.");
  const {rows:[job]}=await db.query("select j.shopify_file_id,j.publish_status,j.publish_error,c.product->>'id' as product_id from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id where j.id=$1 and j.shop=$2 and j.status='completed'",[req.params.id,req.shop]);
  if(!job)throw fail(404,"Completed video not found.");
  return job;
}
app.get("/api/jobs/:id/showcase",async(req,res)=>{
  const job=await showcaseJob(req);
  const {config}=await getShowcase((q,v)=>admin(req,q,v),job.product_id);
  res.json({layout:config.layout,added:config.videos.some(v=>v.id===job.shopify_file_id),count:showcaseCount(config),publishStatus:job.publish_status,publishError:job.publish_error,billing:await currentPlan(req,true)});
});
app.post("/api/jobs/:id/showcase",async(req,res)=>{
  const job=await showcaseJob(req),action=req.body?.action;
  if(!["remove","layout"].includes(action))throw fail(400,"Invalid action.");
  if(action==="layout")await requirePro(req);
  const config=await updateShowcase((q,v)=>admin(req,q,v),job.product_id,{action,layout:req.body?.layout,fileId:job.shopify_file_id});
  res.json({layout:config.layout,added:config.videos.some(v=>v.id===job.shopify_file_id),count:showcaseCount(config)});
});
app.post("/api/jobs/:id/gallery/remove",async(req,res)=>{
 const job=await showcaseJob(req);
 if(!job.shopify_file_id||job.publish_status!=="published")throw fail(409,"This video is not marked as added to the product gallery.");
 // Use the staff member's online token, and only the file and product owned by this job.
 const a=await publishingAdmin(req);
 await removeGalleryReference(a,job.product_id,job.shopify_file_id);
 await db.query("update creatorvex.jobs set publish_status='ready',publish_error=null where id=$1 and shop=$2 and shopify_file_id=$3 and publish_status='published'",[req.params.id,req.shop,job.shopify_file_id]);
 res.json({status:"ready",galleryPublished:false});
});
app.post("/api/jobs/:id/publish",async(req,res)=>{
  if(!uuid.test(req.params.id))throw fail(400,"Invalid job.");
  const id=req.params.id,shop=req.shop;
  const destination=req.body?.destination??"gallery",layout=req.body?.layout??"carousel";
  if(!["gallery","showcase"].includes(destination)||!layouts.includes(layout))throw fail(400,"Invalid publishing option.");
  if(destination==="showcase"){console.info("Video showcase publish requested",{shop,jobId:id});await requirePro(req)}
  const {rows:[job]}=await db.query("select j.*,c.product->>'id' as product_id,c.product->>'title' as product_title from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id where j.id=$1 and j.shop=$2",[id,shop]);
  if(!job||job.status!=="completed"||!job.video_url)throw fail(404,"Completed video not found.");
  if(destination==="gallery"&&job.publish_status==="published")return res.json({status:"published"});
  if(["uploading","linking","unknown"].includes(job.publish_status))return res.json({status:job.publish_status,error:"An upload or association may already be in progress. Do not retry blindly; check Shopify Files or contact support."});
  // Acquire the online token once, before any file claim or external mutation.
  const a=await publishingAdmin(req);
  const scopes=await a("query { currentAppInstallation { accessScopes { handle } } }",{});
  const granted=new Set(scopes.currentAppInstallation?.accessScopes?.map(x=>x.handle));
  if(!granted.has("write_products")||!granted.has("write_files"))throw fail(403,"Approve the updated Shopify permissions (write_products and write_files) first.");
  const product=await a("query($id:ID!){product(id:$id){id}}",{id:job.product_id});
  if(!product.product)throw fail(404,"Original product no longer exists.");
  const update=async(status,error=null,fileId=null)=>db.query("update creatorvex.jobs set publish_status=$1,publish_error=$2,shopify_file_id=coalesce($3,shopify_file_id) where id=$4 and shop=$5",[status,error,fileId,id,shop]);
  let fileId=job.shopify_file_id;
  if(!fileId){
    const claim=await db.query("update creatorvex.jobs set publish_status='uploading',publish_error=null where id=$1 and shop=$2 and publish_status in ('not_published','failed') and shopify_file_id is null returning id",[id,shop]);
    if(!claim.rowCount)return res.json({status:"uploading"});
    let resourceUrl;
    try{resourceUrl=await stageVideo(job.video_url,id,a)}
    catch(e){await update("failed","Video upload failed before Shopify file creation. The source URL may have expired.");throw fail(502,"Unable to stage video. Check the original video is still available.")}
    try{
      const data=await a("mutation($files:[FileCreateInput!]!){fileCreate(files:$files){files{id fileStatus} userErrors{message}}}",{files:[{originalSource:resourceUrl,contentType:"VIDEO",alt:(job.product_title+" - AI product video").slice(0,200),filename:"creatorvex-"+id+".mp4",duplicateResolutionMode:"RAISE_ERROR"}]});
      const result=data.fileCreate;
      if(result.userErrors?.length){await update("failed","Shopify rejected the video file.");throw fail(422,"Shopify rejected video: "+result.userErrors[0].message)}
      fileId=result.files?.[0]?.id;
      if(!fileId)throw Error("Missing file ID");
      await update("processing",null,fileId);
      return res.json({status:"processing"});
    }catch(e){if(e.statusCode===422)throw e;await update("unknown","File creation could not be confirmed.");throw fail(502,"Shopify file creation could not be confirmed. Check Shopify Files before retrying.")}
  }
  const check=await a("query($id:ID!){node(id:$id){... on Video{id fileStatus sources{url mimeType height} preview{image{url}}}}}",{id:fileId});
  if(!check.node){await update("failed","Shopify video file not found. Check Shopify Files before retrying.");return res.json({status:"failed",error:"Shopify video file not found. Check Shopify Files before retrying."})}
  const status=check.node.fileStatus;
  if(status==="FAILED"){await update("failed","Shopify video processing failed.");return res.json({status:"failed",error:"Shopify video processing failed."})}
  if(status!=="READY")return res.json({status:"processing"});
  if(destination==="showcase"){
    let video;try{video=videoEntry(check.node,job.product_title)}catch(e){if(e.statusCode===409)return res.json({status:"processing"});throw e}
    await updateShowcase(a,job.product_id,{action:"add",layout,fileId,video});
    // Verify persistence in the same Shopify field used when reopening the panel.
    let config;
    for(let i=0;i<3;i++){config=(await getShowcase(a,job.product_id)).config;if(config.videos.some(v=>v.id===fileId))break;if(i<2)await new Promise(r=>setTimeout(r,500))}
    if(!config?.videos.some(v=>v.id===fileId))throw fail(502,"Shopify has not confirmed the showcase update. Reopen or retry; the uploaded file will be reused.");
    await db.query("update creatorvex.jobs set publish_status='ready',publish_error=null where id=$1 and shop=$2 and publish_status in ('processing','failed')",[id,shop]);
    console.info("Video showcase publish verified",{shop,jobId:id,count:showcaseCount(config)});
    return res.json({status:"showcase_published",added:true,layout:config.layout,count:showcaseCount(config)});
  }
  console.info("Video gallery association requested",{shop,jobId:id});
  const claim=await db.query("update creatorvex.jobs set publish_status='linking' where id=$1 and shop=$2 and publish_status in ('processing','failed','ready') returning id",[id,shop]);
  if(!claim.rowCount)return res.json({status:"linking"});
  try{
    const result=(await a("mutation($files:[FileUpdateInput!]!){fileUpdate(files:$files){files{id} userErrors{code message}}}",{files:[{id:fileId,referencesToAdd:[job.product_id]}]})).fileUpdate;
    if(isRetryableFileState(result)){await update("ready");return res.json({status:"processing"})}
    if(result?.userErrors?.length){await update("failed","Shopify could not associate the video.");throw fail(422,"Shopify: "+result.userErrors[0].message)}
    if(!result?.files?.some(f=>f.id===fileId))throw Error("Missing linked file");
    await update("published");console.info("Video gallery association confirmed",{shop,jobId:id});return res.json({status:"published"});
  }catch(e){if(e.statusCode===422)throw e;await update("unknown","Association could not be confirmed.");throw fail(502,"Check the product gallery before retrying.")}
});

app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  if(err.retryShopifySession===true){
    // Shopify's documented stale ID token recovery. This marker is emitted
    // only before a publishing operation has claimed or mutated anything.
    res.set("X-Shopify-Retry-Invalid-Session-Request","1");
    return res.status(401).json({error:"Shopify session expired. Refreshing authorization.",code:"SHOPIFY_SESSION_RETRY"});
  }
  const code=Number.isInteger(err.statusCode)&&err.statusCode>=400&&err.statusCode<600?err.statusCode:err.httpStatus===401||err.httpStatus===403?403:err.httpStatus?502:500;
  console.error("Request failed",req.method,req.path,code,err?.httpStatus||err?.code||err?.name||"error",req.shop||"unauthenticated");
  res.status(code).json({error:code===500?"Something went wrong. Please try again.":err.message})
});
// Reconcile submitted videos even if the merchant closes the app. No retries of generation itself.
let checkingVideos=false;
async function checkPendingVideos(){
 if(checkingVideos)return;checkingVideos=true;
 try{
  const {rows}=await db.query("select j.id,j.shop,j.provider_id from creatorvex.jobs j join creatorvex.shop_accounts a on a.shop=j.shop and a.uninstalled_at is null where j.status in ('queued','in_progress') and j.provider_id is not null and j.updated_at<now()-interval '25 seconds' order by j.updated_at limit 12");
  for(let i=0;i<rows.length;i+=3)await Promise.allSettled(rows.slice(i,i+3).map(async j=>{
   try{const state=normalizeStatus(await getVideo(j.provider_id));if(state)await reserve(j.shop,c=>persistVideoState(c,j.shop,j.id,state));}
   catch{await db.query("update creatorvex.jobs set updated_at=now() where id=$1 and shop=$2 and status in ('queued','in_progress')",[j.id,j.shop]).catch(()=>{})}
  }));
 }catch{}finally{checkingVideos=false}
}
setInterval(()=>void checkPendingVideos(),30000).unref();
app.listen(Number(process.env.PORT)||3000,"0.0.0.0",()=>console.log("CreatorVex ready"));
