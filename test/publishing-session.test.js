import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createPublishingAdmin,isRetryableFileState} from "../src/publish.js";
import {retryPublishingSession,isPublishingPath} from "../public/publishing-session.js";
const response=(status,marked=false)=>({status,headers:{get:()=>marked?"1":null}});
test("stale token exchange is safely retryable before any Shopify publishing mutation",async()=>{
 let mutations=0,logs=[];
 const graphql=async()=>{mutations++;return {ok:true}};
 for(const code of [400,401])await assert.rejects(createPublishingAdmin({exchange:async()=>{throw Object.assign(Error("provider"),{httpStatus:code})},graphql,log:(...x)=>logs.push(x)}),{statusCode:401,retryShopifySession:true});
 assert.equal(mutations,0);assert.deepEqual(logs,[["token_exchange",400],["token_exchange",401]]);
});
test("retry uses new session once; permissions and mutation failures are not bypassed",async()=>{
 let calls=0;
 const r=await retryPublishingSession(async()=>++calls===1?response(401,true):response(200),async()=>{});
 assert.equal(r.status,200);assert.equal(calls,2);
 for(const status of [400,403,502,401]){calls=0;assert.equal((await retryPublishingSession(async()=>{calls++;return response(status)},async()=>{})).status,status);assert.equal(calls,1)}
 calls=0;await retryPublishingSession(async()=>{calls++;return response(401,true)},async()=>{});assert.equal(calls,2);
 await assert.rejects(createPublishingAdmin({exchange:async()=>{throw Object.assign(Error("denied"),{httpStatus:403})},graphql:async()=>{throw Error("unexpected")}}),{httpStatus:403});
 assert.equal(isPublishingPath("jobs/123/publish"),true);assert.equal(isPublishingPath("previews/123/gallery/remove"),true);assert.equal(isPublishingPath("billing/cancel"),false);
});
test("online token is reused across stages, transport errors are logged without enabling unsafe retry",async()=>{
 let exchanges=0,logs=[];
 const a=await createPublishingAdmin({exchange:async()=>{exchanges++;return "online-token"},graphql:async(token,q)=>{assert.equal(token,"online-token");if(q.includes("fileUpdate"))throw Object.assign(Error("400"),{httpStatus:400});return {ok:true}},log:(...x)=>logs.push(x)});
 await a("query { currentAppInstallation { accessScopes { handle } } }",{});
 await assert.rejects(a("mutation { fileUpdate(files:[]) { files { id } } }",{}),e=>e.httpStatus===400&&!e.retryShopifySession);
 assert.equal(exchanges,1);assert.deepEqual(logs,[["file_update",400]]);
});
test("only explicit not-ready or locked file errors resume polling",()=>{
 for(const code of ["FILE_LOCKED","NON_READY_STATE"])assert.equal(isRetryableFileState({files:[],userErrors:[{code}]}),true);
 assert.equal(isRetryableFileState({files:[],userErrors:[{code:"INVALID"}]}),false);assert.equal(isRetryableFileState({files:[{id:"file"}],userErrors:[{code:"FILE_LOCKED"}]}),false);
});
test("both publishing routes obtain token before upload claim and stale exchange returns Shopify retry header",()=>{
 const s=readFileSync(new URL("../src/server.js",import.meta.url),"utf8"),i=readFileSync(new URL("../src/image-publishing.js",import.meta.url),"utf8");
 const v=s.slice(s.indexOf('app.post("/api/jobs/:id/publish"'),s.indexOf("app.use((err,req,res,next)"));
 const p=i.slice(i.indexOf('app.post("/api/previews/:id/publish"'));
 for(const code of [v,p]){assert.ok(code.indexOf("await publishingAdmin(req)")>=0);assert.ok(code.indexOf("await publishingAdmin(req)")<code.indexOf("set "+(code===v?"publish_status":"image_publish_status")+"='uploading'"));assert.match(code,/isRetryableFileState\(result\)/)}
 assert.match(s,/if\(err.retryShopifySession===true\)/);assert.match(s,/X-Shopify-Retry-Invalid-Session-Request/);
});
