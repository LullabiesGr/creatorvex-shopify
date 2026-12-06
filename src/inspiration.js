import express from "express";
import {OWNER_SHOP,isOwner} from "./admin-support.js";
import {ensureAccount} from "./credits.js";
import {libraryQuery,PAGE_SIZE} from "./creation-library.js";
export const MAX_VIDEO_BYTES=15*1024*1024,MAX_VIDEOS=8;
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function videoMeta(title,category){
 if(typeof title!=="string"||!title.trim()||title.trim().length>80||!["ugc","advertising","showcase"].includes(category))throw fail(400,"Enter a title and choose a video category.");
 return {title:title.trim(),category};
}
export function validateMp4(bytes,maxBytes=MAX_VIDEO_BYTES){
 if(!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>maxBytes||bytes.toString("ascii",4,8)!=="ftyp")throw fail(400,"Choose an MP4 video up to 15 MiB.");
 // Require both media and movie metadata. This is format validation, not a codec guarantee.
 let i=0,moov=false,mdat=false;
 while(i+8<=bytes.length){
  let size=bytes.readUInt32BE(i),header=8;const type=bytes.toString("ascii",i+4,i+8);
  if(size===1){if(i+16>bytes.length)throw fail(400,"Invalid MP4 file.");const n=bytes.readBigUInt64BE(i+8);if(n>BigInt(bytes.length))throw fail(400,"Invalid MP4 file.");size=Number(n);header=16}
  if(size===0)size=bytes.length-i;
  if(size<header||i+size>bytes.length)throw fail(400,"Invalid MP4 file.");
  if(type==="moov")moov=true;if(type==="mdat"&&size>header)mdat=true;i+=size;
 }
 if(i!==bytes.length||!moov||!mdat)throw fail(400,"Invalid MP4 file. Export as H.264 MP4 and try again.");
 return bytes;
}
export function parseVideoRange(value,size){
 if(!value)return null;const m=/^bytes=(\d*)-(\d*)$/.exec(value);
 if(!m||(!m[1]&&!m[2]))return false;
 let start,end;
 if(!m[1]){const n=Number(m[2]);if(!Number.isSafeInteger(n)||n<=0)return false;start=Math.max(0,size-n);end=size-1}
 else{start=Number(m[1]);end=m[2]?Math.min(Number(m[2]),size-1):size-1}
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||start>end)return false;
 return {start,end};
}
export function trustedVideoUrl(value){
 let u;try{u=new URL(value)}catch{throw fail(400,"Original video link is unavailable. Download and upload the MP4 instead.")}
 // Only the observed provider CDN and Shopify CDN; no arbitrary URL fetches or redirects.
 if(u.protocol!=="https:"||u.username||u.password||u.port||!["d3u0tzju9qaucj.cloudfront.net","cdn.shopify.com"].includes(u.hostname))throw fail(400,"This source cannot be imported directly. Download and upload its MP4 instead.");
 return u;
}
export async function downloadVideo(value,maxBytes=MAX_VIDEO_BYTES){
 const u=trustedVideoUrl(value);let r;
 try{r=await fetch(u,{redirect:"error",signal:AbortSignal.timeout(25000)})}catch{throw fail(422,"Video source unavailable. Download and upload the MP4 instead.")}
 if(!r.ok||!r.body)throw fail(422,"Video source unavailable. Download and upload the MP4 instead.");
 if(!["video/mp4","application/octet-stream"].includes((r.headers.get("content-type")||"").split(";")[0])||Number(r.headers.get("content-length"))>maxBytes){await r.body.cancel();throw fail(422,"Source must be MP4 and no larger than 15 MiB.")}
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes)throw fail(413,"Video exceeds 15 MiB. Compress and upload it.");chunks.push(value)}}
 finally{await reader.cancel().catch(()=>{})}
 return validateMp4(Buffer.concat(chunks,size),maxBytes);
}
const fields="id,title,category,active,position,source_job_id,created_at,octet_length(video_bytes) as size";
const publicFields="id,title,category";
const mediaUrl=id=>"/inspiration-video/"+id;
export function installInspiration(app,{db,reserve,shopProfile}){
 async function owner(req){if(req.shop!==OWNER_SHOP)throw fail(403,"Owner access required.");const p=await shopProfile(req);if(!isOwner(req.shop,p))throw fail(403,"Owner access required.");req.inspirationOwner=p}
 async function add(req,meta,bytes,jobId=null){
  return reserve(req.shop,async c=>{
   await ensureAccount(c,req.shop,req.inspirationOwner);
   const {rows:[n]}=await c.query("select count(*)::int as count,coalesce(max(position),0)::int as max_position from creatorvex.inspiration_videos where shop=$1",[req.shop]);
   if(n.count>=MAX_VIDEOS)throw fail(409,"The inspiration library is full. Remove a clip before adding another.");
   const {rows:[row]}=await c.query("insert into creatorvex.inspiration_videos(shop,title,category,position,source_job_id,video_bytes) values($1,$2,$3,$4,$5,$6) on conflict(shop,source_job_id) do nothing returning "+fields,[req.shop,meta.title,meta.category,n.max_position+1,jobId,bytes]);
   if(!row)throw fail(409,"That creation is already in Inspiration Showcase.");
   return row;
  })
 }
 async function publicInspiration(req,res){
  const {rows}=await db.query("select "+publicFields+" from creatorvex.inspiration_videos where shop=$1 and active order by position,created_at,id limit $2",[OWNER_SHOP,MAX_VIDEOS]);
  res.json({videos:rows.map(r=>({...r,url:mediaUrl(r.id)}))})
 }
 app.get("/inspiration",publicInspiration);
 app.get("/api/inspiration",publicInspiration);
 app.get("/api/admin/inspiration",async(req,res)=>{await owner(req);const {rows}=await db.query("select "+fields+" from creatorvex.inspiration_videos where shop=$1 order by position,created_at,id limit $2",[req.shop,MAX_VIDEOS]);res.json({videos:rows.map(r=>({...r,url:r.active?mediaUrl(r.id):null})),maxVideos:MAX_VIDEOS,maxBytes:MAX_VIDEO_BYTES})});
 app.get("/api/admin/inspiration/sources",async(req,res)=>{
  await owner(req);const {page,offset,search}=libraryQuery(req.query);
  const {rows}=await db.query("select j.id,j.video_url,j.created_at,c.purpose,c.product->>'title' as product_title,c.concepts->j.concept_index->>'title' as concept_title from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id and c.shop=j.shop where j.shop=$1 and j.status='completed' and j.video_url is not null and ($2='' or strpos(lower(coalesce(c.product->>'title','')),lower($2))>0) order by j.created_at desc,j.id desc limit $3 offset $4",[req.shop,search,PAGE_SIZE+1,offset]);
  res.json({sources:rows.slice(0,PAGE_SIZE),page,hasNext:rows.length>PAGE_SIZE});
 });
 app.post("/api/admin/inspiration/upload",async(req,res,next)=>{await owner(req);next()},express.raw({type:"video/mp4",limit:MAX_VIDEO_BYTES}),async(req,res)=>{
  const meta=videoMeta(req.query.title,req.query.category);res.status(201).json(await add(req,meta,validateMp4(req.body)));
 });
 app.post("/api/admin/inspiration/import",async(req,res)=>{
  await owner(req);const {jobId,title,category}=req.body||{};if(typeof jobId!=="string"||!uuid.test(jobId))throw fail(400,"Choose a completed creation.");
  const meta=videoMeta(title,category);
  const {rows:[job]}=await db.query("select video_url from creatorvex.jobs where id=$1 and shop=$2 and status='completed' and video_url is not null",[jobId,req.shop]);if(!job)throw fail(404,"Creation unavailable.");
  const {rows:[existing]}=await db.query("select id from creatorvex.inspiration_videos where shop=$1 and source_job_id=$2",[req.shop,jobId]);if(existing)throw fail(409,"That creation is already in Inspiration Showcase.");
  const bytes=await downloadVideo(job.video_url);res.status(201).json(await add(req,meta,bytes,jobId));
 });
 app.post("/api/admin/inspiration",async(req,res)=>{
  await owner(req);const {id,action,active,direction,title,category}=req.body||{};if(typeof id!=="string"||!uuid.test(id))throw fail(400,"Invalid inspiration video.");
  await reserve(req.shop,async c=>{
   const {rows}=await c.query("select id,position from creatorvex.inspiration_videos where shop=$1 order by position,created_at,id for update",[req.shop]);
   const index=rows.findIndex(r=>r.id===id);if(index<0)throw fail(404,"Video unavailable.");
   if(action==="toggle"&&typeof active==="boolean")await c.query("update creatorvex.inspiration_videos set active=$3,updated_at=now() where id=$1 and shop=$2",[id,req.shop,active]);
   else if(action==="delete")await c.query("delete from creatorvex.inspiration_videos where id=$1 and shop=$2",[id,req.shop]);
   else if(action==="edit"){const meta=videoMeta(title,category);await c.query("update creatorvex.inspiration_videos set title=$3,category=$4,updated_at=now() where id=$1 and shop=$2",[id,req.shop,meta.title,meta.category])}
   else if(action==="move"&&["up","down"].includes(direction)){
    const target=index+(direction==="up"?-1:1);if(target>=0&&target<rows.length){[rows[index],rows[target]]=[rows[target],rows[index]];for(let i=0;i<rows.length;i++)await c.query("update creatorvex.inspiration_videos set position=$3 where id=$1 and shop=$2",[rows[i].id,req.shop,i+1])}
   }else throw fail(400,"Invalid action.");
  });res.json({ok:true});
 });
 // Global clips are deliberately published by the owner. Never expose private/disabled media.
 app.get("/inspiration-video/:id",async(req,res)=>{
  const id=req.params.id;if(!uuid.test(id))return res.sendStatus(404);
  const {rows:[r]}=await db.query("select octet_length(video_bytes) as size from creatorvex.inspiration_videos where id=$1 and shop=$2 and active",[id,OWNER_SHOP]);if(!r)return res.sendStatus(404);
  const range=parseVideoRange(req.get("Range"),r.size);
  res.set({"Accept-Ranges":"bytes","Content-Type":"video/mp4","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Disposition":"inline"});
  if(range===false)return res.status(416).set("Content-Range","bytes */"+r.size).end();
  const start=range?.start??0,end=range?.end??r.size-1,length=end-start+1;
  if(req.method==="HEAD"){if(range)res.status(206).set("Content-Range","bytes "+start+"-"+end+"/"+r.size);return res.set("Content-Length",String(length)).end()}
  const {rows:[data]}=await db.query("select substring(video_bytes from $3::int for $4::int) as bytes from creatorvex.inspiration_videos where id=$1 and shop=$2 and active",[id,OWNER_SHOP,start+1,length]);if(!data)return res.sendStatus(404);
  if(range)res.status(206).set("Content-Range","bytes "+start+"-"+end+"/"+r.size);
  res.set("Content-Length",String(length)).send(data.bytes);
 });
}
