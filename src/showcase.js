export const layouts=["carousel","grid","featured","stories"];
const namespace="$app:showcase",key="video_showcase";
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
export function shopifyMediaUrl(value){
  try{const u=new URL(value);return u.protocol==="https:"&&u.hostname==="cdn.shopify.com"&&!u.username&&!u.password&&!u.port?u.href:null}catch{return null}
}
export function readShowcase(field){
  if(!field)return {layout:"carousel",videos:[]};
  let value;try{value=JSON.parse(field.value)}catch{throw fail(409,"Invalid showcase configuration. Contact support.")}
  if(!layouts.includes(value?.layout)||!Array.isArray(value.videos)||(value.images!==undefined&&!Array.isArray(value.images)))throw fail(409,"Invalid showcase configuration. Contact support.");
  return value;
}
export async function getShowcase(admin,productId){
  const result=await admin("query($id:ID!,$ns:String!,$key:String!){product(id:$id){id metafield(namespace:$ns,key:$key){value compareDigest}}}",{id:productId,ns:namespace,key});
  if(!result.product)throw fail(404,"Original product not found.");
  return {field:result.product.metafield,config:readShowcase(result.product.metafield)};
}
export function showcaseCount(config){return config.videos.length+(config.images?.length||0)}
export async function updateShowcase(admin,productId,{action,layout,fileId,video,image}){
  if(!["add","remove","layout"].includes(action)||((action==="add"||action==="layout")&&!layouts.includes(layout)))throw fail(400,"Invalid showcase action or layout.");
  if(action==="add"&&((Boolean(video)===Boolean(image))||!shopifyMediaUrl((video||image)?.url)||(video||image)?.id!==fileId||!(image?/^gid:\/\/shopify\/MediaImage\/\d+$/:/^gid:\/\/shopify\/Video\/\d+$/).test(fileId)))throw fail(400,"Shopify media is not ready.");
  if(action==="remove"&&!fileId)throw fail(400,"No published file.");
  for(let i=0;i<3;i++){
    const {field,config}=await getShowcase(admin,productId);
    const videos=action==="add"&&video?[...config.videos.filter(v=>v.id!==fileId),video]:action==="remove"?config.videos.filter(v=>v.id!==fileId):config.videos;
    const existingImages=config.images||[];
    const images=action==="add"&&image?[...existingImages.filter(v=>v.id!==fileId),image]:action==="remove"?existingImages.filter(v=>v.id!==fileId):existingImages;
    if(videos.length+images.length>12)throw fail(409,"A product can have up to 12 showcase items. Remove one first.");
    const next={layout:action==="remove"?config.layout:layout,videos,...(images.length||config.images!==undefined?{images}:{})};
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

export function imageEntry(file,title){
 const url=shopifyMediaUrl(file?.image?.url);
 if(!url||!/^gid:\/\/shopify\/MediaImage\/\d+$/.test(file?.id||""))throw fail(409,"Shopify is preparing the image. Try again shortly.");
 return {id:file.id,url,poster:url,title:String(title||"Product image").slice(0,160)};
}

// Fallback for themes where the app-owned Liquid field is not available.
// Never return unpublished products, unrelated products or provider URLs.
export async function publicShowcase(admin,productId){
 if(typeof productId!=="string"||!/^\d{1,24}$/.test(productId))throw fail(400,"Invalid product.");
 const gid="gid://shopify/Product/"+productId;
 const data=await admin("query($q:String!,$ns:String!,$key:String!){products(first:1,query:$q){nodes{id status metafield(namespace:$ns,key:$key){value}}}}",{q:"id:"+productId+" AND published_status:published",ns:namespace,key});
 const product=data.products?.nodes?.find(p=>p.id===gid&&p.status==="ACTIVE");
 if(!product)return null;
 const config=readShowcase(product.metafield);
 const clean=(item,kind)=>{
  if(!item||!(kind==="video"?/^gid:\/\/shopify\/Video\/\d+$/:/^gid:\/\/shopify\/MediaImage\/\d+$/).test(item.id||""))return null;
  const url=shopifyMediaUrl(item.url);if(!url)return null;
  return {id:item.id,url,poster:shopifyMediaUrl(item.poster),title:String(item.title||"Product media").slice(0,160)};
 };
 const videos=config.videos.slice(0,12).map(v=>clean(v,"video")).filter(Boolean);
 const images=(config.images||[]).slice(0,12-videos.length).map(v=>clean(v,"image")).filter(Boolean);
 return {layout:config.layout,videos,images};
}
