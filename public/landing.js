(()=>{
 const form=document.getElementById("connect"),error=document.getElementById("install-error"),button=form?.querySelector("button[type=submit]");
 const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 if(new URLSearchParams(location.search).get("error")==="invalid-shop"){
  error.hidden=false;
  document.getElementById("shop")?.setAttribute("aria-invalid","true");
 }
 form?.addEventListener("submit",()=>{
  button.disabled=true;
  button.querySelector("span").textContent="Opening Shopify…";
 });
 window.addEventListener("pageshow",()=>{
  button.disabled=false;
  button.querySelector("span").textContent="Continue with Shopify";
 });

 const mediaSlots=[...document.querySelectorAll("[data-video-slot]")];
 const categoryLabel=value=>({ugc:"UGC",advertising:"Cinematic ad",showcase:"Product showcase"}[value]||"CreatorVex video");
 function mount(slot,item,index){
  const video=document.createElement("video");
  video.src=item.url;
  video.muted=true;
  video.loop=true;
  video.playsInline=true;
  video.preload=index===0?"auto":"metadata";
  video.setAttribute("controlsList","nodownload noplaybackrate");
  video.setAttribute("disablePictureInPicture","");
  video.setAttribute("aria-label",item.title||categoryLabel(item.category));
  const copy=document.createElement("div");
  copy.className="media-copy";
  copy.innerHTML=`<span>${categoryLabel(item.category)}</span><strong>${escapeHtml(item.title||"Created with CreatorVex")}</strong>`;
  const toggle=document.createElement("button");
  toggle.type="button";
  toggle.className="media-toggle";
  toggle.setAttribute("aria-label","Pause video");
  toggle.innerHTML="<span aria-hidden=\"true\">Ⅱ</span>";
  toggle.addEventListener("click",()=>{
   if(video.paused){video.play().catch(()=>{});toggle.innerHTML="<span aria-hidden=\"true\">Ⅱ</span>";toggle.setAttribute("aria-label","Pause video")}
   else{video.pause();toggle.innerHTML="<span aria-hidden=\"true\">▶</span>";toggle.setAttribute("aria-label","Play video")}
  });
  slot.replaceChildren(video,copy,toggle);
  slot.classList.add("is-ready");
  const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{
   if(entry.isIntersecting&&!reduced)video.play().catch(()=>{});else video.pause();
  }),{threshold:.35});
  observer.observe(slot);
 }
 function escapeHtml(value){
  return String(value).replace(/[&<>\"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'\"':"&quot;","'":"&#39;"}[char]));
 }
 fetch("/api/inspiration",{headers:{Accept:"application/json"}})
  .then(response=>response.ok?response.json():Promise.reject(Error("media unavailable")))
  .then(data=>{
   const videos=Array.isArray(data.videos)?data.videos.filter(item=>item&&typeof item.url==="string").slice(0,8):[];
   if(!videos.length)throw Error("no public examples");
   mediaSlots.forEach((slot,index)=>mount(slot,videos[index%videos.length],index));
   document.querySelectorAll("[data-example-count]").forEach(node=>node.textContent=String(videos.length));
  })
  .catch(()=>mediaSlots.forEach(slot=>{
   slot.classList.add("media-unavailable");
   slot.innerHTML='<div class="media-fallback"><img src="/static/cvx-mark.svg" alt=""><span>CreatorVex example</span><small>Open the app to view current creations</small></div>';
  }));
})();
