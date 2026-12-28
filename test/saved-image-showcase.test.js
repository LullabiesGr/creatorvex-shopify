import test from "node:test";
import assert from "node:assert/strict";
import {installImagePublishing} from "../src/image-publishing.js";
import {createShowcasePublisher} from "../public/showcase-publish.js";

const id="00000000-0000-4000-8000-000000000001";
const fileId="gid://shopify/MediaImage/23";
function setup({pro=true,staleReads=0,newUpload=false}={}){
 const row={id,product_id:"gid://shopify/Product/42",product_title:"Gift Card",gallery_published:false,
  shopify_file_id:newUpload?null:fileId,image_publish_status:newUpload?"not_published":"processing",
  image_bytes:Buffer.from([255,216,255,1,2,3,4,5,6,7,8,9,10])};
 const counts={uploads:0,writes:0,reads:0};
 let field=null;
 const admin=async(q,v)=>{
  if(q.includes("accessScopes"))return {currentAppInstallation:{accessScopes:[{handle:"write_products"},{handle:"write_files"}]}};
  if(q.includes("stagedUploadsCreate"))return {stagedUploadsCreate:{stagedTargets:[{url:"https://upload.example.com",parameters:[],resourceUrl:"https://upload.example.com/file.jpg"}]}};
  if(q.includes("fileCreate(")){counts.uploads++;return {fileCreate:{files:[{id:fileId}],userErrors:[]}}}
  if(q.includes("node("))return {node:{id:fileId,fileStatus:"READY",image:{url:"https://cdn.shopify.com/gift.jpg"}}};
  if(q.includes("metafieldsSet(")){
   counts.writes++;
   field={value:v.fields[0].value,compareDigest:String(counts.writes)};
   return {metafieldsSet:{metafields:[{id:"field"}],userErrors:[]}};
  }
  if(q.includes("product(id:")){
   if(field&&q.includes("metafield(")&&++counts.reads<=staleReads)return {product:{metafield:null}};
   return {product:{id:row.product_id,metafield:field}};
  }
  assert.fail("Unexpected Shopify operation: "+q);
 };
 const routes=new Map();
 const app={post:(path,fn)=>routes.set(path,fn),get(){}};
 const db={async query(sql,args){
  if(sql.startsWith("select"))return {rows:[{...row}]};
  if(args[4])row.shopify_file_id=args[4];
  row.image_publish_status=args[2]||"ready";
  return {rowCount:1};
 }};
 installImagePublishing(app,{db,requirePro:async()=>{if(!pro)throw Object.assign(Error("Pro required"),{statusCode:403})},publishingAdmin:async()=>admin,admin:(_,q,v)=>admin(q,v)});
 const send=async(path,body)=>{
  let data;
  await routes.get("/api/previews/:id/"+path)({shop:"example.myshopify.com",params:{id},body},{json:value=>{data=value}});
  return data;
 };
 return {counts,publish:()=>send("publish",{destination:"showcase",layout:"grid"}),remove:()=>send("showcase",{action:"remove"})};
}

test("Gift Card image uploads once, verifies after a stale read, and supports remove/re-add",async t=>{
 t.mock.method(globalThis,"fetch",async()=>({ok:true}));
 const {publish,remove,counts}=setup({newUpload:true,staleReads:1});
 const publisher=createShowcasePublisher({media:"image",request:publish,wait:async()=>{}});
 const task=publisher.start(id,"grid");
 assert.equal(publisher.start(id,"grid"),task);
 await task.promise;
 assert.deepEqual(task.result,{status:"showcase_published",layout:"grid",added:true,count:1});
 assert.deepEqual(counts,{uploads:1,writes:1,reads:2});
 assert.equal((await publish()).count,1);
 assert.equal(counts.writes,1);
 assert.deepEqual(await remove(),{added:false,count:0});
 assert.equal((await publish()).count,1);
 assert.equal(counts.uploads,1);
});
test("a successful mutation alone cannot report a published image",async()=>{
 const {publish,counts}=setup({staleReads:10});
 await assert.rejects(publish(),{statusCode:502});
 assert.equal(counts.reads,3);
 assert.equal(counts.writes,1);
});
test("non-Pro image requests stop before upload or mutation",async()=>{
 const {publish,counts}=setup({pro:false,newUpload:true});
 await assert.rejects(publish(),{statusCode:403});
 assert.deepEqual(counts,{uploads:0,writes:0,reads:0});
});
test("image publisher rejects an unconfirmed or empty result",async()=>{
 for(const data of [{count:1},{added:true,count:0}]){
  const publisher=createShowcasePublisher({media:"image",request:async()=>({status:"showcase_published",...data})});
  const task=publisher.start(id,"grid");
  await task.promise;
  assert.equal(task.result,null);
  assert.match(task.error,/did not confirm.*image/);
 }
});

import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

test("saved image works without browser dialogs and survives a card redraw during processing",async()=>{
 const source=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
 const cards=source.slice(source.indexOf("const imageShowcasePublisher="),source.indexOf("async function checkOwnerNav("));
 class Element {
  children=[];textContent="";hidden=false;isConnected=true;
  constructor(tag,text){this.tag=tag;this.textContent=text||""}
  append(...items){this.children.push(...items)}
  replaceChildren(...items){this.children=items}
  setAttribute(){}
  querySelectorAll(tag){return this.children.flatMap(n=>[...(n.tag===tag?[n]:[]),...n.querySelectorAll(tag)])}
  get text(){return this.hidden?"":[this.textContent,...this.children.map(n=>n.text)].join(" ")}
 }
 const root=new Element("main");
 const node=(tag,text)=>new Element(tag,text);
 const button=(label,click)=>Object.assign(node("s-button",label),{click});
 const click=label=>root.querySelectorAll("s-button").find(b=>b.textContent===label).click();
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 let requests=0,resume;
 const render=runInNewContext(cards+"\nrenderSavedPreviewCards",{
  node,button,toast(){},reuseButton:()=>node("button"),loading:text=>node("p",text),
  confirm:()=>false,
  createShowcasePublisher:opts=>createShowcasePublisher({...opts,wait:()=>new Promise(resolve=>{resume=resolve})}),
  api:async(path,body)=>{
   if(path==="showcase-settings")return {layout:"carousel"};
   if(path==="previews/"+id+"/publish"){
    assert.equal(body.destination,"showcase");
    if(++requests===1)return {status:"processing"};
    return {status:"showcase_published",added:true,count:1,layout:"carousel"};
   }
   assert.equal(path,"previews/"+id+"/showcase");
   return {billing:{pro:true},layout:"carousel",added:false,count:0};
  }
 });
 const draw=()=>render(root,[{product_title:"Gift Card",id,created_at:Date.now(),image_publish_status:"not_published"}]);
 draw();
 await click("Add to Showcase");
 click("Publish image to showcase");
 await tick();
 assert.equal(requests,1);
 assert.doesNotMatch(root.text,/0 media item/);
 root.children[0].isConnected=false;
 draw();
 resume();
 await tick();
 assert.equal(requests,2);
 assert.match(root.text,/1 media item/);
 await click("Remove from showcase");
 assert.match(root.text,/0 media item/);
 assert.match(root.text,/Publish image to showcase/);
});

test("lost publish response checks the saved image without repeating the mutation",async()=>{
 const source=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
 const fragment=source.slice(source.indexOf("const imageShowcasePublisher="),source.indexOf("function renderSavedPreviewCards("));
 const calls=[];
 const publisher=runInNewContext(fragment+"\nimageShowcasePublisher",{
  createShowcasePublisher,
  api:async(path,body,options)=>{
   calls.push(path);
   if(body){assert.equal(options.quiet,true);throw new TypeError("Network interrupted")}
   return {added:true,count:2,layout:"grid"};
  }
 });
 const task=publisher.start(id,"grid");
 await task.promise;
 assert.equal(task.result?.count,2);
 assert.deepEqual(calls,["previews/"+id+"/publish","previews/"+id+"/showcase"]);
});
