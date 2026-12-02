import {referenceCapacity} from "../public/reference-plan.js";
// API capability and conservative USD rate estimates, not account-specific invoices.
// Sources: Higgsfield API references and playgrounds, December 1, 2026.
// Integer mills of a dollar per output second, rounded up where needed.
// Seedance no-video-input 16:9 list estimates; use the same conservative
// resolution-tier estimate for other ratios until exact dimensions are verified.
const range=(min,max)=>Array.from({length:max-min+1},(_,i)=>min+i);
const rateMills={
 "wan-prime":{"480p":68,"720p":140,"1080p":280},
 "kling-turbo":{"720p":112,"1080p":140},
 "kling4":{"720p":157,"1080p":235},
 "seedance25":{"480p":206,"720p":463,"1080p":1138}
};
export const MODELS=[
 {id:"wan-prime",name:"Wan 3.0 Prime",tier:"Economy",description:"Affordable reference-guided product motion",path:"alibaba/wan-3.0-prime/reference-to-video",durations:range(2,30),ratios:["9:16","1:1","16:9","4:3","3:4","adaptive"],resolutions:["480p","720p","1080p"],resolution:"480p",audio:true,weight:1,mode:"reference"},
 {id:"kling-turbo",name:"Kling 3.0 Turbo",tier:"Standard",description:"Animate the original product photo; inherits source framing",path:"kling-video/v3.0-turbo/image-to-video",durations:range(3,15),ratios:["source"],resolutions:["720p","1080p"],resolution:"720p",audio:false,weight:2,mode:"first_frame"},
 {id:"kling4",name:"Kling 4.0",tier:"Advanced",description:"Complex multi-reference creative scenes",path:"kling-video/v4.0/reference-to-video",durations:range(3,30),ratios:["9:16","16:9","1:1","21:9","adaptive"],resolutions:["720p","1080p"],resolution:"720p",audio:false,weight:3,mode:"reference"},
 {id:"seedance25",name:"Seedance 2.5",recommended:true,tier:"Premium",description:"Cinematic reference-guided video with sound",path:"bytedance/seedance-2.5/reference-to-video",durations:range(4,30),ratios:["9:16","1:1","16:9","4:3","3:4","21:9"],resolutions:["480p","720p","1080p"],resolution:"720p",audio:true,weight:4,mode:"reference"}
];
export const PURPOSES=["advertising","showcase","ugc"];
export function creditsPerSecond(modelId,resolution){
 const mills=rateMills[modelId]?.[resolution];
 if(!Number.isInteger(mills)||mills<=0)throw Error("No verified pricing tier.");
 // 100% markup, 200 mills per credit; round EACH second up.
 return Math.ceil(mills/100);
}
export function publicModels(){
 return MODELS.map(({path,...m})=>({...m,referenceLimit:referenceCapacity(m),ugcReferenceLimit:["wan-prime","seedance25"].includes(m.id)?4:0,creditRates:Object.fromEntries(m.resolutions.map(r=>[r,creditsPerSecond(m.id,r)]))}));
}
export function settings(input={}){
 const m=MODELS.find(x=>x.id===(input.modelId??"seedance25"));
 if(!m)throw Error("Unsupported video model.");
 const duration=input.duration??5,ratio=input.aspectRatio??m.ratios[0],resolution=input.resolution??m.resolution;
 if(!m.durations.includes(duration)||!m.ratios.includes(ratio)||!m.resolutions.includes(resolution))throw Error("Unsupported duration, resolution or aspect ratio for this model.");
 if(input.generateAudio!==undefined&&(!m.audio||typeof input.generateAudio!=="boolean"))throw Error("Unsupported audio setting.");
 const audio=m.audio?(input.generateAudio??null):null;
 const rate=creditsPerSecond(m.id,resolution);
 return {model:m,duration,ratio,resolution,audio,creditsPerSecond:rate,credits:rate*duration,units:m.weight*duration/5};
}
export function videoInput(product,prompt,s,purpose,finalReferences){
 const base={prompt,duration:s.duration,resolution:s.resolution};
 if(finalReferences!==undefined&&(!Array.isArray(finalReferences)||!finalReferences.length||finalReferences.length>referenceCapacity(s.model)||finalReferences.some(u=>typeof u!=="string"||!u.startsWith("https://"))))throw Error("Invalid final references.");
 if(s.model.mode==="first_frame")return {...base,image_url:finalReferences?finalReferences[0]:product.images[0]};
 const refs=product.images.slice(0,3);if(purpose==="ugc"){if(!product.creator?.image_url||!["wan-prime","seedance25"].includes(s.model.id)||s.audio!==true||!refs.length)throw Error("UGC requires confirmed creator and product references.");refs.push(product.creator.image_url)}
 const body={...base,image_urls:finalReferences||refs,aspect_ratio:s.ratio};
 if(s.model.audio)body.generate_audio=s.audio??(purpose!=="showcase");
 if(s.model.id==="seedance25")body.output_format="mp4";
 if(s.model.id==="wan-prime")body.enable_thinking=false;
 return body;
}
