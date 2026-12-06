import test from "node:test";
import assert from "node:assert/strict";
import {normalizeStatus,HF_MODEL,VIDEO_SECONDS,VIDEO_RATIO,fallbackConcepts,fallbackPrompt} from "../src/providers.js";
test("normalizes provider status and validates URL",()=>{
 assert.equal(normalizeStatus({status:"queued"}).status,"queued");
 assert.equal(normalizeStatus({status:"unknown"}),null);
 assert.equal(normalizeStatus({status:"completed",video:{url:"https://example.com/a.mp4"}}).video_url,"https://example.com/a.mp4");
 assert.equal(normalizeStatus({status:"completed",video:{url:"javascript:alert(1)"}}).status,"failed");
 assert.equal(normalizeStatus({status:"nsfw"}).status,"nsfw");
});
test("pilot settings",()=>{assert.match(HF_MODEL,/reference-to-video$/);assert.equal(VIDEO_SECONDS,5);assert.equal(VIDEO_RATIO,"9:16")});

test("built-in concepts and production prompt keep the workflow available during provider outages",()=>{
 const product={title:"Rose Lipstick",images:["https://cdn.shopify.com/product.jpg"]};
 for(const purpose of ["advertising","showcase","ugc"]){
  const concepts=fallbackConcepts(product,purpose,{name:"Alex"},[]);
  assert.equal(concepts.length,4);
  assert.ok(concepts.every(c=>["title","style","hook","storyboard","visual_direction","cta"].every(k=>typeof c[k]==="string"&&c[k].trim())));
 }
 const prompt=fallbackPrompt(product,fallbackConcepts(product)[0],{duration:8,ratio:"9:16"},"advertising");
 assert.match(prompt,/8-second 9:16/);
 assert.match(prompt,/Rose Lipstick/);
 assert.match(prompt,/strict appearance references/);
 assert.ok(prompt.length<=1500);
});
