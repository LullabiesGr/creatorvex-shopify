import {syncMonthlyCredits} from "./monthly-credits.js";
import {createHmac,timingSafeEqual} from "node:crypto";
import {jsonRequest,getVideo} from "./providers.js";
import {ensureAccount,debitCredits,refundBeforeSubmission} from "./credits.js";
import {lookup} from "node:dns/promises";
export const SOUL_MODEL="higgsfield-ai/soul/v2/standard";
export const CREATOR_COST=1;
export const FREE_CREATOR_LIMIT=2;
export function creatorQuota(rows,plan){
 const used=rows.filter(r=>!r.is_default&&["submitting","queued","in_progress","completed"].includes(r.status)).length;
 const limit=plan?.pro===true?null:FREE_CREATOR_LIMIT;
 return {used,limit,pro:plan?.pro===true,available:plan?.available!==false,canCreate:limit===null||used<limit};
}
export function assertCreatorQuota(rows,plan){const quota=creatorQuota(rows,plan);if(!quota.canCreate){if(!quota.available)throw fail(503,"Shopify billing verification unavailable. Try again later.");throw fail(403,"Free includes 2 personal creators. Delete one or upgrade to CreatorVex Pro for unlimited creators.");}return quota;}
export const UGC_MODELS=Object.freeze({"wan-prime":4,"seedance25":4});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
const active=["submitting","queued","in_progress"];
const fields="id,name,gender,age,is_default,status,credits_charged,error_message,created_at,updated_at,encode(sha256(image_bytes),'hex') as digest";
const scoped="(shop=$2 or (is_default and shop is null)) and deleted_at is null";
const str=(v,max,required=false)=>{if(v===undefined&&!required)return "";if(typeof v!=="string"||v.length>max||required&&!v.trim())throw fail(400,"Invalid creator details.");return v.trim()};
export function creatorInput(b={}){
 const name=str(b.name,80,true),gender=str(b.gender,40,true),age=Number(b.age);
 if(!["woman","man","non-binary"].includes(gender)||!Number.isInteger(age)||age<18||age>100)throw fail(400,"Choose an adult creator (18–100).");
 const appearance=str(b.appearance,300),hair=str(b.hair,200),clothing=str(b.clothing,200),custom=str(b.customPrompt,1000);
 const skinTone=str(b.skinTone,100),eyeColor=str(b.eyeColor,100),hairColor=str(b.hairColor,100);
 const details=[["Overall appearance",appearance],["Skin tone",skinTone],["Eye color",eyeColor],["Hair color",hairColor],["Hair style",hair],["Clothing",clothing],["Additional creative direction",custom]].filter(([,v])=>v).map(([label,v])=>label+": "+v+".").join(" ");
 const prompt="Photorealistic reference portrait of a fictional adult AI creator, age "+age+", gender "+gender+". Natural face, clear front-facing head and upper body, neutral expression, realistic skin texture, soft daylight, uncluttered background, single person, no logos or text. "+(details?details+" ":"Choose natural, visually coherent characteristics. ")+"The subject must remain a fictional adult; do not imitate a named real person.";
 return {name,gender,age,prompt};
}
export function soulPayload(prompt){return {prompt,resolution:"1080p",aspect_ratio:"3:4",batch_size:1,enhance_prompt:true}}
const baseOrigin=()=>{const u=new URL(process.env.SHOPIFY_APP_URL||"https://creatorvex-shopify.onrender.com");if(u.protocol!=="https:"||u.username||u.password)throw Error("Invalid app origin");return u.origin};
const sign=(id,digest,exp,secret)=>createHmac("sha256",secret).update("creator-image:v1:"+id+":"+digest+":"+exp).digest("hex");
export function imageLink(row,secret=process.env.SHOPIFY_API_SECRET.trim(),origin=baseOrigin(),now=Date.now()){
 if(!row.digest||row.status!=="completed")return null;
 const exp=Math.floor(now/1000)+86400;
 return origin+"/creator-image/"+row.id+"?v="+row.digest+"&e="+exp+"&sig="+sign(row.id,row.digest,exp,secret);
}
export function checkImageLink(id,digest,exp,sig,secret,now=Date.now()){
 if(!uuid.test(id)||typeof digest!=="string"||!/^[a-f0-9]{64}$/.test(digest)||typeof exp!=="string"||!/^\d{1,12}$/.test(exp)||Number(exp)<=Math.floor(now/1000)||typeof sig!=="string"||!/^[a-f0-9]{64}$/.test(sig))return false;
 return timingSafeEqual(Buffer.from(sig,"hex"),Buffer.from(sign(id,digest,exp,secret),"hex"));
}
function view(row){const {digest,...out}=row;return {...out,image_url:imageLink(row)}}
export function ugcRefs(product,s){
 const imgs=product.images;
 if(!Array.isArray(imgs)||imgs.length<1||imgs.length>3||!product.creator?.image_url||!s.model.audio||s.audio!==true||s.model.mode!=="reference"||!(UGC_MODELS[s.model.id]>=imgs.length+1))throw fail(400,"Choose a compatible audio-capable UGC model with all references.");
 return [...imgs,product.creator.image_url];
}
export function assertUgcConfirmation(product,s,b){
 const refs=ugcRefs(product,s);
 if(b.referencesConfirmed!==true||JSON.stringify(b.confirmedImages)!==JSON.stringify(product.images)||b.confirmedCreatorImage!==product.creator.image_url)throw fail(400,"Confirm the exact product and creator reference images.");
 return refs;
}
export function referencePrompt(product,prompt){
 return "Reference mapping: "+product.images.map((_,i)=>"image "+(i+1)).join(", ")+" = the exact product, packaging and label; image "+(product.images.length+1)+" = the fictional adult AI creator identity only. Preserve the creator's face, hair and recognizable appearance; preserve the product's exact shape, colors and label. Spoken language: "+product.creator.language+". Environment: "+product.creator.environment+". Presentation style: "+product.creator.style+". Do not claim real customer experience. "+prompt;
}
export async function resolveCreator(db,shop,id){
 if(typeof id!=="string"||!uuid.test(id))throw fail(400,"Select an AI creator.");
 const {rows:[row]}=await db.query("select "+fields+" from creatorvex.ai_creators where id=$1 and "+scoped+" and status='completed'",[id,shop]);
 if(!row)throw fail(404,"Creator unavailable.");
 return view(row);
}
export async function assertCreatorCurrent(db,shop,creator){
 const u=new URL(creator.image_url);
 if(u.origin!==baseOrigin()||u.pathname!=="/creator-image/"+creator.id||!checkImageLink(creator.id,u.searchParams.get("v"),u.searchParams.get("e"),u.searchParams.get("sig"),process.env.SHOPIFY_API_SECRET.trim()))throw fail(409,"Creator reference expired. Reopen the product and confirm fresh references.");
 const {rows:[row]}=await db.query("select encode(sha256(image_bytes),'hex') as digest from creatorvex.ai_creators where id=$1 and "+scoped+" and status='completed' for share",[creator.id,shop]);
 if(!row||row.digest!==u.searchParams.get("v"))throw fail(409,"Creator reference changed. Select the creator again.");
}
export function ugcOptions(c){
 if(!c||!["English","Greek","Spanish","French","German","Italian"].includes(c.language)||!["home","studio","outdoors","office","bathroom"].includes(c.environment)||!["natural","review","tutorial","energetic","premium"].includes(c.style))throw fail(400,"Invalid creator settings.");
 return {language:c.language,environment:c.environment,style:c.style};
}
function imageType(bytes){
 if(bytes.length<12)return null;
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return "image/jpeg";
 if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return "image/png";
 if(bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WEBP")return "image/webp";
 return null;
}
export {imageType};
async function downloadImage(url){
 const u=new URL(url);
 if(u.protocol!=="https:"||u.username||u.password||u.port)throw Error("Invalid image source");
 // Provider output only, not a merchant-supplied URL. Refuse non-public DNS addresses.
 const ips=await lookup(u.hostname,{all:true,family:4});
 if(!ips.length||ips.some(x=>x.family!==4||/^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|224\.|240\.)/.test(x.address)))throw Error("Invalid image host");
 const r=await fetch(u,{redirect:"error",signal:AbortSignal.timeout(25000)});
 const max=10485760;
 if(!r.ok||!r.body||Number(r.headers.get("content-length"))>max)throw Error("Image download failed");
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error("Image too large");chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
 const bytes=Buffer.concat(chunks,size),mime=imageType(bytes);if(!mime)throw Error("Invalid image");
 return {bytes,mime};
}
export function installCreators(app,{db,reserve,shopProfile,currentPlan}){
 async function creatorPlan(req){try{return await currentPlan(req)}catch{return {pro:false,available:false}}}
 const secret=()=>process.env.SHOPIFY_API_SECRET.trim();
 async function refund(row,status,error){
  return reserve(row.shop,async c=>{
   const changed=await c.query("update creatorvex.ai_creators set status=$1,error_message=$2,credits_charged=0,updated_at=now() where id=$3 and shop=$4 and status in ('submitting','queued','in_progress') returning id",[status,error,row.id,row.shop]);
   if(changed.rowCount)await refundBeforeSubmission(c,row.shop,row.id);
  });
 }
 async function processRow(row){
  if(row.status==="submitting"&&Date.now()-new Date(row.updated_at).getTime()>300000){await refund(row,"submission_unknown","Submission could not be confirmed. Credit returned; no automatic retry.");return}
  if(!row.provider_job_id||!["queued","in_progress"].includes(row.status))return;
  let r;try{r=await getVideo(row.provider_job_id)}catch{if(Date.now()-new Date(row.created_at).getTime()>3600000)await refund(row,"submission_unknown","Provider status unavailable. Credit returned; no automatic retry.");return}
  const status=String(r.status||"").toLowerCase();
  if(status!=="completed"&&Date.now()-new Date(row.created_at).getTime()>3600000){await refund(row,"submission_unknown","Creator generation timed out. Credit returned; no automatic retry.");return}
  if(["failed","nsfw","canceled","cancelled","error"].includes(status)){await refund(row,"failed","Creator generation failed. Credit returned.");return}
  if(status==="completed"){
   try{
    const img=r.images?.[0],url=typeof img==="string"?img:img?.url;
    if(!url)throw Error("Missing image");
    const {bytes,mime}=await downloadImage(url);
    await db.query("update creatorvex.ai_creators set status='completed',image_bytes=$1,image_mime=$2,storage_path=$3,error_message=null,updated_at=now() where id=$4 and shop=$5 and status in ('queued','in_progress')",[bytes,mime,"postgres:creatorvex.ai_creators/"+row.id,row.id,row.shop]);
   }catch{if(Date.now()-new Date(row.created_at).getTime()>1800000)await refund(row,"failed","Image could not be stored. Credit returned.");}
  }else if(["queued","in_progress"].includes(status)&&status!==row.status)await db.query("update creatorvex.ai_creators set status=$1,updated_at=now() where id=$2 and status in ('queued','in_progress')",[status,row.id]);
 }
 async function refresh(shop=null){
  const {rows}=await db.query("select id,shop,status,provider_job_id,created_at,updated_at from creatorvex.ai_creators where not is_default and status in ('submitting','queued','in_progress') and ($1::text is null or shop=$1) order by updated_at limit 12",[shop]);
  await Promise.allSettled(rows.map(processRow));
 }
 app.get("/creator-image/:id",async(req,res)=>{
  const {id}=req.params,{v,e,sig}=req.query;
  if(!checkImageLink(id,v,e,sig,secret()))return res.sendStatus(404);
  const {rows:[r]}=await db.query("select image_bytes,image_mime from creatorvex.ai_creators where id=$1 and status='completed' and encode(sha256(image_bytes),'hex')=$2",[id,v]);
  if(!r)return res.sendStatus(404);
  res.set({"Content-Type":r.image_mime,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}).send(r.image_bytes);
 });
 app.get("/api/creators",async(req,res)=>{
  // Auth middleware has established req.shop from a signed Shopify token.
  const {rows}=await db.query("select "+fields+" from creatorvex.ai_creators where deleted_at is null and (shop=$1 or (is_default and shop is null and status='completed')) order by is_default desc,created_at desc",[req.shop]);
  const plan=await creatorPlan(req);
  res.json({creators:rows.map(view),quota:creatorQuota(rows,plan)});
 });
 app.post("/api/creators",async(req,res)=>{
  const input=creatorInput(req.body),key=req.body?.idempotencyKey;
  if(typeof key!=="string"||!uuid.test(key)||req.body.expectedCredits!==CREATOR_COST)throw fail(400,"Invalid creator request.");
  const profile=await shopProfile(req);
  const plan=await creatorPlan(req);
  const result=await reserve(req.shop,async c=>{
   await ensureAccount(c,req.shop,profile);await syncMonthlyCredits(c,req.shop,plan);
   const {rows:[old]}=await c.query("select "+fields+",deleted_at from creatorvex.ai_creators where shop=$1 and idempotency_key=$2",[req.shop,key]);
   if(old?.deleted_at)throw fail(409,"This generation was deleted; the same request cannot be reused.");if(old)return {row:old,existing:true};
   const {rows:[n]}=await c.query("select count(*) filter(where shop=$1)::int as own,count(*)::int as total from creatorvex.ai_creators where not is_default and created_at>now()-interval '24 hours'",[req.shop]);
   if(n.own>=10||n.total>=100)throw fail(429,"Daily creator generation limit reached.");
   const {rows:personal}=await c.query("select status,is_default from creatorvex.ai_creators where shop=$1 and not is_default and deleted_at is null and status in ('submitting','queued','in_progress','completed')",[req.shop]);
   assertCreatorQuota(personal,plan);
   const {rows:[row]}=await c.query("insert into creatorvex.ai_creators(shop,name,prompt,gender,age,idempotency_key,credits_charged) values($1,$2,$3,$4,$5,$6,1) returning "+fields,[req.shop,input.name,input.prompt,input.gender,input.age,key]);
   await debitCredits(c,req.shop,row.id,CREATOR_COST,{allowMonthly:plan.available!==false&&plan.pro});return {row,existing:false};
  });
  if(result.existing)return res.json(view(result.row));
  const row={...result.row,shop:req.shop};
  let r;try{r=await jsonRequest("https://api.higgsfield.ai/"+SOUL_MODEL,{method:"POST",headers:{Authorization:"Key "+process.env.HF_KEY,"Content-Type":"application/json"},body:JSON.stringify(soulPayload(input.prompt))});if(typeof r.request_id!=="string"||!r.request_id||r.request_id.length>200)throw Error("Missing request ID");}
  catch{await refund(row,"submission_unknown","Submission could not be confirmed. Credit returned; no automatic retry.");const {rows:[updated]}=await db.query("select "+fields+" from creatorvex.ai_creators where id=$1 and shop=$2",[row.id,req.shop]);return res.status(202).json(view(updated))}
  await db.query("update creatorvex.ai_creators set provider_job_id=$1,status='queued',updated_at=now() where id=$2 and shop=$3 and status='submitting'",[r.request_id,row.id,req.shop]);
  const {rows:[updated]}=await db.query("select "+fields+" from creatorvex.ai_creators where id=$1 and shop=$2",[row.id,req.shop]);res.status(202).json(view(updated));
 });
 app.get("/api/creators/:id",async(req,res)=>{
  if(!uuid.test(req.params.id))throw fail(400,"Invalid creator.");
  const {rows:[row]}=await db.query("select id,shop,status,provider_job_id,created_at,updated_at from creatorvex.ai_creators where id=$1 and "+scoped,[req.params.id,req.shop]);
  if(!row)throw fail(404,"Creator not found.");
  if(row.shop===req.shop&&active.includes(row.status))await processRow(row);
  const {rows:[updated]}=await db.query("select "+fields+" from creatorvex.ai_creators where id=$1 and "+scoped,[req.params.id,req.shop]);
  if(!updated)throw fail(404,"Creator not found.");res.json(view(updated));
 });
 app.post("/api/creators/:id/delete",async(req,res)=>{
  if(!uuid.test(req.params.id))throw fail(400,"Invalid creator.");
  await reserve(req.shop,async c=>{
   const {rows:[row]}=await c.query("select status from creatorvex.ai_creators where id=$1 and shop=$2 and not is_default and deleted_at is null for update",[req.params.id,req.shop]);
   if(!row)throw fail(404,"Personal creator not found.");
   if(active.includes(row.status))throw fail(409,"Wait for generation to finish.");
   const {rows:[busy]}=await c.query("select exists(select 1 from creatorvex.jobs j join creatorvex.concept_sets s on s.id=j.concept_set_id where j.shop=$1 and s.product->'creator'->>'id'=$2 and j.status in ('submitting','queued','in_progress')) as pending",[req.shop,req.params.id]);
   if(busy.pending)throw fail(409,"Creator is used by a video still generating.");
   await c.query("update creatorvex.ai_creators set deleted_at=now(),updated_at=now(),status='failed',name='Deleted creator',prompt='',gender=null,age=null,image_bytes=null,image_mime=null,image_url=null,storage_path=null,provider_job_id=null,error_message=null where id=$1 and shop=$2 and not is_default and deleted_at is null",[req.params.id,req.shop]);
  });res.json({deleted:true});
 });
 let running=false;
 const timer=setInterval(async()=>{if(running)return;running=true;try{await refresh()}catch{}finally{running=false}},15000);timer.unref();
}
