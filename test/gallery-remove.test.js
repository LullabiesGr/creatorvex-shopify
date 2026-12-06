import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {removeGalleryReference} from "../src/publish.js";
test("gallery removal unlinks only the owned product and preserves the file",async()=>{
 for(const id of ["gid://shopify/Video/2","gid://shopify/MediaImage/3"]){
  const product="gid://shopify/Product/1";
  assert.equal(await removeGalleryReference(async(q,v)=>{assert.match(q,/fileUpdate/);assert.doesNotMatch(q,/fileDelete/);assert.deepEqual(v,{files:[{id,referencesToRemove:[product]}]});return {fileUpdate:{files:[{id}],userErrors:[]}}},product,id),true);
 }
});
test("gallery removal fails closed for invalid IDs and unverified Shopify responses",async()=>{
 const p="gid://shopify/Product/1",f="gid://shopify/Video/2";
 await assert.rejects(removeGalleryReference(()=>{throw Error("unexpected")},p,"invalid"),{statusCode:400});
 await assert.rejects(removeGalleryReference(async()=>({fileUpdate:{files:[],userErrors:[{message:"Denied"}]}}),p,f),{statusCode:422});
 await assert.rejects(removeGalleryReference(async()=>({fileUpdate:{files:[],userErrors:[]}}),p,f),{statusCode:502});
});
test("video and image gallery removal update their own record only after Shopify confirms",()=>{
 const s=readFileSync(new URL("../src/server.js",import.meta.url),"utf8"),i=readFileSync(new URL("../src/image-publishing.js",import.meta.url),"utf8"),a=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
 for(const [code,start,end,reset] of [[s,'app.post("/api/jobs/:id/gallery/remove"','app.post("/api/jobs/:id/publish"',"publish_status='ready'"],[i,'app.post("/api/previews/:id/gallery/remove"','app.post("/api/previews/:id/publish"',"gallery_published=false"]]){
 const route=code.slice(code.indexOf(start),code.indexOf(end));assert.ok(route.indexOf("await removeGalleryReference")>=0);assert.ok(route.indexOf("await removeGalleryReference")<route.indexOf(reset));assert.doesNotMatch(route,/updateShowcase|fileDelete/);
 }
 assert.match(a,/card\.setShowcaseAdded/);assert.match(a,/Remove from product gallery/);assert.match(a,/task\.promise\.then/);
});
