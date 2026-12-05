import test from "node:test";
import assert from "node:assert/strict";
import {purchasePayload} from "../src/purchase-tracking.js";
const play={event:"play",clientId:"client",playId:"12345678-1234-1234-1234-123456789012",productId:"gid://shopify/Product/1",fileId:"gid://shopify/Video/2"};
test("accepts only valid play references",()=>{assert.ok(purchasePayload(play));assert.equal(purchasePayload({...play,fileId:"bad"}),null)});
test("normalizes purchase, removes repeated products and ignores invalid money",()=>{const x=purchasePayload({event:"purchase",clientId:"client",orderId:"123",productIds:["1","gid://shopify/Product/1","bad"],amount:"12.5",currency:"EUR"});assert.equal(x.orderId,"gid://shopify/Order/123");assert.deepEqual(x.productIds,["gid://shopify/Product/1"]);assert.equal(x.amount,12.5);assert.equal(purchasePayload({...x,amount:-5}).amount,null);assert.equal(purchasePayload({...x,orderId:"bad"}),null)});
