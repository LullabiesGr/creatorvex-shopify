import test from "node:test";
import assert from "node:assert/strict";
import {failedVideo,rejectedVideo,persistVideoState,recoverVideoRefunds} from "../src/video-state.js";
const shop="example.myshopify.com",id="00000000-0000-4000-8000-000000000001";
test("terminal failures include NSFW and cancellation, not ambiguous requests or completed videos",()=>{
 for(const s of ["failed","nsfw","canceled"])assert.ok(failedVideo(s));
 for(const s of ["completed","queued","in_progress","submission_unknown"])assert.equal(failedVideo(s),false);
 for(const httpStatus of [400,402,422,429])assert.ok(rejectedVideo({httpStatus}));
 for(const httpStatus of [500,502,504,408,undefined])assert.equal(rejectedVideo({httpStatus}),false);
});
test("confirmed failure restores original buckets atomically and only once",async()=>{
 let claimed=false,refunded=false;const calls=[];
 const c={query:async(sql,params)=>{calls.push({sql,params});if(sql.startsWith("update creatorvex.jobs")){assert.match(sql,/shop=\$6/);assert.match(sql,/'queued','in_progress'/);if(claimed)return {rows:[]};claimed=true;return {rows:[{id,status:"nsfw"}]}}
 if(sql.startsWith("insert into creatorvex.credit_ledger")){assert.equal(params[0],shop);assert.equal(params[1],id);if(refunded)return {rows:[],rowCount:0};refunded=true;return {rows:[{delta:25,pro_credits:20,pro_grant_id:"grant"}],rowCount:1}}
 return {rowCount:1};}};
 assert.equal((await persistVideoState(c,shop,id,{status:"nsfw"})).status,"nsfw");
 assert.equal(calls[2].params[1],5);assert.equal(calls[3].params[1],20);
 assert.equal(await persistVideoState(c,shop,id,{status:"failed"}),null);
 assert.equal(calls.filter(x=>x.sql.startsWith("insert into creatorvex.credit_ledger")).length,1);
});
test("successful and in-progress videos do not refund",async()=>{for(const status of ["completed","in_progress"]){const c={query:async(sql,args)=>{assert.match(sql,/^update creatorvex.jobs/);assert.equal(args[1],status);return {rows:[{status}]}}};await persistVideoState(c,shop,id,{status})}});
test("historical recovery selects only failed debits without an existing refund",async()=>{let calls=0;const c={query:async(sql,args)=>{calls++;assert.match(sql,/j.shop=\$1/);assert.match(sql,/not exists/);assert.match(sql,/'failed','nsfw','canceled'/);assert.equal(args[0],shop);return {rows:[]}}};assert.equal(await recoverVideoRefunds(c,shop),0);assert.equal(calls,1)});
