import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  price,
  reward,
  mediaInfo,
  mediaPath,
  validSignature,
} from "../src/recreate-media.js";
import { mayUse, inputFor } from "../src/recreate.js";
test("Recreate prices round up and reject unknown settings", () => {
  assert.deepEqual(
    ["480p", "720p", "1080p"].map((r) => price(10, r)),
    [25, 40, 90],
  );
  assert.equal(price(5, "480p"), 13);
  for (const args of [
    [3, "480p"],
    [31, "480p"],
    [5.5, "720p"],
    [5, "constructor"],
  ])
    assert.throws(() => price(...args));
});
test("Rewards are capped by duration and actual net spend", () => {
  assert.deepEqual(
    [5, 7, 8, 10, 15, 20, 30].map((t) => reward(t, 200)),
    [2, 3, 4, 5, 7, 10, 15],
  );
  assert.equal(reward(30, 14), 2);
  assert.equal(reward(10, 0), 0);
});
test("Private references are shop isolated and signatures expire", () => {
  process.env.SHOPIFY_API_SECRET = "local-test-secret";
  const r = { shop: "a", kind: "private", status: "private" };
  assert.ok(mayUse(r, "a"));
  assert.ok(!mayUse(r, "b"));
  assert.ok(!mayUse({ ...r, kind: "community", status: "pending" }, "a"));
  const query = Object.fromEntries(
    new URL(mediaPath("a"), "https://localhost").searchParams,
  );
  assert.ok(validSignature("a", query));
  assert.ok(!validSignature("b", query));
  assert.ok(!validSignature("a", { ...query, expires: "1000000000000" }));
});
test("MP4 sample contains a timed video track; fake container rejected", async () => {
  const sample = await readFile(
    new URL("../public/mode-examples/showcase-output.mp4", import.meta.url),
  );
  assert.ok(mediaInfo(sample) > 0);
  assert.throws(() => mediaInfo(Buffer.from("0000ftyp0000")));
  assert.throws(() => mediaInfo(sample.subarray(0, 100)));
});
test("Provider payload includes exactly the approved photos and clip", () => {
  const r = inputFor(
    { images: ["one", "two"] },
    "signed",
    { duration: 5, resolution: "480p", aspectRatio: "9:16" },
    "Camera orbit",
  );
  assert.deepEqual(r.image_urls, ["one", "two"]);
  assert.deepEqual(r.video_urls, ["signed"]);
  assert.match(r.prompt, /Camera orbit/);
});


test("Recreate always includes family-friendly product advertising direction",()=>{
 for(const direction of ["","Camera orbit"]){
  const r=inputFor({images:["one"]},"signed",{duration:10,resolution:"720p",aspectRatio:"9:16"},direction);
  assert.match(r.prompt,/family-friendly, non-sexualized commercial/);
  assert.match(r.prompt,/product as the visual focus/);
  assert.match(r.prompt,/neutral product demonstration/);
  assert.match(r.prompt,/content requirements take priority over the reference and scene direction/);
  if(direction)assert.ok(r.prompt.indexOf(direction)<r.prompt.indexOf("Create a family-friendly"));
  assert.deepEqual(r.video_urls,["signed"]);assert.equal(r.duration,10);
 }
});
