import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createShowcasePublisher} from "../public/showcase-publish.js";
test("closing and reopening the panel does not cancel publishing or duplicate the request",async()=>{
 let resume,calls=0;const messages=[];
 const publisher=createShowcasePublisher({request:async()=>++calls===1?{status:"processing"}:{status:"showcase_published",added:true,count:1},wait:()=>new Promise(r=>{resume=r})});
 const stop=publisher.watch("job",task=>messages.push(task?.message));
 const task=publisher.start("job","carousel");
 await Promise.resolve();stop();
 const reopened=[];const unsubscribe=publisher.watch("job",t=>reopened.push(t?.result));
 assert.equal(publisher.start("job","carousel"),task);assert.equal(calls,1);
 resume();await task.promise;assert.equal(calls,2);assert.equal(task.result.count,1);assert.equal(task.running,false);assert.equal(reopened.at(-1).added,true);unsubscribe();
});
test("failed or unverified publishing displays an error and allows retry",async()=>{
 let n=0;const publisher=createShowcasePublisher({request:async()=>++n===1?{status:"showcase_published",count:0}:{status:"showcase_published",added:true,count:1}});
 const first=publisher.start("job","carousel");await first.promise;assert.match(first.error,/did not confirm/);assert.equal(first.running,false);
 const second=publisher.start("job","carousel");await second.promise;assert.equal(second.result.count,1);
});
test("Shopify errors and processing timeout stay visible",async()=>{
 const a=createShowcasePublisher({request:async()=>({status:"failed",error:"Shopify video processing failed."})});const t=a.start("job","carousel");await t.promise;assert.equal(t.error,"Shopify video processing failed.");
 const b=createShowcasePublisher({request:async()=>({status:"processing"}),attempts:1});const u=b.start("job","carousel");await u.promise;assert.match(u.error,/still processing/);
});
test("showcase panel uses explicit actions, keeps feedback, and server verifies the Shopify metafield",()=>{
 const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");const panel=app.slice(app.indexOf("async function openShowcase("),app.indexOf("async function publish(job"));
 assert.doesNotMatch(panel,/\bconfirm\(/);assert.match(panel,/showcasePublisher\.start\(job\.id,layout\)/);assert.match(panel,/showcasePublisher\.watch/);assert.match(panel,/remove\.disabled=!state\.added/);
 const server=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");const route=server.slice(server.indexOf('app.post("/api/jobs/:id/publish"'),server.indexOf("app.use((err,req,res,next)"));
 assert.match(route,/await getShowcase\(a,job\.product_id\)/);assert.match(route,/status:"showcase_published",added:true/);assert.match(route,/await requirePro\(req\)/);
});
