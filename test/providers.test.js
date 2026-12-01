import test from "node:test";
import assert from "node:assert/strict";
import {normalizeStatus,HF_MODEL,VIDEO_SECONDS,VIDEO_RATIO} from "../src/providers.js";
test("normalizes provider status and validates URL",()=>{
 assert.equal(normalizeStatus({status:"queued"}).status,"queued");
 assert.equal(normalizeStatus({status:"unknown"}),null);
 assert.equal(normalizeStatus({status:"completed",video:{url:"https://example.com/a.mp4"}}).video_url,"https://example.com/a.mp4");
 assert.equal(normalizeStatus({status:"completed",video:{url:"javascript:alert(1)"}}).status,"failed");
 assert.equal(normalizeStatus({status:"nsfw"}).status,"nsfw");
});
test("pilot settings",()=>{assert.match(HF_MODEL,/reference-to-video$/);assert.equal(VIDEO_SECONDS,5);assert.equal(VIDEO_RATIO,"9:16")});
