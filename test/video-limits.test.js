import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../src/server.js",import.meta.url),"utf8");
const route=source.slice(source.indexOf('app.post("/api/jobs"'),source.indexOf('app.get("/api/jobs/:id"'));
test("video submission has no per-shop, global or weighted daily cap",()=>{assert.ok(route.length>1000);assert.doesNotMatch(route,/DAILY_VIDEO|GLOBAL_DAILY_VIDEO|interval '24 hours'|daily (?:video|generation) capacity/);});
test("video submission retains wallet, idempotency and reference protection",()=>{assert.match(route,/ensureAccount/);assert.match(route,/expectedCredits!==s.credits/);assert.match(route,/balance<generationCredits/);assert.match(route,/debitCredits/);assert.match(route,/idempotency_key/);assert.match(route,/assertUgcConfirmation/);});
