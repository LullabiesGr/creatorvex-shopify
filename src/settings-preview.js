import {shopifyMediaUrl} from "./showcase.js";
export function httpsVideo(value){try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port?u.href:null}catch{return null}}
export function previewClips(videos){
 return (Array.isArray(videos)?videos:[]).filter(v=>v&&shopifyMediaUrl(v.url)).slice(0,12).map(v=>({url:shopifyMediaUrl(v.url),poster:shopifyMediaUrl(v.poster),title:String(v.title||"Product video").slice(0,160)}));
}
export function creationClips(rows){
 return rows.filter(r=>httpsVideo(r.video_url)).slice(0,3).map(r=>({url:httpsVideo(r.video_url),poster:shopifyMediaUrl(r.poster),title:String(r.product_title||"Product video").slice(0,160)}));
}
