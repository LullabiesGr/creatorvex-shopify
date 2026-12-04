import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHmac, timingSafeEqual } from "node:crypto";
import { validateMp4 } from "./inspiration.js";
export const problem = (statusCode, message) =>
  Object.assign(Error(message), { statusCode });
export const rates = Object.freeze({ "480p": 2.5, "720p": 4, "1080p": 9 });
export const ratios = ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"];
export function price(seconds, resolution) {
  if (
    !Number.isInteger(seconds) ||
    seconds < 4 ||
    seconds > 30 ||
    !Object.hasOwn(rates, resolution)
  )
    throw problem(400, "Invalid Recreate settings.");
  return Math.ceil(seconds * rates[resolution]);
}
export function reward(duration, spent) {
  return Math.max(0, Math.min(Math.floor(duration / 2), Math.floor(spent / 5)));
}
export const IMPORT_LIMIT = 64 * 1024 * 1024;
export function mediaInfo(bytes) {
  validateMp4(bytes, IMPORT_LIMIT);
  const invalid = () =>
    problem(400, "Choose a playable MP4 video up to 60 seconds.");
  function boxes(start, end) {
    const found = [];
    while (start < end) {
      if (end - start < 8) throw invalid();
      const type = bytes.toString("latin1", start + 4, start + 8);
      let size = bytes.readUInt32BE(start),
        header = 8;
      if (size === 1) {
        if (end - start < 16) throw invalid();
        size = Number(bytes.readBigUInt64BE(start + 8));
        header = 16;
      }
      if (size === 0) size = end - start;
      if (size < header || size > end - start || found.length >= 10000)
        throw invalid();
      found.push({ type, start: start + header, end: start + size });
      start += size;
    }
    return found;
  }
  const root = boxes(0, bytes.length),
    brand = root[0];
  const brands = [];
  for (let i = brand.start; i + 4 <= brand.end; i += 4)
    if (i !== brand.start + 4) brands.push(bytes.toString("latin1", i, i + 4));
  if (!brands.some((s) => /^(isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(s)))
    throw invalid();
  const moov = root.find((b) => b.type === "moov"),
    movie = boxes(moov.start, moov.end);
  const video = movie
    .filter((b) => b.type === "trak")
    .some((t) => {
      const mdia = boxes(t.start, t.end).find((b) => b.type === "mdia");
      if (!mdia) return false;
      const h = boxes(mdia.start, mdia.end).find((b) => b.type === "hdlr");
      return (
        h &&
        h.end - h.start >= 12 &&
        bytes.toString("latin1", h.start + 8, h.start + 12) === "vide"
      );
    });
  const h = movie.find((b) => b.type === "mvhd");
  if (!video || !h || h.end - h.start < 20) throw invalid();
  const v = bytes[h.start];
  if (v > 1 || (v === 1 && h.end - h.start < 32)) throw invalid();
  const seconds =
    (v
      ? Number(bytes.readBigUInt64BE(h.start + 24))
      : bytes.readUInt32BE(h.start + 16)) /
    bytes.readUInt32BE(h.start + (v ? 20 : 12));
  if (!(seconds > 0 && seconds <= 60)) throw invalid();
  return seconds;
}
const signature = (id, expires) =>
  createHmac("sha256", process.env.SHOPIFY_API_SECRET)
    .update("recreate-media/" + id + "/" + expires)
    .digest("hex");
export function mediaPath(id, expires = Date.now() + 3600000) {
  return (
    "/recreate-media/" +
    id +
    "?expires=" +
    expires +
    "&sig=" +
    signature(id, expires)
  );
}
export function validSignature(id, { expires, sig }) {
  return (
    /^\d{13}$/.test(expires) &&
    Number(expires) > Date.now() &&
    typeof sig === "string" &&
    /^[a-f0-9]{64}$/.test(sig) &&
    timingSafeEqual(Buffer.from(signature(id, expires)), Buffer.from(sig))
  );
}

const run = promisify(execFile);
export async function inspectVideo(bytes) {
  const duration = mediaInfo(bytes);
  const dir = await mkdtemp(join(tmpdir(), "cv-recreate-"));
  try {
    const path = join(dir, "input.mp4");
    await writeFile(path, bytes);
    const { stdout } = await run(
      process.env.FFMPEG_PATH || "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-max_alloc",
        "67108864",
        "-protocol_whitelist",
        "file",
        "-threads",
        "1",
        "-f",
        "mov",
        "-enable_drefs",
        "0",
        "-i",
        path,
        "-map",
        "0:v:0",
        "-an",
        "-sn",
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-f",
        "framemd5",
        "-",
      ],
      { timeout: 10000, maxBuffer: 16384 },
    );
    if (!/^0,.*[0-9a-f]{32}$/m.test(stdout))
      throw Error("No decoded video frame");
    return duration;
  } catch (e) {
    if (e.code === "ENOENT")
      throw problem(503, "Video validation is unavailable.");
    throw problem(400, "The MP4 video track could not be decoded.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// A separate small preview, never re-encodes or modifies the source MP4.
export async function makePoster(bytes){
 const dir=await mkdtemp(join(tmpdir(),"cv-poster-"));
 try{
  const path=join(dir,"input.mp4");await writeFile(path,bytes);
  const {stdout}=await run(process.env.FFMPEG_PATH||"ffmpeg",["-nostdin","-v","error","-xerror","-max_alloc","67108864","-protocol_whitelist","file","-threads","1","-f","mov","-enable_drefs","0","-i",path,"-map","0:v:0","-an","-sn","-frames:v","1","-vf","scale=320:320:force_original_aspect_ratio=decrease:force_divisible_by=2","-threads","1","-c:v","mjpeg","-q:v","5","-f","image2pipe","-"],{timeout:10000,maxBuffer:160*1024,encoding:"buffer"});
  return Buffer.isBuffer(stdout)&&stdout.length>4&&stdout[0]===255&&stdout[1]===216?stdout:null;
 }catch{return null}finally{await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
