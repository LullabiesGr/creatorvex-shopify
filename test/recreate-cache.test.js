import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createMediaCache,createR2Cache,correctMedia,r2ObjectKey} from "../src/recreate-cache.js";
test("media cache coalesces range reads, evicts and expires entries",async()=>{
 let time=0,loads=0;
 const c=createMediaCache({maxBytes:8,maxItem:4,ttl:100,now:()=>time});
 const load=async()=>{loads++;return Buffer.from("1234")};
 const [a,b]=await Promise.all([c.get("a",4,load),c.get("a",4,load)]);
 assert.deepEqual(a,b);assert.equal(loads,1);
 await c.get("a",4,load);assert.equal(loads,1);
 await c.get("b",4,load);await c.get("c",4,load);await c.get("a",4,load);assert.equal(loads,4);
 time=101;await c.get("a",4,load);assert.equal(loads,5);
 assert.equal(await c.get("oversize",5,load),null);
 assert.equal(await c.get("wrong",3,load),null);
});
test("media cache rejects excess concurrent loads and permits retry after failure",async()=>{
 const c=createMediaCache({maxBytes:8,maxItem:4,maxLoads:1});
 let finish;const p=c.get("a",4,()=>new Promise(resolve=>finish=resolve));
 await Promise.resolve();
 assert.equal(await c.get("b",4,async()=>Buffer.from("abcd")),null);
 finish(Buffer.from("abcd"));await p;
 await assert.rejects(c.get("b",4,async()=>{throw Error("temporary")}));
 assert.deepEqual(await c.get("b",4,async()=>Buffer.from("abcd")),Buffer.from("abcd"));
});
test("R2 keys are scoped to immutable content, verified bytes and opt-in config",()=>{
 const bytes=Buffer.from("media"),digest=createHash("sha256").update(bytes).digest("hex");
 assert.ok(correctMedia(bytes,5,digest));assert.equal(correctMedia(bytes,4,digest),false);
 assert.equal(correctMedia(Buffer.from("other"),5,digest),false);
 assert.match(r2ObjectKey("00000000-0000-4000-8000-000000000001",digest),/^recreate-cache\/v1\//);
 assert.throws(()=>r2ObjectKey("../private",digest));
 assert.equal(createR2Cache({}),null);assert.equal(createR2Cache({R2_CACHE_ENABLED:"true"}),null);
});
