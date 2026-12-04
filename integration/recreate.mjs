// Isolated Postgres engine and mock Shopify/Higgsfield. No external API calls.
import { PGlite } from "@electric-sql/pglite";
import {communityEarnings} from "../src/credits.js";
import express from "express";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { installRecreate } from "../src/recreate.js";
import { OWNER_SHOP, OWNER_ID } from "../src/admin-support.js";
test("Recreate HTTP flow, wallet, moderation, redaction and public counters", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated");
  for (const name of [
    "schema",
    "monthly_credits",
    "pro_80_credits",
    "recreate",
    "recreate_prompts",
    "community_shared_prompts",
    "recreate_bandwidth",
    "pro_credit_grants_test_mode",
  ])
    await db.exec(
      await readFile(
        new URL("../db/" + name + ".sql", import.meta.url),
        "utf8",
      ),
    );
  const wrap = (c) => ({
    query: async (...a) => {
      const r = await c.query(...a);
      return { ...r, rowCount: r.affectedRows || r.rows.length };
    },
  });
  const reserve = (_shop, fn) => db.transaction((tx) => fn(wrap(tx)));
  const merchants = [OWNER_SHOP, "first.myshopify.com", "second.myshopify.com"];
  const profile = (req) => ({
    id:
      req.shop === OWNER_SHOP
        ? OWNER_ID
        : "gid://shopify/Shop/" + merchants.indexOf(req.shop),
    myshopifyDomain: req.shop,
  });
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.shop = req.get("X-Test-Shop");
    next();
  });
  let plan = {pro:false};
  installRecreate(app, {
    db: wrap(db),
    reserve,
    shopProfile: profile,
    ownerProfile: profile,
    walletPlan: () => plan,
    liveProduct: () => ({
      id: "gid://shopify/Product/1",
      images: ["photo"],
      title: "Example",
    }),
  });
  app.use((err, req, res, next) =>
    res.status(err.statusCode || 500).json({ error: err.message }),
  );
  const server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port,
    originalFetch = globalThis.fetch;
  const bytes = await readFile(
    new URL("../public/mode-examples/showcase-output.mp4", import.meta.url),
  );
  const communityBytes = await readFile(
    new URL("../public/mode-examples/ugc-output.mp4", import.meta.url),
  );
  let rejected = false,
    calls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).startsWith("https://cdn.shopify.com/"))
      return new Response(communityBytes, {
        headers: { "Content-Type": "video/mp4" },
      });
    assert.equal(
      String(url),
      "https://api.higgsfield.ai/bytedance/seedance-2.5/reference-to-video",
    );
    calls++;
    return Response.json(
      {
        status: "completed",
        request_id: randomUUID(),
        video: { url: "https://cdn.shopify.com/example.mp4" },
      },
      { status: rejected ? 422 : 200 },
    );
  });
  process.env.SHOPIFY_API_SECRET = "local-integration";
  async function request(shop, path, body, expected = 200, extra = {}) {
    const r = await originalFetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        "X-Test-Shop": shop,
        "Content-Type": Buffer.isBuffer(body)
          ? "video/mp4"
          : "application/json",
        ...extra,
      },
      body: body
        ? Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body)
        : undefined,
    });
    const data = await r.json();
    assert.equal(r.status, expected, JSON.stringify(data));
    return data;
  }
  for (const shop of merchants)
    await db.query(
      "insert into creatorvex.shop_accounts(shop,shopify_id,credits) values($1,$2,500)",
      [shop, profile({ shop }).id],
    );
  const [owner, a, b] = merchants,
    admin = "/api/admin/recreate",
    lib = "/api/recreate/library";
  await request(a, admin, undefined, 403);
  const v = await request(owner, admin + "/upload", bytes, 201, {
    "X-Recreate-Metadata": encodeURIComponent(
      JSON.stringify({
        title: "Orbit",
        category: "Beauty",
        direction: "secret camera note",
      }),
    ),
  });
  const listing = await request(a, lib);
  assert.equal(listing.length, 1);
  assert.ok(!JSON.stringify(listing).includes("secret camera note"));
  assert.ok(!JSON.stringify(listing).includes(owner));
  const body = {
    referenceId: v.id,
    productId: "gid://shopify/Product/1",
    duration: 10,
    resolution: "720p",
    aspectRatio: "9:16",
    images: ["photo"],
    expectedCredits: 40,
    idempotencyKey: randomUUID(),
  };
  const gen = (shop, changes = {}, status = 202) =>
    request(shop, "/api/recreate/jobs", { ...body, ...changes }, status);
  await gen(a, { expectedCredits: 1 }, 409);
  assert.deepEqual(await request(a,"/api/recreate/access"),{pro:false,available:true});
  await gen(a,{pro:true},403);
  await request(a,lib+"/"+v.id+"/prompt",undefined,403);
  plan = {pro:false,available:false};
  await gen(a,{},503);
  assert.equal(calls,0);
  plan = {pro:true};
  const prompt = await request(a,lib+"/"+v.id+"/prompt");
  assert.match(prompt.prompt,/secret camera note/);assert.equal(prompt.kind,"recreation_instructions");
  const job = await gen(a,{direction:"New creative direction"});
  const saved=await request(a,"/api/recreate/jobs/"+job.id+"/prompt");
  assert.match(saved.prompt,/New creative direction/);assert.doesNotMatch(saved.prompt,/secret camera note/);
  await request(b,"/api/recreate/jobs/"+job.id+"/prompt",undefined,404);
  await gen(a, {direction:"New creative direction"}, 200);
  assert.equal(calls, 1);
  await gen(a, { idempotencyKey: randomUUID() });
  await gen(b, { idempotencyKey: randomUUID() });
  rejected = true;
  await gen(b, { idempotencyKey: randomUUID() }, 200);
  const [{ stores, generations }] = await request(a, lib);
  assert.deepEqual([stores, generations], [2, 3]);
  const balance = async (shop) =>
    (
      await db.query(
        "select credits from creatorvex.shop_accounts where shop=$1",
        [shop],
      )
    ).rows[0].credits;
  assert.equal(await balance(b), 460);
  assert.equal(await balance(a), 420);
  const privateVideo = await request(
    a,
    "/api/recreate/upload?rights=yes",
    bytes,
    201,
  );
  await request(b,lib+"/"+privateVideo.id+"/prompt",undefined,404);
  await gen(
    b,
    { referenceId: privateVideo.id, idempotencyKey: randomUUID() },
    404,
  );
  assert.equal(
    (await originalFetch(base + "/recreate-media/" + privateVideo.id)).status,
    404,
  );
  assert.equal(
    (await originalFetch(base + privateVideo.url, { method: "HEAD" })).status,
    200,
  );
  const publication = "/api/recreate/community/" + job.id,
    submission = { title: "Community", category: "Beauty", consent: true, promptConsent:true };
  await request(b, publication, undefined, 404);
  await request(a, publication, { ...submission, consent: false }, 400);
  await request(a, publication, { ...submission, promptConsent: false }, 400);
  assert.match((await request(a,publication+"/prompt")).prompt,/New creative direction/);
  await request(b,publication+"/prompt",undefined,404);
  await request(a, publication, submission, 201);
  await request(a, publication, submission, 409);
  const pending = (await request(owner, admin)).find(
    (r) => r.status === "pending",
  );
  assert.equal(pending.reward, 5);
  await request(b,lib+"/"+pending.id+"/prompt",undefined,404);
  assert.equal(
    (await originalFetch(base + "/recreate-media/" + pending.id)).status,
    404,
  );
  const approve = () =>
    request(owner, admin + "/manage", { action: "approve", id: pending.id });
  await Promise.all([approve(), approve()]);
  const sharedPrompt=await request(b,lib+"/"+pending.id+"/prompt");
  assert.equal(sharedPrompt.kind,"original_shared_prompt");assert.equal(sharedPrompt.prompt,saved.prompt);
  assert.ok(!JSON.stringify(await request(b,lib+"?filter=community")).includes("New creative direction"));
  assert.equal(await balance(a), 425);
  await request(a, publication, { action: "withdraw" });
  await request(b,lib+"/"+pending.id+"/prompt",undefined,404);
  assert.equal((await request(a, lib + "?filter=community")).length, 0);
  await request(a, publication, submission);
  await approve();
  assert.equal(await balance(a), 425);
  assert.deepEqual(await communityEarnings(wrap(db),a),{credits:5,videos:1});
  assert.deepEqual(await communityEarnings(wrap(db),b),{credits:0,videos:0});
  assert.equal((await request(a, lib + "?filter=community")).length, 1);
  plan = {pro:false};
  const [shared] = await request(b,lib+"?filter=community");
  await request(b,lib+"/"+shared.id+"/prompt",undefined,403);
  await request(a,"/api/recreate/jobs/"+job.id+"/prompt",undefined,403);
  const callsBefore = calls;
  await gen(b,{referenceId:shared.id,idempotencyKey:randomUUID()},403);
  assert.equal(calls,callsBefore);
  assert.equal(await balance(b),460);
  rejected=false;
  await gen(a,{referenceId:privateVideo.id,idempotencyKey:randomUUID()});
  assert.equal(await balance(a),385);
  await db.query("delete from creatorvex.concept_sets where shop=$1", [a]);
  await db.query("delete from creatorvex.shop_accounts where shop=$1", [a]);
  assert.equal((await request(b, lib))[0].stores, 1);
  assert.equal((await request(b, lib + "?filter=community")).length, 0);
});
