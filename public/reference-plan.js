// Shared by the browser and server; the server supplies its own trusted source URLs.
export function referencePlan(product,model,purpose,usage="none",target=null,previewUrl=null){
 if(!["none","prompt_only","replace_creator","replace_product"].includes(usage))throw Error("Invalid preview usage.");
 if(!Array.isArray(product.images)||!product.images.length)throw Error("Missing product reference.");
 const entries=product.images.slice(0,model.mode==="first_frame"?1:3).map((url,index)=>({url,role:"product",index}));
 if(purpose==="ugc"){
  if(model.mode!=="reference"||!model.audio||!product.creator?.image_url||!["wan-prime","seedance25"].includes(model.id)||entries.length+1>4)throw Error("Incompatible UGC model.");
  entries.push({url:product.creator.image_url,role:"creator"});
 }
 if(usage.startsWith("replace_")){
  if(typeof previewUrl!=="string"||!previewUrl.startsWith("https://"))throw Error("Preview reference is unavailable.");
  const i=usage==="replace_creator"?entries.findIndex(e=>e.role==="creator"):Number.isInteger(target)?entries.findIndex(e=>e.role==="product"&&e.index===target):-1;
  if(i<0)throw Error("Choose an available reference to replace.");
  entries[i]={...entries[i],url:previewUrl,replacedRole:entries[i].role,role:"preview"};
 }
 return entries;
}
export function referenceLabel(e){
 if(e.role==="preview")return "Preview image (replaces "+(e.replacedRole==="creator"?"creator":"product image "+(e.index+1))+")";
 return e.role==="creator"?"AI creator reference":"Product image "+(e.index+1);
}
export function referenceInstructions(entries,purpose,product,firstFrame=false){
 const mapping=entries.map((e,i)=>"Image "+(i+1)+": "+(e.role==="product"?"original product reference; preserve exact packaging, shape, colors and label":e.role==="creator"?"original fictional adult creator identity; preserve face and hair":e.replacedRole==="creator"?"approved scene preview replacing creator reference; use its presenter identity, pose, composition and styling":"approved scene preview replacing product reference; use scene composition, pose and atmosphere, preserve product details from remaining original images or the preview if it is the only product visual")).join("; ");
 return "Reference mapping: "+mapping+". "+(firstFrame?"The supplied image is the opening frame. ":"")+(purpose==="ugc"?"Preserve recognizable presenter identity and exact product appearance. Spoken language: "+product.creator.language+". Environment: "+product.creator.environment+". Presentation style: "+product.creator.style+". Do not claim real customer experience. ":"Preserve product accuracy. ");
}
export function confirmPlan(entries,b){if(b.referencesConfirmed!==true||JSON.stringify(b.confirmedFinalReferences)!==JSON.stringify(entries.map(e=>e.url)))throw Error("Confirm the exact final reference images before generating.");}
