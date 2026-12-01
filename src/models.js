// Public UI catalog. Limits deliberately conservative for initial rollout.
export const MODELS=[
 {id:"wan-prime",name:"Wan 3.0 Prime",tier:"Economy",description:"Affordable reference-guided product motion",path:"alibaba/wan-3.0-prime/reference-to-video",durations:[5,10,15],ratios:["9:16","1:1","16:9"],resolution:"720p",startRate:0.051,weight:1,mode:"reference"},
 {id:"kling-turbo",name:"Kling 3.0 Turbo",tier:"Standard",description:"Animate the original product photo; inherits source framing",path:"kling-video/v3.0-turbo/image-to-video",durations:[5,10,15],ratios:["source"],resolution:"720p",startRate:0.105,weight:2,mode:"first_frame"},
 {id:"kling4",name:"Kling 4.0",tier:"Advanced",description:"Complex multi-reference creative scenes",path:"kling-video/v4.0/reference-to-video",durations:[5,10,15],ratios:["9:16","16:9"],resolution:"1080p",startRate:null,weight:3,mode:"reference"},
 {id:"seedance25",name:"Seedance 2.5",tier:"Premium",description:"Cinematic reference-guided video with sound",path:"bytedance/seedance-2.5/reference-to-video",durations:[5,10,15],ratios:["9:16","1:1","16:9"],resolution:"720p",startRate:null,weight:4,mode:"reference"}
];
export const PURPOSES=["advertising","showcase"];
export function settings(input={}){
 const m=MODELS.find(x=>x.id===(input.modelId??"seedance25"));
 if(!m)throw Error("Unsupported video model.");
 const duration=input.duration??5,ratio=input.aspectRatio??m.ratios[0];
 if(!m.durations.includes(duration)||!m.ratios.includes(ratio))throw Error("Unsupported duration or aspect ratio for this model.");
 return {model:m,duration,ratio,resolution:m.resolution,units:m.weight*duration/5};
}
export function videoInput(product,prompt,s,purpose){
 const base={prompt,duration:s.duration,resolution:s.resolution};
 if(s.model.mode==="first_frame")return {...base,image_url:product.images[0]};
 const body={...base,image_urls:product.images.slice(0,3),aspect_ratio:s.ratio};
 if(s.model.id==="wan-prime"||s.model.id==="seedance25")body.generate_audio=purpose!=="showcase";
 if(s.model.id==="seedance25")body.output_format="mp4";
 return body;
}
