import express from "express";
import { createHash } from "node:crypto";
import {
  ensureAccount,
  debitCredits,
  refundBeforeSubmission,
} from "./credits.js";
import { syncMonthlyCredits } from "./monthly-credits.js";
import { persistVideoState, failedVideo } from "./video-state.js";
import { OWNER_SHOP, isOwner } from "./admin-support.js";
import {
  downloadVideo,
  MAX_VIDEO_BYTES,
  parseVideoRange,
} from "./inspiration.js";
import {
  price,
  reward,
  inspectVideo,
  IMPORT_LIMIT,
  mediaPath,
  validSignature,
  problem,
  ratios,
} from "./recreate-media.js";
import { HF_MODEL, normalizeStatus } from "./providers.js";
import { createMediaCache, createR2Cache, r2ObjectKey, correctMedia, MAX_CACHE_VIDEO } from "./recreate-cache.js";
import { makePoster } from "./recreate-media.js";

const videos = "creatorvex.recreate_videos",
  events = "creatorvex.recreate_usage";
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function id(value) {
  if (typeof value !== "string" || !uuid.test(value))
    throw problem(400, "Invalid selection.");
  return value;
}
function label(value, max) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    throw problem(400, "Invalid title, category or direction.");
  return value.trim();
}
const metadata = (b) => [
  label(b.title, 100),
  label(b.category, 60),
  b.direction ? label(b.direction, 2000) : "",
];
function uploadMetadata(req) {
  try {
    return JSON.parse(decodeURIComponent(req.get("X-Recreate-Metadata") || ""));
  } catch {
    throw problem(400, "Missing video metadata.");
  }
}
const amountSql =
  "greatest(0,-coalesce((select sum(l.delta) from creatorvex.credit_ledger l where l.shop=j.shop and l.job_id=j.id and l.kind in ('generation','refund')),0))::int";
const stats =
  " left join lateral (select count(distinct u.shop)::int as stores,count(*)::int as generations,count(distinct u.shop) filter(where u.created_at>=now()-interval '7 days')::int as trending from " +
  events +
  " u where u.video_id=v.id) stats on true ";
const fields =
  "v.id,v.title,v.category,v.kind,v.seconds,v.status,v.position,stores,generations";
const orders = {
  featured: "v.position,v.created_at desc",
  community: "v.created_at desc",
  trending: "trending desc,stores desc,v.created_at desc",
  most: "stores desc,generations desc,v.created_at desc",
  newest: "v.created_at desc",
};
export function mayUse(row, shop) {
  return (
    row &&
    (row.status === "published" ||
      (row.kind === "private" && row.shop === shop))
  );
}
export function inputFor(product, videoUrl, b, direction) {
  return {
    prompt: [
      "Use the video reference for shot order, camera motion, timing, transitions, lighting and composition. Adapt its scenes to the product shown in the supplied images. Preserve the exact silhouette, geometry, packaging, logo, label artwork and colors of that product across every shot. Replace the original product entirely. Exclude the source brand, text overlays and watermarks.",
      direction,
      "Create a family-friendly, non-sexualized commercial suitable for a general audience. Keep the product as the visual focus. If a presenter is needed, use an appropriately dressed adult with natural, professional gestures and neutral camera framing. Replace any suggestive pose, gesture, wardrobe or framing in the reference with a neutral product demonstration. Do not include nudity, sexual content, graphic violence or other inappropriate material. These content requirements take priority over the reference and scene direction.",
    ]
      .filter(Boolean)
      .join("\n"),
    image_urls: product.images,
    video_urls: [videoUrl],
    duration: b.duration,
    resolution: b.resolution,
    aspect_ratio: b.aspectRatio,
    output_format: "mp4",
    generate_audio: true,
  };
}
export function requirePromptPro(plan) {
  if(plan?.available===false) throw problem(503,"Shopify plan verification is unavailable. Try again.");
  if(plan?.pro!==true) throw problem(403,"CreatorVex Pro is required to view or edit Recreate prompts.");
}
export function recreateDirection(plan, original, override) {
  if(override===undefined)return original;
  requirePromptPro(plan);
  if(typeof override!=="string"||override.length>2000)throw problem(400,"Creative direction must be 0–2000 characters.");
  return override.trim();
}
export function originalVideoPrompt(job){
  const value=job?.recreate_prompt||job?.prompt;
  return typeof value==="string"&&value.trim()?value:null;
}
export function sharedVideoPrompt(job,consent){
  const prompt=originalVideoPrompt(job);
  if(prompt&&consent!==true)throw problem(400,"Review and consent to sharing the original prompt.");
  return prompt;
}
export function installRecreate(
  app,
  { db, reserve, shopProfile, ownerProfile, walletPlan, liveProduct },
) {
  const owner = async (req, res, next) => {
    if (req.shop !== OWNER_SHOP || !isOwner(req.shop, await ownerProfile(req)))
      throw problem(403, "Owner access required.");
    next();
  };
  const raw = express.raw({ type: "video/mp4", limit: MAX_VIDEO_BYTES });
  const cache=createMediaCache(),r2=createR2Cache(),posterJobs=new Map(),posterRetry=new Map();
  async function publishedBytes(key,r){
    if(r.status!=="published"||r.size>MAX_CACHE_VIDEO)return null;
    const objectKey=r2ObjectKey(key,r.digest);
    return cache.get(objectKey,r.size,async()=>{
      const remote=await r2?.get(objectKey,r.size,r.digest);
      if(remote)return remote;
      const {rows:[data]}=await db.query("select media as bytes from "+videos+" where id=$1 and digest=$2 and status='published' and media is not null",[key,r.digest]);
      if(!correctMedia(data?.bytes,r.size,r.digest))return null;
      if(r2&&await r2.put(objectKey,data.bytes,r.digest)){
        const {rows}=await db.query("select 1 from "+videos+" where id=$1 and digest=$2 and status='published' and media is not null",[key,r.digest]);
        if(!rows.length)await r2.remove(objectKey).catch(()=>{});
      }
      return data.bytes;
    });
  }
  // The bucket is never public. On withdrawal/deletion a durable queue removes copies.
  let deleting=false;
  async function drainR2Deletes(){
    if(!r2||deleting)return;deleting=true;
    try{
      const {rows}=await db.query("select object_key,queued_at from creatorvex.recreate_r2_deletions order by queued_at limit 12");
      for(const row of rows){
        try{
          await r2.remove(row.object_key);
          await db.query("delete from creatorvex.recreate_r2_deletions where object_key=$1 and queued_at=$2",[row.object_key,row.queued_at]);
        }catch{break}
      }
    }catch{console.warn("Recreate R2 deletion queue unavailable")}finally{deleting=false}
  }
  if(r2)setInterval(()=>void drainR2Deletes(),60000).unref();
  app.get("/recreate-poster/:id",async(req,res)=>{
    const key=id(req.params.id);
    const {rows:[r]}=await db.query("select poster,digest,status,octet_length(media) as size from "+videos+" where id=$1 and status='published' and media is not null",[key]);
    if(!r)return res.sendStatus(404);
    let poster=r.poster;
    if(!poster){
      if(r.size>MAX_CACHE_VIDEO||((posterRetry.get(key)||0)>Date.now()))return res.sendStatus(404);
      if(!posterJobs.has(key)){
        if(posterJobs.size>=3)return res.sendStatus(503);
        const work=(async()=>{
          const bytes=await publishedBytes(key,r);
          const jpg=bytes?await makePoster(bytes):null;
          if(!jpg){if(posterRetry.size>=1000)posterRetry.clear();posterRetry.set(key,Date.now()+60000);return null}
          const result=await db.query("update "+videos+" set poster=$3 where id=$1 and digest=$2 and status='published' and media is not null returning id",[key,r.digest,jpg]);
          return result.rows.length?jpg:null;
        })().finally(()=>posterJobs.delete(key));
        posterJobs.set(key,work);
      }
      poster=await posterJobs.get(key);
    }
    if(!poster)return res.sendStatus(404);
    res.set("Cache-Control","private, max-age=60").type("jpeg").send(poster);
  });
  async function source(c, shop, jobId) {
    const {
      rows: [j],
    } = await c.query(
      "select j.id,j.video_url,j.duration,j.prompt,j.recreate_prompt," +
        amountSql +
        " as spent from creatorvex.jobs j where j.id=$1 and j.shop=$2 and j.status='completed' and j.video_url is not null",
      [id(jobId), shop],
    );
    if (!j) throw problem(404, "Completed video unavailable.");
    return j;
  }
  async function save(req, kind, bytes, jobId = null) {
    const seconds = await inspectVideo(bytes),
      digest = createHash("sha256").update(bytes).digest("hex");
    const poster=kind==="private"?null:await makePoster(bytes).catch(()=>null);
    const [title, category, direction] =
      kind === "private"
        ? ["Private upload", "Upload", ""]
        : metadata(
            kind === "featured" && !jobId ? uploadMetadata(req) : req.body,
          );
    const profile = await shopProfile(req);
    return reserve(req.shop, async (c) => {
      await ensureAccount(c, req.shop, profile);
      const original=jobId?await source(c, req.shop, jobId):null;
      const publicPrompt=kind==="community"?sharedVideoPrompt(original,req.body.promptConsent):null;
      if (kind === "private") {
        await c.query(
          "delete from " +
            videos +
            " where kind='private' and shop=$1 and created_at<now()-interval '2 days'",
          [req.shop],
        );
        const {
          rows: [quota],
        } = await c.query(
          "select count(*)::int as n from " +
            videos +
            " where shop=$1 and kind='private'",
          [req.shop],
        );
        if (quota.n >= 30)
          throw problem(
            429,
            "Private reference storage is full. Upload again in two days.",
          );
      }
      const {
        rows: [item],
      } = await c.query(
        "insert into " +
          videos +
          "(shop,kind,status,title,category,direction,source_job_id,consent_at,digest,media,seconds,public_prompt,poster) values($1,$2,$3,$4,$5,$6,$7,case when $2='community' then now() end,$8,$9,$10,$11,$12) on conflict do nothing returning id",
        [
          req.shop,
          kind,
          { private: "private", featured: "published", community: "pending" }[
            kind
          ],
          title,
          category,
          kind === "featured" ? direction : "",
          jobId,
          digest,
          bytes,
          seconds,
          publicPrompt,
          poster,
        ],
      );
      if (!item) throw problem(409, "This video has already been submitted.");
      return { ...item, url: mediaPath(item.id), seconds };
    });
  }
  app.get("/recreate-media/:id", async (req, res) => {
    const key = id(req.params.id),
      signed = validSignature(key, req.query);
    const access = "id=$1 and media is not null and (status='published' or $2)";
    const {
      rows: [r],
    } = await db.query(
      "select octet_length(media) as size,digest,status from " + videos + " where " + access,
      [key, signed],
    );
    if (!r) return res.sendStatus(404);
    const range = parseVideoRange(req.get("Range"), r.size);
    if (range === false)
      return res
        .status(416)
        .set("Content-Range", "bytes */" + r.size)
        .end();
    const start = range?.start ?? 0,
      end = range?.end ?? r.size - 1;
    let bytes=null;
    if(req.method!=="HEAD"){
      const full=await publishedBytes(key,r);
      if(full){
        const {rows}=await db.query("select 1 from "+videos+" where id=$1 and digest=$2 and status='published' and media is not null",[key,r.digest]);
        if(rows.length)bytes=full.subarray(start,end+1);
      }
      if(!bytes){
        const {rows:[data]}=await db.query("select substring(media from $3::int for $4::int) as bytes from "+videos+" where "+access,[key,signed,start+1,end-start+1]);
        if(!data)return res.sendStatus(404);
        bytes=data.bytes;
      }
    }
    res.set({
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
      "Cache-Control": "private, no-store",
    });
    if (range)
      res
        .status(206)
        .set("Content-Range", "bytes " + start + "-" + end + "/" + r.size);
    if (req.method === "HEAD") return res.end();
    res.end(bytes);
  });
  app.get("/api/recreate/access", async (req, res) => {
    const plan = await walletPlan(req);
    res.json({pro: plan.pro === true && plan.available !== false, available: plan.available !== false});
  });
  app.get("/api/recreate/library", async (req, res) => {
    const sort = req.query.filter || "featured";
    if (!Object.hasOwn(orders, sort)) throw problem(400, "Invalid filter.");
    const { rows } = await db.query(
      "select " +
        fields +
        " from " +
        videos +
        " v " +
        stats +
        " where status='published' and ($1::text is null or kind=$1) order by " +
        orders[sort] +
        ",v.id",
      [["featured", "community"].includes(sort) ? sort : null],
    );
    res.json(rows.map((r) => ({ ...r, url: "/recreate-media/" + r.id,poster:"/recreate-poster/"+r.id })));
  });
  app.get("/api/recreate/library/:id/prompt", async(req,res)=>{
    requirePromptPro(await walletPlan(req));
    const {rows:[v]}=await db.query("select id,kind,status,shop,direction,public_prompt from "+videos+" where id=$1",[id(req.params.id)]);
    if(!mayUse(v,req.shop))throw problem(404,"Reference unavailable.");
    const direction=v.kind==="featured"?v.direction:"";
    const recreationPrompt=inputFor({images:[]},"",{duration:10,resolution:"720p",aspectRatio:"9:16"},direction).prompt;
    const original=v.status==="published"?v.public_prompt:null;
    res.set("Cache-Control","private, no-store").json({direction,prompt:original||recreationPrompt,kind:original?"original_shared_prompt":"recreation_instructions"});
  });
  app.get("/api/recreate/jobs/:id/prompt",async(req,res)=>{
    requirePromptPro(await walletPlan(req));
    const {rows:[j]}=await db.query("select recreate_prompt,prompt from creatorvex.jobs where id=$1 and shop=$2",[id(req.params.id),req.shop]);
    if(!j)throw problem(404,"Recreate video not found.");
    res.set("Cache-Control","private, no-store").json({prompt:originalVideoPrompt(j)});
  });
  app.post("/api/recreate/upload", raw, async (req, res) => {
    if (req.query.rights !== "yes")
      throw problem(400, "Confirm your rights to use this video.");
    res.status(201).json(await save(req, "private", req.body));
  });
  app.get("/api/recreate/community/:job", async (req, res) => {
    const j = await source(db, req.shop, req.params.job);
    const {
      rows: [v],
    } = await db.query(
      "select status,rewarded,public_prompt is not null as prompt_shared from " +
        videos +
        " where shop=$1 and source_job_id=$2 and kind='community'",
      [req.shop, j.id],
    );
    res.set("Cache-Control","private, no-store").json({ reward: v?.rewarded ? 0 : reward(j.duration, j.spent), ...v,hasPrompt:Boolean(originalVideoPrompt(j)) });
  });
  app.get("/api/recreate/community/:job/prompt",async(req,res)=>{
    const j=await source(db,req.shop,req.params.job);
    res.set("Cache-Control","private, no-store").json({prompt:originalVideoPrompt(j)});
  });
  app.post("/api/recreate/community/:job", async (req, res) => {
    const j = await source(db, req.shop, req.params.job);
    if (req.body.action === "withdraw") {
      await db.query(
        "update " +
          videos +
          " set status='withdrawn',public_prompt=null where shop=$1 and source_job_id=$2 and kind='community' and status in ('published','pending','disabled')",
        [req.shop, j.id],
      );
      return res.json({ ok: true });
    }
    if (req.body.consent !== true)
      throw problem(400, "Publication requires explicit consent.");
    const publicPrompt=sharedVideoPrompt(j,req.body.promptConsent);
    const restored = await db.query(
      "update " +
        videos +
        " set status='pending',consent_at=now(),public_prompt=$3 where source_job_id=$1 and shop=$2 and status='withdrawn' returning id",
      [j.id, req.shop,publicPrompt],
    );
    if (restored.rowCount) return res.json({ status: "pending" });
    await save(
      req,
      "community",
      await downloadVideo(j.video_url, IMPORT_LIMIT),
      j.id,
    );
    res.status(201).json({ status: "pending" });
  });
  app.use("/api/admin/recreate", owner);
  app.get("/api/admin/recreate", async (req, res) => {
    const { rows } = await db.query(
      "select " +
        fields +
        ",v.rewarded,case when v.kind='community' and v.rewarded=0 then least(j.duration/2,(" +
        amountSql +
        ")/5) else 0 end as reward from " +
        videos +
        " v left join creatorvex.jobs j on j.id=v.source_job_id " +
        stats +
        " where v.kind<>'private' and v.status<>'deleted' order by (v.status='pending') desc,position,v.created_at desc",
    );
    res.json(rows.map((r) => ({ ...r, url: mediaPath(r.id) })));
  });
  app.post("/api/admin/recreate/upload", raw, async (req, res) =>
    res.status(201).json(await save(req, "featured", req.body)),
  );
  app.post("/api/admin/recreate/import", async (req, res) => {
    const j = await source(db, req.shop, req.body.jobId);
    res
      .status(201)
      .json(
        await save(
          req,
          "featured",
          await downloadVideo(j.video_url, IMPORT_LIMIT),
          j.id,
        ),
      );
  });
  app.post("/api/admin/recreate/manage", async (req, res) => {
    const key = id(req.body.id),
      action = req.body.action;
    await reserve(req.shop, async (c) => {
      const {
        rows: [v],
      } = await c.query(
        "select kind,status,shop,source_job_id from " +
          videos +
          " where id=$1 and kind<>'private' and status<>'deleted' for update",
        [key],
      );
      if (!v) throw problem(404, "Reference unavailable.");
      if (action === "approve" && v.status === "published") return;
      if (
        action === "approve" &&
        v.kind === "community" &&
        v.status === "pending"
      ) {
        const j = await source(c, v.shop, v.source_job_id),
          n = reward(j.duration, j.spent);
        if (n) {
          const l = await c.query(
            "insert into creatorvex.credit_ledger(shop,job_id,kind,delta) values($1,$2,'community_reward',$3) on conflict do nothing returning id",
            [v.shop, j.id, n],
          );
          if (l.rowCount) {
            await c.query(
              "update creatorvex.shop_accounts set credits=credits+$2 where shop=$1",
              [v.shop, n],
            );
            await c.query("update " + videos + " set rewarded=$2 where id=$1", [
              key,
              n,
            ]);
          }
        }
        await c.query(
          "update " + videos + " set status='published' where id=$1",
          [key],
        );
        return;
      }
      if (action === "edit" && v.kind === "featured") {
        await c.query(
          "update " +
            videos +
            " set title=$2,category=$3,direction=coalesce($4,direction) where id=$1",
          [
            key,
            ...metadata(req.body).slice(0, 2),
            req.body.direction === undefined ? null : metadata(req.body)[2],
          ],
        );
        return;
      }
      if (action === "position" && Number.isInteger(req.body.position)) {
        await c.query("update " + videos + " set position=$2 where id=$1", [
          key,
          req.body.position,
        ]);
        return;
      }
      const status =
        action === "disable" && v.status === "published"
          ? "disabled"
          : action === "enable" && v.status === "disabled"
            ? "published"
            : action === "reject" && v.status === "pending"
              ? "rejected"
              : action === "delete"
                ? "deleted"
                : null;
      if (!status) throw problem(409, "Action unavailable for this reference.");
      await c.query(
        "update " +
          videos +
          " set status=$2,media=case when $2='deleted' then null else media end,poster=case when $2='deleted' then null else poster end where id=$1",
        [key, status],
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/recreate/jobs", async (req, res) => {
    const b = req.body,
      key = id(b.idempotencyKey),
      ref = id(b.referenceId),
      credits = price(b.duration, b.resolution);
    if (!ratios.includes(b.aspectRatio) || b.expectedCredits !== credits)
      throw problem(409, "Check the settings and credit price.");
    const product = await liveProduct(req, b.productId);
    if (
      !product.images.length ||
      JSON.stringify(product.images) !== JSON.stringify(b.images)
    )
      throw problem(409, "Product photos changed. Select the product again.");
    const profile = await shopProfile(req),
      plan = await walletPlan(req);
    const result = await reserve(req.shop, async (c) => {
      const {
        rows: [prior],
      } = await c.query(
        "select id,model_id from creatorvex.jobs where shop=$1 and idempotency_key=$2",
        [req.shop, key],
      );
      if (prior) {
        if (prior.model_id !== "recreate")
          throw problem(409, "Request key already used.");
        return { id: prior.id };
      }
      const {
        rows: [v],
      } = await c.query(
        "select id,title,kind,status,shop,direction from " +
          videos +
          " where id=$1",
        [ref],
      );
      if (!mayUse(v, req.shop)) throw problem(404, "Reference unavailable.");
      if (v.kind !== "private") {
        if (plan.available === false) throw problem(503, "Shopify plan verification is unavailable. Try again.");
        if (plan.pro !== true) throw problem(403, "CreatorVex Pro is required to recreate a library video.");
      }
      const url = new URL(
        v.kind === "private" ? mediaPath(ref) : "/recreate-media/" + ref,
        process.env.SHOPIFY_APP_URL ||
          "https://creatorvex-shopify.onrender.com",
      );
      const direction=recreateDirection(plan,v.direction,b.direction);
      const payload = inputFor(product, url.href, b, direction);
      await ensureAccount(c, req.shop, profile);
      await syncMonthlyCredits(c, req.shop, plan);
      const {
        rows: [set],
      } = await c.query(
        "insert into creatorvex.concept_sets(shop,product,concepts,purpose) values($1,$2,$3,'recreate') returning id",
        [
          req.shop,
          JSON.stringify(product),
          JSON.stringify([{ title: v.title }]),
        ],
      );
      const {
        rows: [j],
      } = await c.query(
        "insert into creatorvex.jobs(shop,concept_set_id,concept_index,idempotency_key,status,model_id,duration,aspect_ratio,resolution,recreate_prompt) values($1,$2,0,$3,'submitting','recreate',$4,$5,$6,$7) returning id",
        [req.shop, set.id, key, b.duration, b.aspectRatio, b.resolution,payload.prompt],
      );
      await debitCredits(c, req.shop, j.id, credits, {
        allowMonthly: plan.available !== false && plan.pro,
      });
      return { id: j.id, payload };
    });
    if (!result.payload) return res.json({ id: result.id });
    let response, data;
    try {
      response = await fetch("https://api.higgsfield.ai/" + HF_MODEL, {
        method: "POST",
        headers: {
          Authorization: "Key " + process.env.HF_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(result.payload),
        redirect: "error",
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) throw Error();
      data = await response.json();
      if (!data.request_id || typeof data.request_id !== "string")
        throw Error();
    } catch {
      const rejected = [400, 401, 402, 403, 404, 413, 415, 422, 429].includes(
        response?.status,
      );
      await reserve(req.shop, async (c) => {
        await c.query(
          "update creatorvex.jobs set status=$2,error=$3,updated_at=now() where id=$1",
          [
            result.id,
            rejected ? "failed" : "submission_unknown",
            rejected
              ? "Provider rejected the request. Credits returned."
              : "Submission could not be confirmed. Contact support.",
          ],
        );
        if (rejected) await refundBeforeSubmission(c, req.shop, result.id);
      });
      return res.json({ id: result.id });
    }
    const state = normalizeStatus(data) || { status: "queued" };
    await reserve(req.shop, async (c) => {
      const updated=await persistVideoState(c,req.shop,result.id,state,{providerId:data.request_id,initial:true});
      if (updated && !failedVideo(state.status))
        await c.query(
          "insert into " +
            events +
            "(job_id,video_id,shop) select $1,id,$3 from " +
            videos +
            " where id=$2 and kind<>'private' on conflict do nothing",
          [result.id, ref, req.shop],
        );
    });
    res.status(202).json({ id: result.id });
  });
}
