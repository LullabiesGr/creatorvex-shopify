// The URL is provided by the video provider, never directly by the browser.
const MAX_BYTES=40*1024*1024;
export async function stageVideo(videoUrl,id,admin){
 const u=new URL(videoUrl);
 if(u.protocol!=="https:"||u.username||u.password||u.port)throw Error("Invalid source URL");
 const r=await fetch(u,{redirect:"error",signal:AbortSignal.timeout(30000)});
 if(!r.ok||!r.body)throw Error("Source unavailable");
 const contentType=(r.headers.get("content-type")||"").split(";")[0];
 if(!["video/mp4","application/octet-stream"].includes(contentType))throw Error("Expected MP4");
 if(Number(r.headers.get("content-length"))>MAX_BYTES)throw Error("Video too large");
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BYTES)throw Error("Video too large");chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
 if(size<12)throw Error("Empty video");
 const bytes=Buffer.concat(chunks,size);
 if(bytes.toString("ascii",4,8)!=="ftyp")throw Error("Not an MP4 file");
 const filename="creatorvex-"+id+".mp4";
 const data=await admin("mutation($input:[StagedUploadInput!]!){stagedUploadsCreate(input:$input){stagedTargets{url resourceUrl parameters{name value}} userErrors{message}}}",{input:[{filename,mimeType:"video/mp4",resource:"VIDEO",httpMethod:"POST",fileSize:String(size)}]});
 const result=data.stagedUploadsCreate,target=result.stagedTargets?.[0];
 if(result.userErrors?.length||!target?.url||!target.resourceUrl)throw Error("Staging rejected");
 const upload=new URL(target.url);if(upload.protocol!=="https:")throw Error("Invalid staging URL");
 const form=new FormData();for(const p of target.parameters)form.append(p.name,p.value);
 form.append("file",new Blob([bytes],{type:"video/mp4"}),filename);
 const uploaded=await fetch(upload,{method:"POST",body:form,redirect:"error",signal:AbortSignal.timeout(45000)});
 if(!uploaded.ok)throw Error("Staged upload failed");
 return target.resourceUrl;
}

export async function stageImage(bytes,id,admin){
 if(!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>5*1024*1024||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error("Invalid JPEG image");
 const filename="creatorvex-preview-"+id+".jpg";
 const data=await admin("mutation($input:[StagedUploadInput!]!){stagedUploadsCreate(input:$input){stagedTargets{url resourceUrl parameters{name value}} userErrors{message}}}",{input:[{filename,mimeType:"image/jpeg",resource:"IMAGE",httpMethod:"POST",fileSize:String(bytes.length)}]});
 const result=data.stagedUploadsCreate,target=result?.stagedTargets?.[0];
 if(result?.userErrors?.length||!target?.url||!target.resourceUrl)throw Error("Image staging rejected");
 const upload=new URL(target.url);if(upload.protocol!=="https:"||upload.username||upload.password||upload.port)throw Error("Invalid staging URL");
 const form=new FormData();for(const p of target.parameters)form.append(p.name,p.value);
 form.append("file",new Blob([bytes],{type:"image/jpeg"}),filename);
 const uploaded=await fetch(upload,{method:"POST",body:form,redirect:"error",signal:AbortSignal.timeout(45000)});
 if(!uploaded.ok)throw Error("Staged image upload failed");
 return target.resourceUrl;
}

 // Unlink only the selected product reference. Preserve Shopify Files and independent showcase entries.
export async function removeGalleryReference(admin,productId,fileId){
 const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
 if(!/^gid:\/\/shopify\/Product\/\d+$/.test(productId||"")||!/^gid:\/\/shopify\/(Video|MediaImage)\/\d+$/.test(fileId||""))throw fail(400,"Invalid gallery media reference.");
 const result=(await admin("mutation($files:[FileUpdateInput!]!){fileUpdate(files:$files){files{id} userErrors{message}}}",{files:[{id:fileId,referencesToRemove:[productId]}]})).fileUpdate;
 if(result?.userErrors?.length)throw fail(422,"Shopify: "+result.userErrors[0].message);
 if(!result?.files?.some(f=>f.id===fileId))throw fail(502,"Shopify could not confirm gallery removal. Retry or check the product gallery.");
 return true;
}

 // Never convert a failed staff permission check into an offline write.
 // A 400/401 at the token exchange is safe to replay because no media mutation has begun.
export async function createPublishingAdmin({exchange,graphql,log=()=>{}}){
 let token;
 try{token=await exchange()}
 catch(e){
  const code=e?.httpStatus||e?.statusCode||"unknown";
  log("token_exchange",code);
  if(code===400||code===401)throw Object.assign(Error("Shopify session expired. Refreshing authorization."),{statusCode:401,retryShopifySession:true});
  throw e;
 }
 return async(query,variables)=>{
  const stage=query.includes("stagedUploadsCreate")?"staged_upload":query.includes("fileCreate(")?"file_create":query.includes("fileUpdate(")?"file_update":query.includes("metafieldsSet(")?"showcase_write":query.includes("accessScopes")?"scope_check":query.includes("node(")?"file_status":"product_read";
  try{return await graphql(token,query,variables)}
  catch(e){log(stage,e?.httpStatus||e?.statusCode||"unknown");throw e}
 };
}
// Only retry explicitly rejected transient file updates, never ambiguous transport failures.
export function isRetryableFileState(result){
 const errors=result?.userErrors;
 return Array.isArray(errors)&&errors.length>0&&errors.every(e=>["FILE_LOCKED","NON_READY_STATE"].includes(e.code))&&!result?.files?.length;
}
