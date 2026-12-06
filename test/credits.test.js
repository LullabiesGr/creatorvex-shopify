import test from "node:test";
import assert from "node:assert/strict";
import {generationCredits,ensureAccount,debitCredits,refundBeforeSubmission,WELCOME_CREDITS,CREDIT_VALUE_CENTS} from "../src/credits.js";
test("integer server-computed credit amount and fixed denomination",()=>{assert.equal(WELCOME_CREDITS,20);assert.equal(CREDIT_VALUE_CENTS,20);for(const d of [1,5,10,25,360])assert.equal(generationCredits(d),d);assert.throws(()=>generationCredits(0));assert.throws(()=>generationCredits(2.5))});
test("wallet rejects a mismatched shop identity",async()=>{await assert.rejects(ensureAccount({query(){throw Error("unexpected query")}},"a.myshopify.com",{id:"gid://shopify/Shop/1",myshopifyDomain:"b.myshopify.com"}),{statusCode:403})});
test("insufficient balance prevents a ledger debit",async()=>{let calls=0;await assert.rejects(debitCredits({async query(){calls++;return {rows:[]}}},"a.myshopify.com","job",15),{statusCode:402});assert.equal(calls,2)});
test("successful permanent debit records server-calculated credits",async()=>{let i=0;const c={async query(q,p){i++;if(i===1)return {rows:[]};if(i===2){assert.equal(p[1],5);return {rows:[{credits:5}]}}assert.equal(p[2],-5);assert.equal(p[4],0);return {rowCount:1}}};assert.equal(await debitCredits(c,"a.myshopify.com","job",5),5);assert.equal(i,3)});
test("monthly funds are spent before permanent funds",async()=>{let i=0;const c={async query(q,p){i++;if(i===1)return {rows:[{id:"g",remaining:3}]};if(i===2){assert.equal(p[1],2);return {rows:[{credits:8}]}}if(i===3){assert.equal(p[1],3);return {rowCount:1}}assert.deepEqual(p,["a.myshopify.com","job",-5,"g",3]);return {rowCount:1}}};assert.equal(await debitCredits(c,"a.myshopify.com","job",5),8);assert.equal(i,4)});
test("refund is idempotent and restores each original bucket",async()=>{let i=0;const c={async query(q,p){i++;if(i===1)return {rowCount:1,rows:[{delta:5,pro_credits:3,pro_grant_id:"g"}]};if(i===2){assert.equal(p[1],2);return {rowCount:1}}if(i===3){assert.equal(p[1],3);assert.match(q,/period_end>now\(\)/);return {rowCount:1}}return {rowCount:0,rows:[]}}};assert.equal(await refundBeforeSubmission(c,"a.myshopify.com","job"),true);assert.equal(await refundBeforeSubmission(c,"a.myshopify.com","job"),false);assert.equal(i,4)});

test("reinstall clears checkout state from the removed installation",async()=>{
 const queries=[];
 const client={async query(sql){
  queries.push(sql);
  if(queries.length===1)return {rows:[{shop:"a.myshopify.com",uninstalled_at:new Date()}]};
  if(queries.length===2)return {rowCount:0,rows:[]};
  if(queries.length===3)return {rows:[{credits:25}]};
  return {rowCount:1,rows:[]};
 }};
 const credits=await ensureAccount(client,"a.myshopify.com",{id:"gid://shopify/Shop/1",myshopifyDomain:"a.myshopify.com",name:"A",email:"a@example.com"});
 assert.equal(credits,25);
 assert.equal(queries.length,4);
 assert.match(queries[3],/billing_checkouts set status='canceled'/);
 assert.match(queries[3],/'pending'/);
});
