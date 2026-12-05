import test from "node:test";
import assert from "node:assert/strict";
import {purchasePayload,createPixelProvisioner} from "../src/purchase-tracking.js";
const play={event:"play",clientId:"client",playId:"12345678-1234-1234-1234-123456789012",productId:"gid://shopify/Product/1",fileId:"gid://shopify/Video/2"};
test("accepts only valid play references",()=>{assert.ok(purchasePayload(play));assert.equal(purchasePayload({...play,fileId:"bad"}),null)});
test("normalizes purchase, removes repeated products and ignores invalid money",()=>{const x=purchasePayload({event:"purchase",clientId:"client",orderId:"123",productIds:["1","gid://shopify/Product/1","bad"],amount:"12.5",currency:"EUR"});assert.equal(x.orderId,"gid://shopify/Order/123");assert.deepEqual(x.productIds,["gid://shopify/Product/1"]);assert.equal(x.amount,12.5);assert.equal(purchasePayload({...x,amount:-5}).amount,null);assert.equal(purchasePayload({...x,orderId:"bad"}),null)});

test("automatic provisioning coalesces concurrent requests and reuses matching pixel",async()=>{
 process.env.SHOPIFY_API_SECRET="test-only";
 let pixel=null,reads=0,creates=0;
 const admin=async(req,q,vars)=>{
  if(q.startsWith("{webPixel")){reads++;return {webPixel:pixel}}
  creates++;pixel={id:"gid://shopify/WebPixel/1",settings:vars.pixel.settings};return {webPixelCreate:{webPixel:pixel,userErrors:[]}}
 };
 let clock=0;const ensure=createPixelProvisioner(admin,{now:()=>clock,successTtl:100,retryTtl:10});
 const req={shop:"demo.myshopify.com"};
 assert.deepEqual(await Promise.all([ensure(req),ensure(req)]),[true,true]);
 assert.equal(creates,1);assert.equal(reads,1);
 clock=200;assert.equal(await ensure(req),true);assert.equal(reads,2);assert.equal(creates,1);
});
test("failed provisioning backs off and retries without breaking app",async()=>{
 let clock=0,calls=0;
 const ensure=createPixelProvisioner(async()=>{calls++;throw Error("not released")},{now:()=>clock,retryTtl:100});
 const req={shop:"retry.myshopify.com"};
 assert.equal(await ensure(req),false);const previous=calls;
 assert.equal(await ensure(req),false);assert.equal(calls,previous);
 clock=101;assert.equal(await ensure(req),false);assert.ok(calls>previous);
});
