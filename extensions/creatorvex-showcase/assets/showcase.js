(()=>{
 if(window.__creatorvexShowcaseBooted)return;window.__creatorvexShowcaseBooted=true;
 // Only explicit dialog plays, with Shopify analytics consent; no cookie or persistent visitor ID.
 function tracker(root,video,items){
  let play=null,queue=Promise.resolve(),timer=null;
  const productId=root.dataset.productId;
  const consent=()=>root.dataset.cvxDesign!=="true"&&window.Shopify?.customerPrivacy?.analyticsProcessingAllowed?.()===true;
  function send(p,event){
   if(!p||!consent())return;
   const body={playId:p.id,event,productId:"gid://shopify/Product/"+productId,fileId:p.fileId};
   queue=queue.catch(()=>{}).then(()=>consent()?fetch("/apps/creatorvex/showcase-event",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),keepalive:true,signal:AbortSignal.timeout(8000)}).catch(()=>{}):null);
  }
  async function quantity(){
   if(!consent())return null;
   try{const base=window.Shopify?.routes?.root||"/";const r=await fetch(base+"cart.js",{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(5000)});if(!r.ok)return null;const c=await r.json();return c.items.filter(x=>String(x.product_id)===String(productId)).reduce((n,x)=>n+Number(x.quantity||0),0)}catch{return null}
  }
  function stop(){clearInterval(timer);timer=null}
  function select(index){
   stop();play=null;
   const fileId=items[index]?.dataset.fileId;
   if(!consent()||!productId||!/^gid:\/\/shopify\/Video\/\d+$/.test(fileId||"")||!crypto.randomUUID)return;
   const p={id:crypto.randomUUID(),fileId,started:false,complete:false,cart:false,baseline:null,created:Date.now()};
   play=p;quantity().then(n=>{if(play===p)p.baseline=n});
  }
  video.addEventListener("playing",()=>{
   const p=play;if(!p||p.started||!consent())return;
   p.started=true;send(p,"play");
   try{Promise.resolve(window.Shopify?.analytics?.publish?.("creatorvex:video_play",{playId:p.id,productId:"gid://shopify/Product/"+productId,fileId:p.fileId})).catch(()=>{})}catch{}
   timer=setInterval(async()=>{
    if(play!==p||!root.isConnected||!consent()||p.cart||Date.now()-p.created>300000){stop();return}
    const n=await quantity();if(play!==p||!consent()||n===null||p.cart)return;
    if(p.baseline===null){p.baseline=n;return}
    if(n>p.baseline){p.cart=true;send(p,"cart");stop()}else p.baseline=n;
   },5000);
  });
  video.addEventListener("ended",()=>{const p=play;if(p?.started&&!p.complete){p.complete=true;send(p,"complete")}});
  document.addEventListener("visitorConsentCollected",()=>{if(!consent()){stop();play=null}});
  if(!window.Shopify?.customerPrivacy&&window.Shopify?.loadFeatures)window.Shopify.loadFeatures([{name:"consent-tracking-api",version:"0.1"}],()=>{});
  return {select};
 }
 function init(root){
  if(root.dataset.cvxReady)return;
  const track=root.querySelector(".cvx-track"),dialog=root.querySelector("dialog"),video=dialog?.querySelector("video"),items=[...root.querySelectorAll("[data-cvx-open]")];
  if(!track||!video||!items.length||typeof dialog?.showModal!=="function")return;
  root.dataset.cvxReady="1";
  let current=0,opener=null;const still=dialog.querySelector("[data-cvx-image]"),analytics=tracker(root,video,items);
  const previous=dialog.querySelector("[data-cvx-dialog-prev]"),next=dialog.querySelector("[data-cvx-dialog-next]");
  function play(i){
   if(i<0||i>=items.length)return;
   current=i;video.pause();video.removeAttribute("src");video.load();analytics.select(i);const item=items[i],image=Boolean(item.dataset.image);video.hidden=image;
   if(still){still.hidden=!image;still.alt=item.dataset.title||"Product image";if(image)still.src=item.dataset.image;else still.removeAttribute("src")}
   if(!image){video.src=item.dataset.video;video.setAttribute("aria-label",item.dataset.title||"Product video")}
   previous.disabled=i===0;next.disabled=i===items.length-1;if(!dialog.open)dialog.showModal();
   if(!image)video.play().catch(()=>{});
  }
  items.forEach((b,i)=>b.addEventListener("click",()=>{opener=b;play(i)}));
  previous.addEventListener("click",()=>play(current-1));next.addEventListener("click",()=>play(current+1));
  dialog.querySelector("[data-cvx-close]").addEventListener("click",()=>dialog.close());
  dialog.addEventListener("close",()=>{video.pause();video.removeAttribute("src");video.load();still?.removeAttribute("src");if(opener?.isConnected)opener.focus()});
  dialog.addEventListener("keydown",e=>{if(e.target===video)return;if(e.key==="ArrowRight"){e.preventDefault();play(current+1)}if(e.key==="ArrowLeft"){e.preventDefault();play(current-1)}});
  dialog.querySelector("[data-cvx-shop]")?.addEventListener("click",()=>{dialog.close();const form=document.querySelector('form[action*="/cart/add"]');const target=form?.querySelector('button[type="submit"]');if(target){target.scrollIntoView({block:"center"});target.focus()}else root.scrollIntoView({block:"start"})});
  const nav=root.querySelector(".cvx-nav");
  const carousel=["carousel","stories"].includes(root.dataset.layout);
  function sync(){nav.hidden=!carousel||track.scrollWidth<=track.clientWidth+2}
  const step=()=>Math.max(track.clientWidth*.8,100);
  root.querySelector("[data-cvx-prev]").addEventListener("click",()=>track.scrollBy({left:-step(),behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"}));
  root.querySelector("[data-cvx-next]").addEventListener("click",()=>track.scrollBy({left:step(),behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"}));
  if(typeof ResizeObserver!=="undefined"){const observer=new ResizeObserver(()=>{if(!root.isConnected){observer.disconnect();return}sync()});observer.observe(track)}
  sync();
  if(root.dataset.autoplay==="true"&&!matchMedia("(prefers-reduced-motion: reduce)").matches&&typeof IntersectionObserver!=="undefined"){
   const previews=new Map(),visible=new Set();
   function syncPlayback(){
    for(const [item,preview] of previews){
     if(root.isConnected&&visible.has(item)&&!dialog.open&&!document.hidden){
      if(!preview.getAttribute("src"))preview.src=item.dataset.video;
      if(preview.paused&&(!preview.ended||preview.loop))preview.play().catch(()=>{});
     }else preview.pause();
    }
   }
   const observer=new IntersectionObserver(entries=>{
    if(!root.isConnected){observer.disconnect();for(const p of previews.values())p.pause();document.removeEventListener("visibilitychange",syncPlayback);return}
    for(const entry of entries){if(entry.isIntersecting&&entry.intersectionRatio>=.6)visible.add(entry.target);else visible.delete(entry.target)}
    syncPlayback();
   },{threshold:[0,.6]});
   items.filter(item=>item.dataset.video).forEach(item=>{
    const preview=document.createElement("video");preview.muted=true;preview.defaultMuted=true;preview.playsInline=true;preview.loop=root.dataset.loop==="true";preview.preload="none";preview.setAttribute("aria-hidden","true");preview.className="cvx-inline-preview";item.prepend(preview);
    preview.style.visibility="hidden";preview.addEventListener("loadeddata",()=>{preview.style.visibility="visible"});preview.addEventListener("error",()=>{preview.style.visibility="hidden"});
    previews.set(item,preview);observer.observe(item);
   });
   items.forEach(item=>item.addEventListener("click",syncPlayback));previous.addEventListener("click",syncPlayback);next.addEventListener("click",syncPlayback);dialog.addEventListener("close",syncPlayback);document.addEventListener("visibilitychange",syncPlayback);
   document.addEventListener("shopify:section:unload",e=>{if(e.target.contains(root)){observer.disconnect();for(const p of previews.values())p.pause();document.removeEventListener("visibilitychange",syncPlayback)}});
  }
 }
 const entitlement=new Map();
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 function checkAccess(productId=""){
  const key=String(productId),cached=entitlement.get(key);
  if(cached&&cached.until>Date.now())return cached.promise;
  const entry={until:Date.now()+60000,promise:null};
  entry.promise=(async()=>{
   const url="/apps/creatorvex/showcase-access"+(key?"?productId="+encodeURIComponent(key):"");
   for(let attempt=0;attempt<3;attempt++){
    try{
     const r=await fetch(url,{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(15000)});
     if(r.ok){const data=await r.json();if(typeof data?.pro==="boolean"){entry.until=Date.now()+20000;return data}}
     if(r.status===401||r.status===403||r.status===404)break;
    }catch{}
    if(attempt<2)await sleep(2000*(attempt+1));
   }
   if(entitlement.get(key)===entry)entitlement.delete(key);
   return null;
  })();
  entitlement.set(key,entry);return entry.promise;
 }
 function cdnUrl(value){try{const u=new URL(value);return u.protocol==="https:"&&u.hostname==="cdn.shopify.com"&&!u.username&&!u.password&&!u.port?u.href:null}catch{return null}}
 function renderFallback(root,config){
  const track=root.querySelector(".cvx-track");if(!track||!config)return;
  if(!root.dataset.cvxLayoutOverride&&["carousel","grid","featured","stories"].includes(config.layout))root.dataset.layout=config.layout;
  const media=[...(Array.isArray(config.videos)?config.videos:[]).map(v=>({v,kind:"video"})),...(Array.isArray(config.images)?config.images:[]).map(v=>({v,kind:"image"}))].slice(0,12);
  for(const {v,kind} of media){
   const url=cdnUrl(v?.url);
   if(!url||!(kind==="video"?/^gid:\/\/shopify\/Video\/\d+$/:/^gid:\/\/shopify\/MediaImage\/\d+$/).test(v?.id||""))continue;
   const wrap=document.createElement("div");wrap.className="cvx-item";wrap.setAttribute("role","listitem");
   const button=document.createElement("button");button.type="button";button.className="cvx-preview";button.dataset.cvxOpen="";button.dataset.fileId=v.id;button.dataset[kind]=url;button.dataset.title=String(v.title||"Product media");button.setAttribute("aria-label",(kind==="video"?"Play video: ":"View image: ")+button.dataset.title);
   const poster=kind==="image"?url:cdnUrl(v.poster);
   if(poster){const img=document.createElement("img");img.src=poster;img.loading="lazy";img.width=240;img.height=320;img.alt=kind==="image"?button.dataset.title:"";button.append(img)}
   else{const label=document.createElement("span");label.className="cvx-disclosure";label.textContent="Play video";button.append(label)}
   wrap.append(button);track.append(wrap);
  }
 }
 async function scan(){
  const roots=[...document.querySelectorAll("[data-cvx-showcase]")];if(!roots.length)return;
  await Promise.all(roots.map(async root=>{
   const hadMedia=Boolean(root.querySelector("[data-cvx-open]"));
   const result=await checkAccess(hadMedia?"":root.dataset.productId||"");
   if(!root.isConnected)return;
   const related=selector=>[...document.querySelectorAll(selector)].find(el=>el.dataset.cvxBlock===root.dataset.cvxBlock);
   const note=related("[data-cvx-plan-note]"),demo=related("[data-cvx-demo]");
   if(result?.pro!==true){root.hidden=true;if(note){note.hidden=false;note.textContent=result===null?"CreatorVex access could not be verified. Reload the preview or reopen the app.":"CreatorVex Pro is required to show published media."}return}
   if(!hadMedia&&!root.querySelector("[data-cvx-open]"))renderFallback(root,result.showcase);
   const hasMedia=Boolean(root.querySelector("[data-cvx-open]"));if(note)note.hidden=true;
   if(!hasMedia){root.hidden=true;return}
   root.querySelectorAll("[data-cvx-src]").forEach(img=>{if(!img.getAttribute("src"))img.src=img.dataset.cvxSrc});
   if(demo)demo.hidden=true;root.hidden=false;init(root);
  }));
 }
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",scan,{once:true});else scan();
 document.addEventListener("shopify:section:load",scan);
})();