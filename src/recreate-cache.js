import {createHash} from "node:crypto";
const MiB=1024*1024;
export const MAX_CACHE_VIDEO=8*MiB;
// Private, bounded process cache. Never consulted before the database access check.
export function createMediaCache({maxBytes=48*MiB,maxItem=MAX_CACHE_VIDEO,ttl=15*60*1000,maxLoads=3,now=Date.now}={}){
 const entries=new Map(),pending=new Map();let total=0;
 function remove(key){const e=entries.get(key);if(e){total-=e.bytes.length;entries.delete(key)}}
 return {
  async get(key,size,load){
   if(!Number.isSafeInteger(size)||size<=0||size>maxItem||size>maxBytes)return null;
   const hit=entries.get(key);
   if(hit&&hit.until>now()&&hit.bytes.length===size){entries.delete(key);entries.set(key,hit);return hit.bytes}
   remove(key);
   if(pending.has(key))return pending.get(key);
   if(pending.size>=maxLoads)return null;
   const work=Promise.resolve().then(load).then(bytes=>{
    if(!Buffer.isBuffer(bytes)||bytes.length!==size)return null;
    while(total+size>maxBytes&&entries.size)remove(entries.keys().next().value);
    entries.set(key,{bytes,until:now()+ttl});total+=size;return bytes;
   }).finally(()=>pending.delete(key));
   pending.set(key,work);return work;
  },
  clear(key){remove(key)}
 };
}
export function r2ObjectKey(id,digest){
 if(!/^[a-f0-9-]{36}$/i.test(id)||! /^[a-f0-9]{64}$/.test(digest))throw Error("Invalid media cache key");
 return "recreate-cache/v1/"+id+"/"+digest+".mp4";
}
export const correctMedia=(bytes,size,digest)=>Buffer.isBuffer(bytes)&&bytes.length===size&&createHash("sha256").update(bytes).digest("hex")===digest;
// R2 is explicitly opt-in. PostgreSQL remains the source of truth during rollout.
export function createR2Cache(env=process.env){
 const account=env.R2_ACCOUNT_ID,bucket=env.R2_BUCKET,access=env.R2_ACCESS_KEY_ID,secret=env.R2_SECRET_ACCESS_KEY;
 if(env.R2_CACHE_ENABLED!=="true"||! /^[a-f0-9]{32}$/i.test(account||"")||! /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket||"")||!access||!secret)return null;
 let sdkPromise,blockedUntil=0;
 function block(){blockedUntil=Date.now()+60000}
 async function sdk(){
  if(!sdkPromise)sdkPromise=import("@aws-sdk/client-s3").then(m=>({m,client:new m.S3Client({region:"auto",endpoint:"https://"+account+".r2.cloudflarestorage.com",forcePathStyle:true,credentials:{accessKeyId:access,secretAccessKey:secret},requestChecksumCalculation:"WHEN_REQUIRED",responseChecksumValidation:"WHEN_REQUIRED",maxAttempts:1})}));
  return sdkPromise;
 }
 return {
  async get(key,size,digest){
   if(Date.now()<blockedUntil)return null;
   try{
    const {m,client}=await sdk(),signal=AbortSignal.timeout(10000);
    const r=await client.send(new m.GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal:signal});
    if(r.ContentLength!==size){r.Body?.destroy?.();return null}
    const chunks=[];let total=0;
    for await(const chunk of r.Body){total+=chunk.length;if(total>size||signal.aborted){r.Body.destroy?.();return null}chunks.push(chunk)}
    const bytes=Buffer.concat(chunks,total);return correctMedia(bytes,size,digest)?bytes:null;
   }catch(e){if(e?.name!=="NoSuchKey"&&e?.$metadata?.httpStatusCode!==404)block();return null}
  },
  async put(key,bytes,digest){
   if(Date.now()<blockedUntil)return false;
   try{const {m,client}=await sdk();await client.send(new m.PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:"video/mp4",ContentLength:bytes.length,Metadata:{sha256:digest}}),{abortSignal:AbortSignal.timeout(10000)});return true}catch{block();return false}
  },
  async remove(key){
   const {m,client}=await sdk();await client.send(new m.DeleteObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(10000)});
  }
 };
}
