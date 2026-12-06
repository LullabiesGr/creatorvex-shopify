export function isPublishingPath(path){return /^(jobs|previews)\/[^/]+\/(publish|gallery\/remove)$/.test(path)}
export async function retryPublishingSession(send,wait=ms=>new Promise(r=>setTimeout(r,ms))){
 let response=await send();
 if(response.status===401&&response.headers.get("X-Shopify-Retry-Invalid-Session-Request")==="1"){
  // A retry is permitted only for an explicitly rejected session, never a
  // failed file mutation, HTTP 400 from GraphQL, timeout or unknown response.
  await wait(300);
  response=await send();
 }
 return response;
}
