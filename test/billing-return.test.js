import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
const helpers=source.slice(source.indexOf("function proApprovalReturnKey("),source.indexOf("async function openPlans("));
function environment(){
 const map=new Map(),sessionStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const window={shopify:{config:{shop:"one.myshopify.com"}}},location={search:""};
 const actions=new Function("window","location","sessionStorage",helpers+";return {rememberProApproval,takeProApproval}")(window,location,sessionStorage);
 return {...actions,window,location,map};
}
test("a new visit to the same shop consumes the Pro billing destination once",()=>{
 const e=environment();assert.equal(e.takeProApproval(),false);e.rememberProApproval();assert.equal(e.map.size,1);
 e.window.shopify.config.shop="two.myshopify.com";assert.equal(e.takeProApproval(),false);
 e.window.shopify.config.shop="one.myshopify.com";assert.equal(e.takeProApproval(),true);assert.equal(e.takeProApproval(),false);
});
test("expired markers and unavailable storage do not break app initialization",()=>{
 const e=environment();e.rememberProApproval();const [key]=e.map.keys();e.map.set(key,String(Date.now()-3*3600000));assert.equal(e.takeProApproval(),false);assert.equal(e.map.size,0);
 const a=new Function("window","location","sessionStorage",helpers+";return {rememberProApproval,takeProApproval}")({shopify:{config:{shop:"one.myshopify.com"}}},{search:""},{getItem(){throw Error("denied")},setItem(){throw Error("denied")}});
 assert.doesNotThrow(a.rememberProApproval);assert.equal(a.takeProApproval(),false);
});
test("only explicit Pro checkout remembers return; reopened home renders billing without submitting another charge",()=>{
 assert.match(source,/if\(result\.confirmationUrl\)\{if\(kind==="pro"\)rememberProApproval\(\);openShopifyApproval\(result\.confirmationUrl\);return\}/);
 assert.match(source,/resumedApproval&&\(!requestedPage\|\|requestedPage==="studio"\)/);
 assert.match(source,/if\(page==="billing"\)openPlans\(\)/);
 assert.match(source,/event\.persisted&&takeProApproval\(\)\)void openPlans\(\)/);
});
