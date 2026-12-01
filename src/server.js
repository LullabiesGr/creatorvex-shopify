import {publicModels,PURPOSES,settings} from "./models.js";
import {stageVideo} from "./publish.js";
import {createBilling,pricingUrl,proxyShop} from "./billing.js";
import {ensureAccount,debitCredits,refundBeforeSubmission,CREDIT_VALUE_CENTS,generationCredits} from "./credits.js";
import {getShowcase,updateShowcase,videoEntry,layouts} from "./showcase.js";
import express from "express";
import {validateShopifyToken} from "./auth.js";
import pg from "pg";
import {createHmac,timingSafeEqual} from "node:crypto";
import {readFile} from "node:fs/promises";
import {makeConcepts,makePrompt,submitVideo,getVideo,normalizeStatus,jsonRequest} from "./providers.js";
const app=express(), {Pool}=pg;
const required=["SHOPIFY_API_KEY","SHOPIFY_API_SECRET","OPENAI_API_KEY","HF_KEY","DATABASE_URL"];
for(const k of required)if(!process.env[k]?.trim())throw new Error("Missing "+k);
const db=new Pool({connectionString:process.env.DATABASE_URL,max:8});
const billing=createBilling();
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
  // No customer or order data is collected. Delete stored product history at shop redact.
  if(topic==="app/uninstalled")await reserve(shop,async c=>{await c.query("update creatorvex.shop_accounts set uninstalled_at=now(),email=null,store_name=null where shop=$1",[shop])});
  if(topic==="shop/redact")await reserve(shop,async c=>{
    await c.query("delete from creatorvex.concept_sets where shop=$1",[shop]);
    await c.query("delete from creatorvex.shop_accounts where shop=$1",[shop]);
  });
  return res.sendStatus(200);
});
app.use(express.json({limit:"32kb"}));
app.use("/static",express.static(new URL("../public/",import.meta.url).pathname,{index:false}));
app.get("/",async(req,res)=>{
  const key=process.env.SHOPIFY_API_KEY.trim();
  if(!/^[a-zA-Z0-9_-]+$/.test(key))return res.sendStatus(500);
  const shop=typeof req.query.shop==="string"&&shopPattern.test(req.query.shop)?req.query.shop:null;
  res.set("Content-Security-Policy","frame-ancestors https://admin.shopify.com "+(shop?"https://"+shop:"https://*.myshopify.com")+";");
  res.type("html").send((await readFile(new URL("../public/index.html",import.meta.url),"utf8")).replace("__SHOPIFY_API_KEY__",key));
});
// Public storefront access is bound to Shopify's signed app-proxy request.
app.get("/proxy/showcase-access",async(req,res)=>{
 const shop=proxyShop(req.originalUrl,process.env.SHOPIFY_API_SECRET.trim());
 if(!shop)return res.status(401).json({pro:false});
 const {rows:[account]}=await db.query("select shopify_id from creatorvex.shop_accounts where shop=$1 and uninstalled_at is null",[shop]);
 if(!account)return res.json({pro:false});
 const state=await billing.status(account.shopify_id);
 res.json({pro:state.pro});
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
async function exchange(req){
  const base="https://"+req.shop;
  const {access_token}=await jsonRequest(base+"/admin/oauth/access_token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({client_id:process.env.SHOPIFY_API_KEY.trim(),client_secret:process.env.SHOPIFY_API_SECRET.trim(),grant_type:"urn:ietf:params:oauth:grant-type:token-exchange",subject_token:req.token,subject_token_type:"urn:ietf:params:oauth:token-type:id_token",requested_token_type:"urn:shopify:params:oauth:token-type:online-access-token"})});
  if(!access_token)throw fail(401,"Shopify installation or session is not authorized.");
  return access_token;
}
async function admin(req,query,variables){
  const base="https://"+req.shop;
  const access_token=await exchange(req);
  const r=await jsonRequest(base+"/admin/api/"+(process.env.SHOPIFY_API_VERSION||"2026-10")+"/graphql.json",{method:"POST",headers:{"Content-Type":"application/json","X-Shopify-Access-Token":access_token},body:JSON.stringify({query,variables})});
  if(r.errors?.length||!r.data)throw new Error("Shopify product query failed");
  return r.data;
}
const productFields="id title description vendor productType images(first:3){nodes{url}}";
function cleanProduct(p){
  const images=(p.images?.nodes||[]).map(x=>x.url).filter(x=>{try{const u=new URL(x);return u.protocol==="https:"&&u.hostname==="cdn.shopify.com"}catch{return false}});
  return {id:p.id,title:p.title,description:(p.description||"").slice(0,4000),vendor:p.vendor,productType:p.productType,images};
}
app.get("/api/products",async(req,res)=>{
  const after=typeof req.query.after==="string"?req.query.after:null;
  const query=typeof req.query.q==="string"?req.query.q.slice(0,120):null;
  const data=await admin(req,"query($after:String,$q:String){products(first:24,after:$after,query:$q){nodes{"+productFields+"}pageInfo{hasNextPage endCursor}}}",{after,q:query});
  res.json({products:data.products.nodes.map(cleanProduct),pageInfo:data.products.pageInfo});
});
async function reserve(shop,fn){
  const client=await db.connect();
  try{await client.query("begin");await client.query("select pg_advisory_xact_lock(726613, 1)");await client.query("select pg_advisory_xact_lock(hashtext($1))",[shop]);const result=await fn(client);await client.query("commit");return result}
  catch(e){await client.query("rollback");throw e}finally{client.release()}
}
async function shopProfile(req){
 const {shop}=await admin(req,"query { shop { id name email myshopifyDomain } }",{});
 return shop;
}
async function currentPlan(req,fresh=false){
 const profile=await shopProfile(req);
 const state=await billing.status(profile.id,{fresh});
 return {...state,pricingUrl:pricingUrl(req.shop)};
}
async function requirePro(req){
 const state=await currentPlan(req,true);
 if(!state.available)throw fail(503,"Shopify billing verification is not available. Try again later.");
 if(!state.pro)throw fail(403,"CreatorVex Pro is required for the Video Showcase.");
}
app.get("/api/billing",async(req,res)=>res.json(await currentPlan(req,true)));
app.get("/api/account",async(req,res)=>{
 const profile=await shopProfile(req);
 const credits=await reserve(req.shop,c=>ensureAccount(c,req.shop,profile));
 res.json({credits,creditValueCents:CREDIT_VALUE_CENTS});
});
app.get("/api/models",(req,res)=>res.json({models:publicModels()}));
app.post("/api/concepts",async(req,res)=>{
  const purpose=req.body?.purpose??"advertising";if(!PURPOSES.includes(purpose))throw fail(400,"Invalid video purpose.");
  const id=req.body?.productId;
  if(typeof id!=="string"||!/^gid:\/\/shopify\/Product\/\d+$/.test(id))throw fail(400,"Invalid product.");
  const {product:p}=await admin(req,"query($id:ID!){product(id:$id){"+productFields+"}}",{id});
  if(!p)throw fail(404,"Product not found.");
  const product=cleanProduct(p);if(!product.images.length)throw fail(400,"This product needs at least one Shopify-hosted photo.");
  const setId=await reserve(req.shop,async c=>{
    const {rows:[r]}=await c.query("select count(*)::int as n from creatorvex.concept_sets where shop=$1 and created_at > now()-interval '24 hours'",[req.shop]);
    if(r.n>=limit("DAILY_CONCEPT_LIMIT",20))throw fail(429,"Daily concept limit reached.");
    const {rows:[total]}=await c.query("select count(*)::int as n from creatorvex.concept_sets where created_at > now()-interval '24 hours'");
    if(total.n>=limit("GLOBAL_DAILY_CONCEPT_LIMIT",200))throw fail(429,"Studio daily capacity reached. Try again later.");
    const {rows:[row]}=await c.query("insert into creatorvex.concept_sets(shop,product,purpose) values($1,$2,$3) returning id",[req.shop,JSON.stringify(product),purpose]);return row.id
  });
  const concepts=await makeConcepts(product,purpose);
  await db.query("update creatorvex.concept_sets set concepts=$1 where id=$2 and shop=$3",[JSON.stringify(concepts),setId,req.shop]);
  res.json({id:setId,product,concepts,purpose});
});
const publicJob="id,status,video_url,error,created_at,updated_at,concept_index,model_id,duration,aspect_ratio,resolution,publish_status,publish_error";
app.get("/api/jobs",async(req,res)=>{
  const {rows}=await db.query("select j.id,j.status,j.video_url,j.error,j.created_at,j.updated_at,j.concept_index,j.model_id,j.duration,j.aspect_ratio,j.resolution,j.publish_status,j.publish_error,c.product->>'title' as product_title,c.concepts->j.concept_index->>'title' as concept_title from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id where j.shop=$1 order by j.created_at desc limit 50",[req.shop]);res.json({jobs:rows})
});
app.post("/api/jobs",async(req,res)=>{
  const {conceptSetId,conceptIndex,idempotencyKey}=req.body||{};
  let s;try{s=settings(req.body||{})}catch(e){throw fail(400,e.message)}
  if(!uuid.test(conceptSetId||"")||!uuid.test(idempotencyKey||"")||!Number.isInteger(conceptIndex)||conceptIndex<0||conceptIndex>3)throw fail(400,"Invalid selection.");
  // Recheck the live Shopify grant before reserving any paid video request.
  const profile=await shopProfile(req);
  const {job,set,existing}=await reserve(req.shop,async c=>{
    const balance=await ensureAccount(c,req.shop,profile);
    const previous=await c.query("select "+publicJob+" from creatorvex.jobs where shop=$1 and idempotency_key=$2",[req.shop,idempotencyKey]);
    if(previous.rows[0])return {job:previous.rows[0],existing:true};
    if(req.body.expectedCredits!==s.credits)throw fail(409,"Credit price changed. Reload the app and confirm the new price.");
    if(balance<generationCredits(s.credits))throw fail(402,"Not enough credits. This video needs "+s.credits+" credits.");
    const {rows:[set]}=await c.query("select * from creatorvex.concept_sets where id=$1 and shop=$2",[conceptSetId,req.shop]);
    if(!set?.concepts?.[conceptIndex])throw fail(404,"Concept not found.");
    const {rows:[r]}=await c.query("select count(*)::int as n from creatorvex.jobs where shop=$1 and created_at > now()-interval '24 hours'",[req.shop]);
    if(r.n>=limit("DAILY_VIDEO_LIMIT",3))throw fail(429,"Daily video limit reached.");
    const {rows:[total]}=await c.query("select count(*)::int as n from creatorvex.jobs where created_at > now()-interval '24 hours'");
    if(total.n>=limit("GLOBAL_DAILY_VIDEO_LIMIT",30))throw fail(429,"Studio daily video capacity reached. Try again later.");
    const {rows:[usage]}=await c.query("select coalesce(sum(duration*(case model_id when 'wan-prime' then 1 when 'kling-turbo' then 2 when 'kling4' then 3 else 4 end)),0)::int as n from creatorvex.jobs where created_at > now()-interval '24 hours'");
    if(usage.n+s.units*5>limit("GLOBAL_DAILY_VIDEO_UNITS",120)*5)throw fail(429,"Studio daily generation capacity reached.");
    const {rows:[job]}=await c.query("insert into creatorvex.jobs(shop,concept_set_id,concept_index,idempotency_key,status,model_id,duration,aspect_ratio,resolution) values($1,$2,$3,$4,'submitting',$5,$6,$7,$8) returning "+publicJob,[req.shop,conceptSetId,conceptIndex,idempotencyKey,s.model.id,s.duration,s.ratio,s.resolution]);await debitCredits(c,req.shop,job.id,s.credits);return {job,set,existing:false}
  });
  if(existing)return res.json(job);
  let prompt;
  try{prompt=await makePrompt(set.product,set.concepts[conceptIndex],s,set.purpose)}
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
    const r=await submitVideo(set.product,prompt,s,set.purpose);
    if(typeof r.request_id!=="string"||!r.request_id)throw Error("Missing request ID");
    const state=normalizeStatus(r)||{status:"queued",video_url:null,error:null};
    const {rows:[row]}=await db.query("update creatorvex.jobs set provider_id=$1,status=$2,video_url=$3,error=$4,updated_at=now() where id=$5 and shop=$6 returning "+publicJob,[r.request_id,state.status,state.video_url,state.error,job.id,req.shop]);
    res.status(202).json(row)
  }catch{
    await db.query("update creatorvex.jobs set status='submission_unknown',error='Submission could not be confirmed; do not retry automatically.',updated_at=now() where id=$1 and shop=$2",[job.id,req.shop]);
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
        const {rows:[row]}=await db.query("update creatorvex.jobs set status=$1,video_url=$2,error=$3,updated_at=now() where id=$4 and shop=$5 and status in ('queued','in_progress') returning "+publicJob,[state.status,state.video_url,state.error,job.id,req.shop]);if(row)return res.json(row);
      }
    }catch{ /* Temporary polling failure: retain state, retry on next poll. */ }
  }
  delete job.provider_id;res.json(job)
});
// Merchant-triggered only. Source and product are read from the authenticated shop's job.
async function showcaseJob(req){
  if(!uuid.test(req.params.id))throw fail(400,"Invalid job.");
  const {rows:[job]}=await db.query("select j.shopify_file_id,c.product->>'id' as product_id from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id where j.id=$1 and j.shop=$2 and j.status='completed'",[req.params.id,req.shop]);
  if(!job)throw fail(404,"Completed video not found.");
  return job;
}
app.get("/api/jobs/:id/showcase",async(req,res)=>{
  const job=await showcaseJob(req);
  const {config}=await getShowcase((q,v)=>admin(req,q,v),job.product_id);
  res.json({layout:config.layout,added:config.videos.some(v=>v.id===job.shopify_file_id),count:config.videos.length,billing:await currentPlan(req,true)});
});
app.post("/api/jobs/:id/showcase",async(req,res)=>{
  const job=await showcaseJob(req),action=req.body?.action;
  if(!["remove","layout"].includes(action))throw fail(400,"Invalid action.");
  if(action==="layout")await requirePro(req);
  const config=await updateShowcase((q,v)=>admin(req,q,v),job.product_id,{action,layout:req.body?.layout,fileId:job.shopify_file_id});
  res.json({layout:config.layout,added:config.videos.some(v=>v.id===job.shopify_file_id),count:config.videos.length});
});
app.post("/api/jobs/:id/publish",async(req,res)=>{
  if(!uuid.test(req.params.id))throw fail(400,"Invalid job.");
  const id=req.params.id,shop=req.shop;
  const destination=req.body?.destination??"gallery",layout=req.body?.layout??"carousel";
  if(!["gallery","showcase"].includes(destination)||!layouts.includes(layout))throw fail(400,"Invalid publishing option.");
  if(destination==="showcase")await requirePro(req);
  const {rows:[job]}=await db.query("select j.*,c.product->>'id' as product_id,c.product->>'title' as product_title from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id where j.id=$1 and j.shop=$2",[id,shop]);
  if(!job||job.status!=="completed"||!job.video_url)throw fail(404,"Completed video not found.");
  if(destination==="gallery"&&job.publish_status==="published")return res.json({status:"published"});
  if(["uploading","linking","unknown"].includes(job.publish_status))return res.json({status:job.publish_status,error:"An upload or association may already be in progress. Do not retry blindly; check Shopify Files or contact support."});
  const scopes=await admin(req,"query { currentAppInstallation { accessScopes { handle } } }",{});
  const granted=new Set(scopes.currentAppInstallation?.accessScopes?.map(x=>x.handle));
  if(!granted.has("write_products")||!granted.has("write_files"))throw fail(403,"Approve the updated Shopify permissions (write_products and write_files) first.");
  const product=await admin(req,"query($id:ID!){product(id:$id){id}}",{id:job.product_id});
  if(!product.product)throw fail(404,"Original product no longer exists.");
  const update=async(status,error=null,fileId=null)=>db.query("update creatorvex.jobs set publish_status=$1,publish_error=$2,shopify_file_id=coalesce($3,shopify_file_id) where id=$4 and shop=$5",[status,error,fileId,id,shop]);
  let fileId=job.shopify_file_id;
  if(!fileId){
    const claim=await db.query("update creatorvex.jobs set publish_status='uploading',publish_error=null where id=$1 and shop=$2 and publish_status in ('not_published','failed') and shopify_file_id is null returning id",[id,shop]);
    if(!claim.rowCount)return res.json({status:"uploading"});
    let resourceUrl;
    try{resourceUrl=await stageVideo(job.video_url,id,(q,v)=>admin(req,q,v))}
    catch(e){await update("failed","Video upload failed before Shopify file creation. The source URL may have expired.");throw fail(502,"Unable to stage video. Check the original video is still available.")}
    try{
      const data=await admin(req,"mutation($files:[FileCreateInput!]!){fileCreate(files:$files){files{id fileStatus} userErrors{message}}}",{files:[{originalSource:resourceUrl,contentType:"VIDEO",alt:(job.product_title+" - AI product video").slice(0,200),filename:"creatorvex-"+id+".mp4",duplicateResolutionMode:"RAISE_ERROR"}]});
      const result=data.fileCreate;
      if(result.userErrors?.length){await update("failed","Shopify rejected the video file.");throw fail(422,"Shopify rejected video: "+result.userErrors[0].message)}
      fileId=result.files?.[0]?.id;
      if(!fileId)throw Error("Missing file ID");
      await update("processing",null,fileId);
      return res.json({status:"processing"});
    }catch(e){if(e.statusCode===422)throw e;await update("unknown","File creation could not be confirmed.");throw fail(502,"Shopify file creation could not be confirmed. Check Shopify Files before retrying.")}
  }
  const check=await admin(req,"query($id:ID!){node(id:$id){... on Video{id fileStatus sources{url mimeType height} preview{image{url}}}}}",{id:fileId});
  const status=check.node?.fileStatus;
  if(status==="FAILED"){await update("failed","Shopify video processing failed.");return res.json({status:"failed",error:"Shopify video processing failed."})}
  if(status!=="READY")return res.json({status:"processing"});
  if(destination==="showcase"){
    const video=videoEntry(check.node,job.product_title);
    const config=await updateShowcase((q,v)=>admin(req,q,v),job.product_id,{action:"add",layout,fileId,video});
    await db.query("update creatorvex.jobs set publish_status='ready',publish_error=null where id=$1 and shop=$2 and publish_status='processing'",[id,shop]);
    return res.json({status:"showcase_published",layout:config.layout,count:config.videos.length});
  }
  const claim=await db.query("update creatorvex.jobs set publish_status='linking' where id=$1 and shop=$2 and publish_status in ('processing','failed','ready') returning id",[id,shop]);
  if(!claim.rowCount)return res.json({status:"linking"});
  try{
    const result=(await admin(req,"mutation($files:[FileUpdateInput!]!){fileUpdate(files:$files){files{id} userErrors{message}}}",{files:[{id:fileId,referencesToAdd:[job.product_id]}]})).fileUpdate;
    if(result.userErrors?.length){await update("failed","Shopify could not associate the video.");throw fail(422,"Shopify: "+result.userErrors[0].message)}
    if(!result.files?.some(f=>f.id===fileId))throw Error("Missing linked file");
    await update("published");return res.json({status:"published"});
  }catch(e){if(e.statusCode===422)throw e;await update("unknown","Association could not be confirmed.");throw fail(502,"Check the product gallery before retrying.")}
});

app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  const code=Number.isInteger(err.statusCode)&&err.statusCode>=400&&err.statusCode<600?err.statusCode:500;
  console.error("Request failed",req.method,req.path,code);
  res.status(code).json({error:code===500?"Something went wrong. Please try again.":err.message})
});
app.listen(Number(process.env.PORT)||3000,"0.0.0.0",()=>console.log("CreatorVex ready"));
