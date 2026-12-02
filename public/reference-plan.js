// Shared by the browser and server; URLs must come from server-owned sources.
export function referenceCapacity(model){return model.mode==="first_frame"?1:["wan-prime","seedance25"].includes(model.id)?4:3}
export function originalReferences(product,model,purpose,removed=[]){
 if(!Array.isArray(product.images)||!product.images.length)throw Error("Missing product reference.");
 const max=model.mode==="first_frame"?1:3;
 if(!Array.isArray(removed)||new Set(removed).size!==removed.length||removed.some(i=>!Number.isInteger(i)||i<0||i>=Math.min(product.images.length,3)))throw Error("Invalid removed product images.");
 const entries=product.images.slice(0,max).map((url,index)=>({url,role:"product",index})).filter(e=>!removed.includes(e.index));
 if(purpose==="ugc"){
  if(model.mode!=="reference"||!model.audio||!product.creator?.image_url||!["wan-prime","seedance25"].includes(model.id))throw Error("Incompatible UGC model.");
  entries.push({url:product.creator.image_url,role:"creator"});
 }
 return entries;
}
export function referencePlan(product,model,purpose,usage="none",target=null,previewUrl=null,removed=[]){
 if(!["none","prompt_only","add_preview","replace_creator","replace_product"].includes(usage))throw Error("Invalid preview usage.");
 const entries=originalReferences(product,model,purpose,removed),capacity=referenceCapacity(model);
 if(usage==="add_preview"||usage.startsWith("replace_")){
  if(typeof previewUrl!=="string"||!previewUrl.startsWith("https://"))throw Error("Preview reference is unavailable.");
  if(usage==="add_preview"){
   if(entries.length>=capacity)throw Error("No free reference slot. Remove a product image or choose a replacement.");
   entries.push({url:previewUrl,role:"preview"});
  }else{
   if(entries.length<capacity)throw Error("A reference slot is available. Add the preview without replacing an image.");
   const i=usage==="replace_creator"?entries.findIndex(e=>e.role==="creator"):Number.isInteger(target)?entries.findIndex(e=>e.role==="product"&&e.index===target):-1;
   if(i<0)throw Error("Choose an available reference to replace.");
   entries[i]={...entries[i],url:previewUrl,replacedRole:entries[i].role,role:"preview"};
  }
 }
 if(!entries.length||!entries.some(e=>e.role==="product"||e.role==="preview"))throw Error("Keep at least one product image or use a preview showing the product.");
 if(entries.length>capacity)throw Error("Too many references for the selected model.");
 return entries;
}
export function previewSelection(product,model,purpose,removed,preview){
 if(!preview)return {usage:"none",index:null};
 if(preview.usage==="prompt_only")return {usage:"prompt_only",index:null};
 const entries=originalReferences(product,model,purpose,removed);
 if(entries.length<referenceCapacity(model))return {usage:"add_preview",index:null};
 if(preview.target==="creator"&&entries.some(e=>e.role==="creator"))return {usage:"replace_creator",index:null};
 if(typeof preview.target==="string"&&/^[0-2]$/.test(preview.target)&&entries.some(e=>e.role==="product"&&e.index===Number(preview.target)))return {usage:"replace_product",index:Number(preview.target)};
 throw Error("All reference slots are full. Choose which image to replace, or remove a product image.");
}
export function referenceLabel(e){
 if(e.role==="preview"&&!e.replacedRole)return "Preview image (extra reference)";
 if(e.role==="preview")return "Preview image (replaces "+(e.replacedRole==="creator"?"creator":"product image "+(e.index+1))+")";
 return e.role==="creator"?"AI creator reference":"Product image "+(e.index+1);
}
export function referenceInstructions(entries,purpose,product,firstFrame=false){
 const mapping=entries.map((e,i)=>"Image "+(i+1)+": "+(e.role==="product"?"original product reference; preserve exact packaging, shape, colors and label":e.role==="creator"?"original fictional adult creator identity; preserve face and hair":e.replacedRole==="creator"?"approved scene preview replacing creator reference; use its presenter identity, pose, composition and styling":e.replacedRole==="product"?"approved scene preview replacing product reference; use scene composition, pose and atmosphere, preserve product details from remaining original images or the preview if it is the only product visual":"approved additional scene preview; use its composition, pose and atmosphere; preserve the product and presenter from original references when present")).join("; ");
 return "Reference mapping: "+mapping+". "+(firstFrame?"The supplied image is the opening frame. ":"")+(purpose==="ugc"?"Preserve recognizable presenter identity and exact product appearance. Spoken language: "+product.creator.language+". Environment: "+product.creator.environment+". Presentation style: "+product.creator.style+". Do not claim real customer experience. ":"Preserve product accuracy. ");
}
export function confirmPlan(entries,b){if(b.referencesConfirmed!==true||JSON.stringify(b.confirmedFinalReferences)!==JSON.stringify(entries.map(e=>e.url)))throw Error("Confirm the exact final reference images before generating.");}
