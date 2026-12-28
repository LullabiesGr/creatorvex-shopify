import {stageImage,removeGalleryReference,isRetryableFileState} from "./publish.js";
import {getShowcase,updateShowcase,imageEntry,showcaseCount,layouts} from "./showcase.js";
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function installImagePublishing(app,{db,admin,currentPlan,requirePro,publishingAdmin}){
 async function owned(req,bytes=false){
  if(!uuid.test(req.params.id))throw fail(400,"Invalid image.");
  const {rows:[row]}=await db.query("select p.id,p.shopify_file_id,p.image_publish_status,p.image_publish_error,p.gallery_published"+(bytes?",p.image_bytes":"")+",c.product->>'id' as product_id,c.product->>'title' as product_title from creatorvex.scene_previews p join creatorvex.concept_sets c on c.id=p.concept_set_id and c.shop=p.shop where p.id=$1 and p.shop=$2 and p.status='completed' and p.image_bytes is not null",[req.params.id,req.shop]);
  if(!row||!/^gid:\/\/shopify\/Product\/\d+$/.test(row.product_id||""))throw fail(404,"Saved product image not found.");
  return row;
 }
 app.get("/api/previews/:id/showcase",async(req,res)=>{
  const row=await owned(req),{config}=await getShowcase((q,v)=>admin(req,q,v),row.product_id);
  res.json({added:(config.images||[]).some(x=>x.id===row.shopify_file_id),count:showcaseCount(config),layout:config.layout,publishStatus:row.image_publish_status,billing:await currentPlan(req),galleryPublished:row.gallery_published});
 });
 app.post("/api/previews/:id/showcase",async(req,res)=>{
  const row=await owned(req);
  if(req.body?.action!=="remove"||!row.shopify_file_id)throw fail(400,"Invalid action.");
  const config=await updateShowcase((q,v)=>admin(req,q,v),row.product_id,{action:"remove",fileId:row.shopify_file_id});
  res.json({added:false,count:showcaseCount(config)});
 });
 app.post("/api/previews/:id/gallery/remove",async(req,res)=>{
  const row=await owned(req);
  if(!row.gallery_published||!row.shopify_file_id)throw fail(409,"This image is not marked as added to the product gallery.");
  if(["uploading","linking","unknown"].includes(row.image_publish_status))throw fail(409,"A publishing operation is already in progress.");
  await removeGalleryReference(await publishingAdmin(req),row.product_id,row.shopify_file_id);
  await db.query("update creatorvex.scene_previews set gallery_published=false,image_publish_status='ready',image_publish_error=null where id=$1 and shop=$2 and shopify_file_id=$3",[row.id,req.shop,row.shopify_file_id]);
  res.json({status:"ready",galleryPublished:false});
 });
 app.post("/api/previews/:id/publish",async(req,res)=>{
  const destination=req.body?.destination,layout=req.body?.layout??"carousel";
  if(!["gallery","showcase"].includes(destination)||!layouts.includes(layout))throw fail(400,"Invalid publishing option.");
  const row=await owned(req,true),id=row.id,shop=req.shop;
  if(destination==="showcase"){console.info("Image showcase publish requested",{previewId:id});await requirePro(req)}
  const a=await publishingAdmin(req);
  const update=(status,error=null,fileId=null,gallery=false)=>db.query("update creatorvex.scene_previews set image_publish_status=$3,image_publish_error=$4,shopify_file_id=coalesce($5,shopify_file_id),gallery_published=gallery_published or $6 where id=$1 and shop=$2",[id,shop,status,error,fileId,gallery]);
  if(destination==="gallery"&&row.gallery_published)return res.json({status:"published"});
  if(destination==="showcase"&&["uploading","linking"].includes(row.image_publish_status))return res.json({status:"processing"});
  if(["uploading","linking","unknown"].includes(row.image_publish_status))return res.json({status:row.image_publish_status,error:"An earlier operation is unresolved. Check Shopify Files or the product gallery before retrying."});
  const scopes=await a("query { currentAppInstallation { accessScopes { handle } } }",{}),granted=new Set(scopes.currentAppInstallation?.accessScopes?.map(x=>x.handle));
  if(!granted.has("write_products")||!granted.has("write_files"))throw fail(403,"Approve write_products and write_files permissions first.");
  const product=await a("query($id:ID!){product(id:$id){id}}",{id:row.product_id});
  if(!product.product)throw fail(404,"Original product no longer exists.");
  let fileId=row.shopify_file_id;
  if(!fileId){
   const claim=await db.query("update creatorvex.scene_previews set image_publish_status='uploading',image_publish_error=null where id=$1 and shop=$2 and shopify_file_id is null and image_publish_status in ('not_published','failed') returning id",[id,shop]);
   if(!claim.rowCount)return res.json({status:destination==="showcase"?"processing":"uploading"});
   let source;try{source=await stageImage(row.image_bytes,id,a)}catch{await update("failed","Image staging failed.");throw fail(502,"Could not upload the image to Shopify. Try again.")}
   try{
    const result=(await a("mutation($files:[FileCreateInput!]!){fileCreate(files:$files){files{id fileStatus} userErrors{message}}}",{files:[{originalSource:source,contentType:"IMAGE",alt:(row.product_title+" - AI product image").slice(0,200),filename:"creatorvex-preview-"+id+".jpg",duplicateResolutionMode:"RAISE_ERROR"}]})).fileCreate;
    if(result.userErrors?.length&&!result.files?.length){await update("failed","Shopify rejected image file.");throw fail(422,result.userErrors[0].message)}
    fileId=result.files?.[0]?.id;if(!/^gid:\/\/shopify\/MediaImage\/\d+$/.test(fileId||""))throw Error("Missing image ID");
    await update("processing",null,fileId);return res.json({status:"processing"});
   }catch(e){if(e.statusCode===422)throw e;await update("unknown","File creation could not be confirmed.");throw fail(502,"Check Shopify Files before retrying image upload.")}
  }
  const check=await a("query($id:ID!){node(id:$id){... on MediaImage{id fileStatus image{url}}}}",{id:fileId});
  if(check.node?.fileStatus==="FAILED"||!check.node){await update("failed","Shopify image missing or failed.");return res.json({status:"failed",error:"Shopify image is missing or processing failed. Check Files."})}
  if(check.node.fileStatus!=="READY"||!check.node.image?.url)return res.json({status:"processing"});
  if(destination==="showcase"){
   await updateShowcase(a,row.product_id,{action:"add",layout,fileId,image:imageEntry(check.node,row.product_title)});
   // Read the saved product field, not the proposed value returned by updateShowcase.
   let config;
   for(let i=0;i<3;i++){
    config=(await getShowcase(a,row.product_id)).config;
    if(config.images?.some(image=>image.id===fileId))break;
    if(i===2)throw fail(502,"Shopify did not confirm the image in this showcase. Reopen or retry to reuse the uploaded file.");
    await new Promise(resolve=>setTimeout(resolve,500));
   }
   await db.query("update creatorvex.scene_previews set image_publish_status='ready',image_publish_error=null where id=$1 and shop=$2 and image_publish_status in ('processing','failed')",[id,shop]);
   const count=showcaseCount(config);
   console.info("Image showcase publish verified",{previewId:id,count});
   return res.json({status:"showcase_published",added:true,count,layout:config.layout});
  }
  const claim=await db.query("update creatorvex.scene_previews set image_publish_status='linking' where id=$1 and shop=$2 and not gallery_published and image_publish_status in ('processing','ready','failed') returning id",[id,shop]);
  if(!claim.rowCount)return res.json({status:"linking"});
  try{
   const result=(await a("mutation($files:[FileUpdateInput!]!){fileUpdate(files:$files){files{id} userErrors{code message}}}",{files:[{id:fileId,referencesToAdd:[row.product_id]}]})).fileUpdate;
   if(isRetryableFileState(result)){await update("ready");return res.json({status:"processing"})}
   if(result?.userErrors?.length){await update("failed","Image association rejected.");throw fail(422,result.userErrors[0].message)}
   if(!result.files?.some(f=>f.id===fileId))throw Error("Missing linked file");
   await update("ready",null,null,true);return res.json({status:"published"});
  }catch(e){if(e.statusCode===422)throw e;await update("unknown","Image association could not be confirmed.");throw fail(502,"Check the product gallery before retrying.")}
 });
}
