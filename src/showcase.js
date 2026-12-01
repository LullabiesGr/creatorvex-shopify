export const layouts=["carousel","grid","featured","stories"];
const namespace="$app:showcase",key="video_showcase";
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
export function shopifyMediaUrl(value){
  try{const u=new URL(value);return u.protocol==="https:"&&u.hostname==="cdn.shopify.com"&&!u.username&&!u.password&&!u.port?u.href:null}catch{return null}
}
export function readShowcase(field){
  if(!field)return {layout:"carousel",videos:[]};
  let value;try{value=JSON.parse(field.value)}catch{throw fail(409,"Invalid showcase configuration. Contact support.")}
  if(!layouts.includes(value?.layout)||!Array.isArray(value.videos))throw fail(409,"Invalid showcase configuration. Contact support.");
  return value;
}
export async function getShowcase(admin,productId){
  const result=await admin("query($id:ID!,$ns:String!,$key:String!){product(id:$id){id metafield(namespace:$ns,key:$key){value compareDigest}}}",{id:productId,ns:namespace,key});
  if(!result.product)throw fail(404,"Original product not found.");
  return {field:result.product.metafield,config:readShowcase(result.product.metafield)};
}
export async function updateShowcase(admin,productId,{action,layout,fileId,video}){
  if(!["add","remove","layout"].includes(action)||((action==="add"||action==="layout")&&!layouts.includes(layout)))throw fail(400,"Invalid showcase action or layout.");
  if(action==="add"&&(!video||!shopifyMediaUrl(video.url)||video.id!==fileId))throw fail(400,"Shopify video is not ready.");
  if(action==="remove"&&!fileId)throw fail(400,"No published file.");
  for(let i=0;i<3;i++){
    const {field,config}=await getShowcase(admin,productId);
    const videos=action==="add"?[...config.videos.filter(v=>v.id!==fileId),video]:action==="remove"?config.videos.filter(v=>v.id!==fileId):config.videos;
    if(videos.length>12)throw fail(409,"A product can have up to 12 showcase videos. Remove one first.");
    const next={layout:action==="remove"?config.layout:layout,videos};
    if(JSON.stringify(next)===JSON.stringify(config))return next;
    const result=await admin("mutation($fields:[MetafieldsSetInput!]!){metafieldsSet(metafields:$fields){metafields{id} userErrors{code message}}}",{fields:[{ownerId:productId,namespace,key,type:"json",value:JSON.stringify(next),compareDigest:field?.compareDigest??null}]});
    const errors=result.metafieldsSet?.userErrors||[];
    if(!errors.length&&result.metafieldsSet?.metafields?.length)return next;
    if(!errors.some(e=>e.code==="STALE_OBJECT"||e.code==="INVALID_COMPARE_DIGEST"))throw fail(422,"Shopify could not save the video showcase.");
  }
  throw fail(409,"Showcase changed concurrently. Refresh and try again.");
}
export function videoEntry(file, title){
  const sources=(file?.sources||[]).filter(s=>s.mimeType==="video/mp4"&&shopifyMediaUrl(s.url)).sort((a,b)=>Math.abs((a.height||720)-720)-Math.abs((b.height||720)-720));
  if(!sources.length)throw fail(409,"Shopify is preparing the playable MP4. Try again shortly.");
  return {id:file.id,url:shopifyMediaUrl(sources[0].url),poster:shopifyMediaUrl(file.preview?.image?.url),title:String(title||"Product video").slice(0,160)};
}
