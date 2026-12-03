import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, open } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
const run=promisify(execFile),require=createRequire(import.meta.url);
const MAX_BYTES=128*1024*1024;
const watermark=fileURLToPath(new URL("./assets/download-watermark.png",import.meta.url));
const problem=(statusCode,message)=>Object.assign(Error(message),{statusCode});
let active=0;
function ffmpegPath(){
 if(process.env.FFMPEG_PATH)return process.env.FFMPEG_PATH;
 try{return require("ffmpeg-static")||"ffmpeg"}catch{return "ffmpeg"}
}
async function fetchVideo(url,path){
 const u=new URL(url);
 if(u.protocol!=="https:"||u.username||u.password||u.port)throw problem(502,"Invalid video source.");
 const r=await fetch(u,{redirect:"error",signal:AbortSignal.timeout(30000)});
 if(!r.ok||!r.body)throw problem(502,"The original video is unavailable.");
 const type=(r.headers.get("content-type")||"").split(";")[0];
 if(!["video/mp4","application/octet-stream"].includes(type))throw problem(502,"Expected an MP4 video.");
 if(Number(r.headers.get("content-length"))>MAX_BYTES)throw problem(413,"Video is too large to download.");
 let size=0;
 await pipeline(Readable.fromWeb(r.body),new Transform({transform(chunk,encoding,callback){size+=chunk.length;callback(size>MAX_BYTES?problem(413,"Video is too large to download."):null,chunk);}}),createWriteStream(path));
 const fd=await open(path,"r");
 try{const b=Buffer.alloc(12);const {bytesRead}=await fd.read(b,0,12,0);if(bytesRead!==12||b.toString("ascii",4,8)!=="ftyp")throw problem(502,"Invalid MP4 video.");}finally{await fd.close();}
}
export function watermarkArgs(input,output){
 return ["-nostdin","-hide_banner","-loglevel","error","-xerror","-protocol_whitelist","file","-threads","2","-f","mov","-enable_drefs","0","-i",input,"-protocol_whitelist","file","-i",watermark,"-filter_complex_threads","1","-filter_complex","[1:v][0:v]scale2ref=w='trunc(min(iw,ih)*0.36/2)*2':h='trunc(ow/mdar/2)*2'[wm][base];[base][wm]overlay=x='W-w-max(8,W*0.025)':y='H-h-max(8,H*0.025)':format=auto,format=yuv420p[v]","-map","[v]","-map","0:a:0?","-c:v","libx264","-preset","fast","-crf","20","-threads","2","-c:a","aac","-b:a","160k","-movflags","+faststart","-y",output];
}
export async function sendVideoDownload(job,res,pro){
 if(active>=2)throw problem(503,"Downloads are busy. Please try again shortly.");
 active++;
 let dir;
 try{
  dir=await mkdtemp(join(tmpdir(),"cv-download-"));
  const input=join(dir,"original.mp4"),output=join(dir,"watermarked.mp4");
  await fetchVideo(job.video_url,input);
  if(!pro){
   try{await run(ffmpegPath(),watermarkArgs(input,output),{timeout:90000,maxBuffer:16384});}
   catch(e){console.warn("Video watermark failed:",e.code||"error");throw problem(503,"Watermark processing failed. Try downloading again.");}
  }
  await new Promise((resolve,reject)=>res.download(pro?input:output,"creatorvex-"+job.id+".mp4",{headers:{"Cache-Control":"private, no-store","Content-Type":"video/mp4"}},err=>err?reject(err):resolve()));
 }catch(e){if(e.statusCode||res.headersSent)throw e;throw problem(502,"Video download failed. Try again.");}
 finally{active--;if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
