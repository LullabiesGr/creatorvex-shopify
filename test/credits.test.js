import test from "node:test";
import assert from "node:assert/strict";
import {generationCredits,ensureAccount,debitCredits,refundBeforeSubmission,WELCOME_CREDITS,CREDIT_VALUE_CENTS} from "../src/credits.js";
test("one credit per second and fixed denomination",()=>{assert.equal(WELCOME_CREDITS,10);assert.equal(CREDIT_VALUE_CENTS,20);for(const d of [5,10,15])assert.equal(generationCredits(d),d);assert.throws(()=>generationCredits(1))});
test("wallet rejects a mismatched shop identity",async()=>{await assert.rejects(ensureAccount({query(){throw Error("unexpected query")}},"a.myshopify.com",{id:"gid://shopify/Shop/1",myshopifyDomain:"b.myshopify.com"}),{statusCode:403})});
test("insufficient balance prevents a ledger debit",async()=>{let calls=0;await assert.rejects(debitCredits({async query(){calls++;return {rows:[]}}},"a.myshopify.com","job",15),{statusCode:402});assert.equal(calls,1)});
test("successful debit records duration only",async()=>{let i=0;const c={async query(q,p){if(++i===1){assert.equal(p[1],5);return {rows:[{credits:5}]}}assert.equal(p[2],-5);return {rowCount:1}}};assert.equal(await debitCredits(c,"a.myshopify.com","job",5),5);assert.equal(i,2)});
test("refund is idempotent",async()=>{let i=0;const c={async query(q,p){i++;if(i===1)return {rowCount:1,rows:[{delta:5}]};if(i===2){assert.equal(p[1],5);return {rowCount:1}}return {rowCount:0,rows:[]}}};assert.equal(await refundBeforeSubmission(c,"a.myshopify.com","job"),true);assert.equal(await refundBeforeSubmission(c,"a.myshopify.com","job"),false);assert.equal(i,3)});
