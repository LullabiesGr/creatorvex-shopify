const $=id=>document.getElementById(id);
let cursor=null,search="",chosen=null,selection=null,epoch=0,jobKey=null,historyTimer=null;
const active=new Set(["submitting","queued","in_progress"]);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
function notice(text="",error=false){$("notice").textContent=text;$("notice").className=error?"error":""}
async function api(path,body){
  for(let i=0;i<30&&!window.shopify?.idToken;i++)await new Promise(r=>setTimeout(r,200));
  if(!window.shopify?.idToken)throw Error("Shopify App Bridge could not initialize. Open the app from Shopify Admin.");
  const token=await window.shopify.idToken();
  const r=await fetch("/api/"+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await r.json();if(!r.ok)throw Error(data.error||"Request failed");return data
}
function button(label,action,cls){const b=node("button",label,cls);b.type="button";b.addEventListener("click",action);return b}
function loading(text){const e=node("div",null,"progress");e.append(node("div",null,"loader"),node("p",text));return e}
async function products(append=false){
 const current=++epoch;
 if(!append){$("products").replaceChildren(loading("Loading your catalog…"));cursor=null}
 $("more").disabled=true;
 try{
  const q=new URLSearchParams();if(search)q.set("q",search);if(append&&cursor)q.set("after",cursor);
  const r=await api("products?"+q);if(current!==epoch)return;
  if(!append)$("products").replaceChildren();
  for(const p of r.products){
    const card=node("article",null,"tile");if(p.images[0]){const img=node("img");img.src=p.images[0];img.alt=p.title;img.loading="lazy";card.append(img)}
    card.append(node("h3",p.title),node("small",p.vendor||p.productType||"Product"));
    const b=button("Create ad",()=>concepts(p));b.disabled=!p.images.length;card.append(b);$("products").append(card)
  }
  if(!$("products").children.length)$("products").append(node("p","No products found."));
  cursor=r.pageInfo.endCursor;$("more").hidden=!r.pageInfo.hasNextPage
 }catch(e){if(current===epoch){notice(e.message,true);if(!append)$("products").replaceChildren(node("p","Unable to load catalog."))}}finally{$("more").disabled=false}
}
function show(section){for(const id of ["productsSection","conceptSection","videoSection"])$(id).hidden=id!==section}
async function concepts(p){
 const current=++epoch;chosen=p;selection=null;jobKey=null;notice();show("conceptSection");$("chosen").textContent=p.title;$("concepts").replaceChildren(loading("Your AI creative director is developing four concepts…"));
 try{
  const r=await api("concepts",{productId:p.id});if(current!==epoch)return;selection=r;$("concepts").replaceChildren();
  r.concepts.forEach((c,i)=>{
    const card=node("article",null,"tile");card.append(node("span",c.style,"pill"),node("h3",c.title),node("strong",c.hook),node("p",c.storyboard),node("small",c.visual_direction),node("p","CTA: "+c.cta),button("Generate 5s video",()=>generate(i)));$("concepts").append(card)
  })
 }catch(e){if(current===epoch){notice(e.message,true);$("concepts").replaceChildren(button("Try again",()=>concepts(p),"secondary"))}}
}
async function generate(i){
 if(!selection)return;
 if(!confirm("Generate one 5-second AI video? This uses a generation from your pilot allowance."))return;
 const current=++epoch;const id=selection.id;jobKey=crypto.randomUUID();show("videoSection");notice();
 $("videoResult").replaceChildren(loading("Preparing the production prompt and submitting your video…"));
 try{const job=await api("jobs",{conceptSetId:id,conceptIndex:i,idempotencyKey:jobKey});if(current===epoch)await poll(job.id,current)}
 catch(e){if(current===epoch){notice(e.message,true);$("videoResult").replaceChildren(node("p","Check My creations for the request before creating another video."))}}
}
function videoCard(job){
 const card=node("div",null,"tile");card.append(node("h3",job.concept_title||"Product video"),node("small",job.product_title||""),node("span",job.status.replaceAll("_"," "),"pill"));
 if(job.video_url){const v=node("video");v.src=job.video_url;v.controls=true;v.playsInline=true;v.preload="metadata";card.append(v);const a=node("a","Open / download video");a.href=job.video_url;a.target="_blank";a.rel="noopener noreferrer";card.append(a)}
 if(job.error)card.append(node("p",job.error));
 return card
}
async function poll(id,current){
 while(current===epoch){
  try{const job=await api("jobs/"+id);if(current!==epoch)return;
   if(active.has(job.status)){$("videoResult").replaceChildren(loading(job.status==="queued"?"Your video is queued…":"Your video is being generated…"))}
   else{$("videoResult").replaceChildren(videoCard(job));return}
  }catch(e){if(current!==epoch)return;notice("Connection interrupted. Retrying status…",true)}
  await new Promise(r=>setTimeout(r,5000));
 }
}
async function history(){
 const current=++epoch;clearTimeout(historyTimer);notice();$("studio").hidden=true;$("history").hidden=false;$("jobs").replaceChildren(loading("Loading creations…"));
 async function refresh(){
  try{const r=await api("jobs");if(current!==epoch)return;
   const pending=r.jobs.filter(j=>active.has(j.status));
   const updated=await Promise.allSettled(pending.slice(0,3).map(j=>api("jobs/"+j.id)));
   if(current!==epoch)return;
   const map=new Map(updated.filter(x=>x.status==="fulfilled").map(x=>[x.value.id,x.value]));
   $("jobs").replaceChildren(...r.jobs.map(j=>videoCard({...j,...map.get(j.id)})));
   if(!r.jobs.length)$("jobs").append(node("p","No creations yet."));
   if(pending.length)historyTimer=setTimeout(refresh,10000);
  }catch(e){if(current===epoch)notice(e.message,true)}
 }await refresh()
}
function studio(){++epoch;clearTimeout(historyTimer);$("history").hidden=true;$("studio").hidden=false;show("productsSection");notice();products()}
$("searchForm").addEventListener("submit",e=>{e.preventDefault();search=$("search").value.trim();products()});
$("more").onclick=()=>products(true);$("back").onclick=studio;$("newBtn").onclick=studio;$("historyBtn").onclick=history;$("studioBtn").onclick=studio;products();
