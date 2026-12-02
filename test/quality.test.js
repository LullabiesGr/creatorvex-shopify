import test from "node:test";
import assert from "node:assert/strict";
import {scoreQuality} from "../src/quality.js";
const baseline={product:95,packaging:80,naturalness:90,visual:100,summary:"Sample review",issues:[]};
test("applies configured category weights",()=>assert.equal(scoreQuality(baseline).score,91));
test("redistributes weights for unobservable categories",()=>assert.equal(scoreQuality({...baseline,naturalness:null,packaging:null}).score,96));
test("does not invent an aggregate for an unidentified product",()=>assert.equal(scoreQuality({...baseline,product:null}).score,null));
test("rejects scores outside 0-100",()=>assert.throws(()=>scoreQuality({...baseline,product:101})));
test("retains zero scores and reports possible defects",()=>{const x=scoreQuality({...baseline,product:0,issues:["Possible packaging distortion"]});assert.equal(x.score,53);assert.equal(x.issues[0],"Possible packaging distortion")});
