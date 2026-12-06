// Keep an explicitly requested publish running independently of the visible panel.
// A reopened panel subscribes to the same task and cannot submit a second upload.
export function createShowcasePublisher({request,wait=ms=>new Promise(r=>setTimeout(r,ms)),attempts=45}){
 const tasks=new Map(),listeners=new Map();
 const notify=id=>{for(const fn of listeners.get(id)||[]){try{fn(tasks.get(id))}catch{}}};
 function start(id,layout){
  if(tasks.get(id)?.running)return tasks.get(id);
  const task={running:true,message:"Preparing Shopify-hosted video…",result:null,error:null};
  tasks.set(id,task);notify(id);
  task.promise=(async()=>{
   try{
    for(let i=0;i<attempts;i++){
     const result=await request(id,layout);
     if(result.status==="showcase_published"){
      if(result.added!==true||!Number.isInteger(result.count)||result.count<1)throw Error("Shopify did not confirm that the video was added. Retry or reopen the showcase.");
      task.result=result;return;
     }
     if(result.status!=="processing")throw Error(result.error||"Showcase could not be completed: "+result.status);
     task.message="Shopify is processing your video. You can close this panel; publishing will continue while this page remains open.";notify(id);
     if(i+1<attempts)await wait(4000);
    }
    throw Error("Shopify is still processing the video. Reopen or resume adding it; the existing file will be reused.");
   }catch(e){task.error=e?.message||"Unable to publish video. Try again."}
   finally{task.running=false;notify(id)}
  })();
  return task;
 }
 return {start,get:id=>tasks.get(id),clear:id=>{if(!tasks.get(id)?.running)tasks.delete(id)},watch(id,fn){if(!listeners.has(id))listeners.set(id,new Set());listeners.get(id).add(fn);return ()=>{const set=listeners.get(id);set?.delete(fn);if(!set?.size)listeners.delete(id)}}};
}
