(()=>{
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
  const track=root.querySelector(".cvx-track"),dialog=root.querySelector("dialog"),video=dialog.querySelector("video"),items=[...root.querySelectorAll("[data-cvx-open]")];
  if(!items.length||typeof dialog.showModal!=="function")return;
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
 let entitlement=null;
 function checkAccess(){
  if(!entitlement)entitlement=fetch("/apps/creatorvex/showcase-access",{credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(8000)}).then(r=>r.ok?r.json():null).then(x=>x?.pro===true).catch(()=>false);
  return entitlement;
 }
 async function scan(){
  const roots=[...document.querySelectorAll("[data-cvx-showcase]")];if(!roots.length)return;
  const allowed=await checkAccess();
  for(const root of roots){
   if(!root.isConnected)continue;
   if(!allowed){root.hidden=true;continue}
   root.querySelectorAll("[data-cvx-src]").forEach(img=>{if(!img.src)img.src=img.dataset.cvxSrc});
   root.hidden=false;init(root);
  }
  document.querySelectorAll("[data-cvx-plan-note]").forEach(n=>{n.hidden=allowed});
 }
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",scan,{once:true});else scan();
 document.addEventListener("shopify:section:load",scan);
})();