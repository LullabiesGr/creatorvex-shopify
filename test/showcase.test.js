import test from "node:test";
import assert from "node:assert/strict";
import {getShowcase,updateShowcase,shopifyMediaUrl,videoEntry,publicShowcase} from "../src/showcase.js";
const productId="gid://shopify/Product/1",id="gid://shopify/Video/2",url="https://cdn.shopify.com/videos/c/vp/video.mp4";
test("only HTTPS Shopify CDN media is accepted",()=>{assert.equal(shopifyMediaUrl(url),url);for(const u of ["http://cdn.shopify.com/a","https://evil.test/a","https://cdn.shopify.com.evil.test/a","javascript:alert(1)"])assert.equal(shopifyMediaUrl(u),null)});
test("choose MP4 and safe poster",()=>{assert.deepEqual(videoEntry({id,sources:[{url,mimeType:"video/mp4",height:720}],preview:{image:{url:"https://evil.test/a"}}},"Dress"),{id,url,poster:null,title:"Dress"})});
test("showcase writes are idempotent and separate from the gallery",async()=>{
 let field=null,writes=0;
 const admin=async(q,v)=>{if(q.startsWith("query"))return {product:{id:productId,metafield:field}};assert.equal(v.fields[0].compareDigest,field?.compareDigest??null);field={value:v.fields[0].value,compareDigest:"digest"+(++writes)};return {metafieldsSet:{metafields:[{id:"m"}],userErrors:[]}}};
 const args={action:"add",layout:"grid",fileId:id,video:{id,url,title:"Dress",poster:null}};
 assert.equal((await updateShowcase(admin,productId,args)).videos.length,1);
 await updateShowcase(admin,productId,args);assert.equal(writes,1);
 await updateShowcase(admin,productId,{action:"layout",layout:"stories"});
 assert.equal((await getShowcase(admin,productId)).config.layout,"stories");
 await updateShowcase(admin,productId,{action:"remove",fileId:id});assert.equal((await getShowcase(admin,productId)).config.videos.length,0);
});

test("public showcase fallback reads only the requested published product and safe app-owned media",async()=>{
 const good={id,url,poster:null,title:"Dress"};
 const image={id:"gid://shopify/MediaImage/3",url:"https://cdn.shopify.com/s/files/photo.jpg",title:"Photo"};
 const result=await publicShowcase(async(q,v)=>{
  assert.equal(v.q,"id:1 AND published_status:published");assert.equal(v.ns,"$app:showcase");assert.equal(v.key,"video_showcase");
  return {products:{nodes:[{id:productId,status:"ACTIVE",metafield:{value:JSON.stringify({layout:"grid",videos:[good,{...good,url:"https://evil.test/video.mp4"}],images:[image]})}}]}};
 },"1");
 assert.deepEqual(result,{layout:"grid",videos:[good],images:[{...image,poster:null}]});
 for(const nodes of [[],[{id:"gid://shopify/Product/9",status:"ACTIVE"}],[{id:productId,status:"DRAFT"}]])assert.equal(await publicShowcase(async()=>({products:{nodes}}),"1"),null);
 await assert.rejects(publicShowcase(async()=>{throw Error("unexpected query")},"1 OR status:active"),{statusCode:400});
});
