import test from "node:test";
import assert from "node:assert/strict";
import {creatorQuota,assertCreatorQuota} from "../src/creators.js";
const row=(status,is_default=false)=>({status,is_default});
test("Free counts only personal ready and active creators",()=>{const q=creatorQuota([row("completed",true),row("completed"),row("queued"),row("failed"),row("submission_unknown")],{pro:false});assert.equal(q.used,2);assert.equal(q.limit,2);assert.equal(q.canCreate,false)});
test("Free allows first and second creator, rejects third",()=>{assert.equal(assertCreatorQuota([],{pro:false}).canCreate,true);assert.equal(assertCreatorQuota([row("in_progress")],{pro:false}).canCreate,true);assert.throws(()=>assertCreatorQuota([row("completed"),row("submitting")],{pro:false}),e=>e.statusCode===403)});
test("Pro has no library cap; billing failure cannot bypass Free cap",()=>{assert.equal(assertCreatorQuota(Array.from({length:200},()=>row("completed")),{pro:true}).limit,null);assert.throws(()=>assertCreatorQuota([row("completed"),row("completed")],{available:false}),e=>e.statusCode===503)});
