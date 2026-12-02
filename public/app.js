const $=id=>document.getElementById(id);
let creditBalance=null;
let billingBusy=false;
async function openPlans(){
 $("plans").hidden=false;$("plans").scrollIntoView({block:"start"});$("planStatus").textContent="Checking your Shopify plan…";$("upgradePlan").disabled=true;$("buyCredits").disabled=true;$("cancelPlan").hidden=true;$("planUnavailable").hidden=true;
 try{const b=await api("billing");$("planStatus").textContent=(b.pro?"Current plan: CreatorVex Pro":"Current plan: Free")+(b.testMode?" · Billing test mode":"");$("upgradePlan").hidden=b.pro;$("upgradePlan").disabled=false;$("cancelPlan").hidden=!b.pro;$("buyCredits").disabled=false;if(b.storefrontUnavailable)$("billingNotice").textContent="Storefront access needs reauthorization. Reopen the app from Shopify Admin.";await refreshCredits()}catch(e){$("planUnavailable").hidden=false;$("planStatus").textContent=e.message}
}
async function startCheckout(kind){
 if(billingBusy)return;const quantity=Number($("buyQuantity").value);
 if(kind==="credits"&&(!Number.isSafeInteger(quantity)||quantity<10||quantity>1000)){notice("Choose 10 to 1,000 credits.",true);return}
 if(!confirm(kind==="pro"?"Continue to Shopify to approve CreatorVex Pro ($6.99/month after eligible 7-day trial)?":"Continue to Shopify to purchase "+quantity+" credits for $"+(quantity*.2).toFixed(2)+"?"))return;
 billingBusy=true;$("upgradePlan").disabled=true;$("buyCredits").disabled=true;$("billingNotice").textContent="Opening Shopify checkout…";
 try{const result=await api("billing/start",{kind,...(kind==="credits"?{quantity}:{})});if(result.confirmationUrl){window.open(result.confirmationUrl,"_top");return}await openPlans()}catch(e){$("billingNotice").textContent=e.message}finally{billingBusy=false;$("upgradePlan").disabled=false;$("buyCredits").disabled=false}
}
async function refreshCredits(){try{const a=await api("account");creditBalance=a.credits;$("creditBalance").textContent=a.credits+" credits";return a.credits}catch{creditBalance=null;$("creditBalance").textContent="Credits unavailable";return null}}
let cursor=null,search="",chosen=null,selection=null,epoch=0,jobKey=null,historyTimer=null,models=[],purpose="advertising";
const modelLabel=id=>models.find(m=>m.id===id)?.name||id||"Seedance 2.5";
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
function button(label,action,cls){const b=node("s-button",label,cls);b.setAttribute("variant",cls==="secondary"?"secondary":"primary");b.type="button";b.addEventListener("click",action);return b}
function loading(text){const e=node("div",null,"progress");e.append(node("s-spinner"),node("p",text));return e}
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
    const b=button("Create video",()=>choosePurpose(p));b.disabled=!p.images.length;card.append(b);$("products").append(card)
  }
  if(!$("products").children.length)$("products").append(node("p","No products found."));
  cursor=r.pageInfo.endCursor;$("more").hidden=!r.pageInfo.hasNextPage
 }catch(e){if(current===epoch){notice(e.message,true);if(!append)$("products").replaceChildren(node("p","Unable to load catalog."))}}finally{$("more").disabled=false}
}
function show(section){for(const id of ["productsSection","conceptSection","videoSection"])$(id).hidden=id!==section}
function choosePurpose(p){
 ++epoch;chosen=p;selection=null;notice();show("conceptSection");$("chosen").textContent=p.title;
 const make=(title,desc,kind)=>{const a=node("article",null,"tile");a.append(node("h3",title),node("p",desc),button("Choose",()=>{purpose=kind;concepts(p)}));return a};
 $("concepts").replaceChildren(make("Cinematic Ads","Cinematic, viral and impossible product commercials for social ads.","advertising"),make("Product Showcase","Clean product details and lifestyle motion for your Shopify gallery.","showcase"));
 const ugc=node("article",null,"tile");function creatorSelect(label,values){const el=node("s-select");el.setAttribute("label",label);for(const v of values){const o=node("s-option",v);o.value=v;el.append(o)}el.value=values[0];return el}const persona=creatorSelect("AI creator",["woman","man"]),language=creatorSelect("Spoken language",["English","Greek","Spanish","French","German","Italian"]),environment=creatorSelect("Environment",["home","studio","outdoors"]);ugc.append(node("h3","UGC Creator"),node("p","A fictional AI presenter introduces your product."),persona,language,environment,button("Create UGC concepts",()=>{purpose="ugc";concepts(p,undefined,{persona:persona.value,language:language.value,environment:environment.value})}));$("concepts").append(ugc);
 const custom=node("article",null,"tile");const field=node("s-text-area");field.setAttribute("label","Your video prompt");field.setAttribute("max-length","2000");field.setAttribute("placeholder","Describe the scene, camera movement, lighting and product action…");const mode=node("s-select");mode.setAttribute("label","Video purpose");for(const [v,t] of [["advertising","Advertising video"],["showcase","Product showcase"]]){const o=node("s-option",t);o.value=v;mode.append(o)}mode.value="advertising";custom.append(node("h3","Write your own prompt"),node("p","Use your own instructions instead of AI-generated concepts. Your product photos remain the reference."),mode,field,button("Continue with custom prompt",()=>{const value=String(field.value||"").trim();if(!value||value.length>2000){notice("Enter a prompt of 1–2000 characters.",true);return}purpose=mode.value||"advertising";concepts(p,value)}));$("concepts").append(custom);
}
async function concepts(p,customPrompt,creator){
 const current=++epoch;chosen=p;selection=null;jobKey=null;notice();show("conceptSection");$("chosen").textContent=p.title;$("concepts").replaceChildren(loading("Your AI creative director is developing four concepts…"));
 try{
  const r=await api("concepts",{productId:p.id,purpose,...(customPrompt?{customPrompt}:{}),...(creator?{creator}:{})});if(current!==epoch)return;selection=r;$("concepts").replaceChildren();
  if(customPrompt){await chooseSettings(0);return}
  r.concepts.forEach((c,i)=>{
    const card=node("article",null,"tile");card.append(node("span",c.style,"pill"),node("h3",c.title),node("strong",c.hook),node("p",c.storyboard),node("small",c.visual_direction),node("p","CTA: "+c.cta),button("Choose concept",()=>chooseSettings(i)));$("concepts").append(card)
  })
 }catch(e){if(current===epoch){notice(e.message,true);$("concepts").replaceChildren(button("Try again",()=>concepts(p,customPrompt,creator),"secondary"))}}
}
async function chooseSettings(i){
 if(!selection)return;
 const current=++epoch;
 $("concepts").replaceChildren(loading("Loading video models…"));
 try{models=(await api("models")).models;if(purpose==="ugc")models=models.filter(m=>m.mode==="reference"&&m.audio);if(current!==epoch)return;
 await refreshCredits();if(current!==epoch)return;
 let model=models[0],duration=5,ratio=model.ratios[0],resolution=model.resolution,audio=purpose!=="showcase";
 const panel=node("section",null,"settings");const list=node("div",null,"model-grid");
 const durationSelect=node("s-select"),ratioSelect=node("s-select"),resolutionSelect=node("s-select"),audioSelect=node("s-select"),summary=node("p",null,"estimate");
 const refsPanel=node("div");const confirmRefs=node("s-checkbox");confirmRefs.setAttribute("label","I confirm these product reference photos");const referenceUrls=()=>selection.product.images.slice(0,model.mode==="first_frame"?1:3);const generateButton=button("Generate video",()=>generate(i,{confirmedImages:referenceUrls(),modelId:model.id,duration,aspectRatio:ratio,resolution,...(model.audio?{generateAudio:audio}:{}),expectedCredits:model.creditRates[resolution]*duration}));
 function options(select,values,value,label){select.replaceChildren(...values.map(v=>{const o=node("s-option",label(v));o.value=String(v);return o}));select.value=String(value)}
 function refresh(){
  confirmRefs.checked=false;const photos=node("div");photos.style.cssText="display:flex;gap:8px;flex-wrap:wrap";for(const url of referenceUrls()){const img=node("img");img.src=url;img.alt="Product reference";img.style.cssText="width:100px;height:100px;object-fit:contain";photos.append(img)}refsPanel.replaceChildren(node("h3","Confirm product reference"),node("p","These exact product photos will be sent to the video model."),photos,confirmRefs);
  for(const card of list.children)card.classList.toggle("selected",card.dataset.model===model.id);
  if(!model.durations.includes(duration))duration=model.durations[0];
  if(!model.resolutions.includes(resolution))resolution=model.resolution;
  if(!model.ratios.includes(ratio))ratio=purpose==="showcase"&&model.ratios.includes("1:1")?"1:1":model.ratios[0];
  options(durationSelect,model.durations,duration,v=>v+" seconds");options(ratioSelect,model.ratios,ratio,v=>v==="source"?"Original image framing":v);
  options(resolutionSelect,model.resolutions,resolution,v=>v);options(audioSelect,["true","false"],String(audio),v=>v==="true"?"On":"Off");al.hidden=!model.audio||purpose==="ugc";rl.hidden=model.ratios.length===1;
  const rate=model.creditRates[resolution],cost=duration*rate;
  summary.textContent=model.name+" · "+resolution+" · "+duration+"s · "+rate+" credits/s · "+cost+" credits"+(creditBalance===null?" · Balance unavailable":creditBalance<cost?" · Not enough credits":" · "+(creditBalance-cost)+" credits left after generation");
  generateButton.disabled=!confirmRefs.checked||!Number.isSafeInteger(cost)||creditBalance===null||creditBalance<cost;generateButton.textContent="Generate video — "+cost+" credits";
 }
 for(const m of models){const b=button(m.name,()=>{model=m;resolution=m.resolution;refresh()},"model-option secondary");b.dataset.model=m.id;b.append(node("small",m.tier+" — "+m.description));list.append(b)}
 const dl=node("label","Duration");dl.append(durationSelect);const rl=node("label","Aspect ratio");rl.append(ratioSelect);const resl=node("label","Resolution");resl.append(resolutionSelect);const al=node("label","Generate audio");al.append(audioSelect);
 durationSelect.onchange=()=>{duration=Number(durationSelect.value);refresh()};ratioSelect.onchange=()=>{ratio=ratioSelect.value;refresh()};resolutionSelect.onchange=()=>{resolution=resolutionSelect.value;refresh()};audioSelect.onchange=()=>{audio=audioSelect.value==="true";refresh()};
 if(purpose==="showcase"&&model.ratios.includes("1:1"))ratio="1:1";
 confirmRefs.addEventListener("change",()=>{const cost=model.creditRates[resolution]*duration;generateButton.disabled=!confirmRefs.checked||creditBalance===null||creditBalance<cost});
 const config=node("div",null,"settings-row");config.append(dl,rl,resl,al);
 panel.append(node("h3",selection.concepts[i].title),...(selection.concepts[i].customPrompt?[node("p",selection.concepts[i].customPrompt)]:[]),node("p","Choose your generation model"),list,config,refsPanel,summary,generateButton,button("Back to concepts",()=>choosePurpose(chosen),"secondary"));$("concepts").replaceChildren(panel);refresh();
 }catch(e){if(current===epoch){notice(e.message,true);$("concepts").replaceChildren(button("Try again",()=>chooseSettings(i),"secondary"))}}
}
async function generate(i,config){
 if(!selection)return;
 if(!config.confirmedImages?.length)return;
 if(creditBalance===null||creditBalance<config.expectedCredits){notice("Not enough credits or balance unavailable.",true);return}
 if(!confirm("Generate this "+config.duration+"-second AI video for "+config.expectedCredits+" credits?"))return;
 const current=++epoch;const id=selection.id;jobKey=crypto.randomUUID();show("videoSection");notice();
 $("videoResult").replaceChildren(loading("Preparing the production prompt and submitting your video…"));
 try{const job=await api("jobs",{conceptSetId:id,conceptIndex:i,idempotencyKey:jobKey,...config});await refreshCredits();if(current===epoch)await poll(job.id,current)}
 catch(e){await refreshCredits();if(current===epoch){notice(e.message,true);$("videoResult").replaceChildren(node("p","Check My creations for the request before creating another video."))}}
}
function videoCard(job){
 const card=node("div",null,"tile");card.append(node("h3",job.concept_title||"Product video"),node("small",job.product_title||""),node("span",job.status.replaceAll("_"," "),"pill"));
 if(job.video_url){const v=node("video");v.src=job.video_url;v.controls=true;v.playsInline=true;v.preload="metadata";card.append(v);const a=node("a","Open / download video");a.href=job.video_url;a.target="_blank";a.rel="noopener noreferrer";card.append(a)}
 if(job.model_id)card.append(node("small",modelLabel(job.model_id)+" · "+job.duration+"s · "+job.resolution+" · "+job.aspect_ratio));
 if(job.error)card.append(node("p",job.error));
 if(job.status==="completed"&&job.video_url){
 const info=node("p",job.publish_status==="published"?"Added to product gallery":job.publish_error||"");
 const actions=node("div");actions.style.cssText="display:flex;flex-wrap:wrap;gap:8px";
 const gallery=button(job.publish_status==="published"?"Added to product page":"Add to product page",()=>publish(job,gallery,info));
 gallery.disabled=job.publish_status==="published"||["unknown","uploading","linking"].includes(job.publish_status);
 const showcase=button("Add to Showcase",()=>openShowcase(job,card),"secondary");
 actions.append(gallery,showcase);card.append(info,actions);
 const preview=node("div");preview.style.cssText="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px";
 for(const mode of ["gallery","showcase"]){
 const tile=node("div");tile.style.cssText="border:1px solid #ddd;border-radius:8px;padding:8px;font-size:11px";
 const label=node("strong",mode==="gallery"?"Product gallery":"Video Showcase");
 const mock=node("div");mock.style.cssText="display:grid;gap:4px;margin:6px 0";
 const image=node("div","Product image");image.style.cssText="background:#eee;padding:12px 4px;text-align:center;border-radius:4px";
 const video=node("div","Video");video.style.cssText="background:#dcece3;border:1px solid #008060;padding:6px;text-align:center;border-radius:4px";
 const buy=node("div","Buy buttons");buy.style.cssText="background:#333;color:white;padding:5px;text-align:center;border-radius:4px";
 mock.append(image);if(mode==="gallery")mock.append(video);mock.append(buy);if(mode==="showcase")mock.append(video);
 tile.append(label,mock,node("small",mode==="gallery"?"In product media":"Example: below buy buttons"));preview.append(tile);
 }card.append(preview);
 }
 return card
}
async function openShowcase(job,card){
 const existing=card.querySelector(".cvx-showcase-settings");if(existing){existing.remove();return}
 const panel=node("section",null,"cvx-showcase-settings");panel.append(loading("Loading product showcase…"));card.append(panel);
 try{
  const state=await api("jobs/"+job.id+"/showcase");
  if(!state.billing?.pro){panel.replaceChildren(node("p",state.billing?.available?"CreatorVex Pro unlocks Carousel, Grid, Featured and Stories on your product pages. $6.99/month, 7-day Shopify trial.":"Shopify billing verification is unavailable."),button("View plans",openPlans,"secondary"));if(state.added){panel.append(button("Remove from showcase",async()=>{if(!confirm("Remove this video from the showcase?"))return;try{await api("jobs/"+job.id+"/showcase",{action:"remove"});panel.replaceChildren(node("p","Removed."))}catch(e){notice(e.message,true)}},"secondary"))}return}
  const select={value:(await api("showcase-settings")).layout,disabled:false};
  const info=node("p",state.count+" video(s) in this product's showcase.");
  const help=node("p","Change your store-wide layout in Settings. Review AI product accuracy before publishing.");
  const add=button(state.added?"Published to showcase":"Add video to showcase",async()=>{
   if(!confirm(state.added?"Change the layout for this product?":"Publish this AI video to this product's showcase? This will not add it to the original gallery."))return;
   add.disabled=true;remove.disabled=true;select.disabled=true;
   try{
    if(state.added){await api("jobs/"+job.id+"/showcase",{action:"layout",layout:select.value});info.textContent="Layout saved.";return}
    for(let i=0;i<30&&panel.isConnected;i++){
     info.textContent="Preparing Shopify-hosted video…";
     const result=await api("jobs/"+job.id+"/publish",{destination:"showcase",layout:select.value});
     if(result.status==="showcase_published"){state.added=true;add.hidden=true;add.textContent="Published to showcase";info.textContent="Video published to showcase. "+result.count+" video(s).";return}
     if(result.status!=="processing"){info.textContent=result.error||"Status: "+result.status;return}
     await new Promise(r=>setTimeout(r,4000));
    }
    info.textContent="Still processing. Open this panel again to resume.";
   }catch(e){info.textContent=e.message}finally{add.disabled=false;remove.disabled=!state.added;select.disabled=false}
  });
  add.hidden=state.added;
  const remove=button("Remove from showcase",async()=>{
   if(!confirm("Remove this video from the showcase? Its Shopify file and original gallery will not be deleted."))return;
   add.disabled=true;remove.disabled=true;select.disabled=true;
   try{const result=await api("jobs/"+job.id+"/showcase",{action:"remove"});state.added=false;add.hidden=false;add.textContent="Add video to showcase";info.textContent="Removed. "+result.count+" video(s)."}catch(e){info.textContent=e.message}finally{add.disabled=false;remove.disabled=!state.added;select.disabled=false}
  },"secondary");remove.disabled=!state.added;
  const setup=node("section",null,"cvx-showcase-setup");
  const link=node("a","Activate in Theme Editor ↗");link.href="shopify://admin/themes/current/editor?template=product&addAppBlockId=311d39d765aacf944345ba6a06e589db/video-showcase&target=mainSection";link.target="_blank";link.rel="noopener noreferrer";
  setup.append(node("h3","Set up your Video Showcase"),node("p","1. CreatorVex installed"),node("p","2. Activate the Video Showcase block in your product template."),link,node("p","In the editor, select the product template, add CreatorVex Video Showcase under Apps if needed, and click Save. Repeat for other product templates. This is an app block, not an app embed."),node("p","3. Publish your video below."));
  panel.replaceChildren(node("h3","Video Showcase"),setup,help,info,add,remove);
 }catch(e){panel.replaceChildren(node("p",e.message))}
}
async function publish(job,b,info){
 if(!confirm("Add this video to the product gallery? Existing media will remain unchanged."))return;
 b.disabled=true;const current=epoch;
 try{
  for(let i=0;i<30&&current===epoch;i++){
   info.textContent="Uploading or processing on Shopify…";
   const r=await api("jobs/"+job.id+"/publish",{});
   if(current!==epoch)return;
   if(r.status==="published"){
     job.publish_status="published";
     info.textContent="Video added to product gallery.";b.textContent="Added to product page";b.disabled=true;
     return
   }
   if(r.status!=="processing"){info.textContent=r.error||"Status: "+r.status;b.disabled=["unknown","uploading","linking"].includes(r.status);return}
   await new Promise(r=>setTimeout(r,4000));
  }
  info.textContent="Shopify is still processing. Use Add to product page again to resume.";b.disabled=false;
 }catch(e){info.textContent=e.message;b.disabled=false}
}
async function poll(id,current){
 while(current===epoch){
  try{const job=await api("jobs/"+id);if(current!==epoch)return;
   if(active.has(job.status)){$("videoResult").replaceChildren(loading(job.status==="queued"?"Your video is queued…":"Your video is being generated…"))}
   else{$("videoResult").replaceChildren(videoCard(job));await refreshCredits();return}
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
$("plansBtn").onclick=openPlans;$("upgradePlan").onclick=()=>startCheckout("pro");$("buyCredits").onclick=()=>startCheckout("credits");$("buyQuantity").oninput=()=>{const q=Number($("buyQuantity").value);$("creditQuote").textContent=q+" credits · $"+(q*.2).toFixed(2);$("buyCredits").textContent="Buy "+q+" credits — $"+(q*.2).toFixed(2)};$("cancelPlan").onclick=async()=>{if(billingBusy||!confirm("Cancel CreatorVex Pro? The showcase will stop displaying; your videos and credits remain."))return;billingBusy=true;try{await api("billing/cancel",{});await openPlans()}catch(e){$("billingNotice").textContent=e.message}finally{billingBusy=false}};if(new URLSearchParams(location.search).get("billing")==="return")openPlans();$("closePlans").onclick=()=>{$("plans").hidden=true};$("more").onclick=()=>products(true);$("back").onclick=studio;$("newBtn").onclick=studio;$("historyBtn").onclick=history;$("studioBtn").onclick=studio;api("models").then(r=>{models=r.models}).catch(()=>{});refreshCredits();products();

function mountLayoutChoices(){
 const select=$("showcaseLayout");
 const labels={carousel:"Swipe carousel",grid:"Video grid",featured:"Featured video + clips",stories:"Story circles"};
   const previews=node("div");previews.style.cssText="display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px;margin:12px 0";
  const choices=[];
  for(const [value,label] of Object.entries(labels)){
   const tile=button("",()=>{select.value=value;syncPreviews();renderSettingsPreview()},"secondary");
   tile.style.cssText="display:flex;flex-direction:column;align-items:stretch;gap:8px;padding:10px;border:1px solid #bbb;border-radius:10px;background:transparent;text-align:left;min-width:0";
   const title=node("strong",label);title.style.fontSize="12px";
   const mock=node("div");mock.style.cssText="display:grid;gap:4px;align-content:start;min-height:84px;grid-template-columns:repeat(3,minmax(0,1fr))";
   if(value==="featured")mock.style.gridTemplateColumns="repeat(2,minmax(0,1fr))";
   for(let i=0;i<3;i++){
    const clip=node("span","▶");clip.style.cssText="display:grid;place-items:center;aspect-ratio:3/4;border-radius:6px;color:white;font-size:12px;background:linear-gradient(145deg,#b8a99a,#62574f);overflow:hidden";
    if(value==="stories"){clip.style.aspectRatio="1";clip.style.borderRadius="50%"}
    if(value==="featured"&&i===0){clip.style.gridColumn="1/-1";clip.style.aspectRatio="16/9"}
    if(value==="grid")clip.style.aspectRatio="3/4";
    mock.append(clip);
   }
   if(value==="carousel"){mock.style.overflow="hidden";mock.style.gridTemplateColumns="repeat(3,38%)"}
   if(value==="grid"){mock.style.gridTemplateColumns="repeat(2,minmax(0,1fr))"}
   tile.append(title,mock);choices.push([value,tile]);previews.append(tile);
  }
  function syncPreviews(){for(const [value,tile] of choices){const selected=select.value===value;tile.setAttribute("aria-pressed",String(selected));tile.style.outline=selected?"2px solid #6750c8":"none";tile.style.outlineOffset="1px"}}
  select.addEventListener("change",syncPreviews);syncPreviews();

 $("layoutChoices").replaceChildren(previews);
}
function renderSettingsPreview(){
 const root=$("settingsPreview");const heading=node("strong",$("showcaseHeading").value||"See it in action");const row=node("div");row.style.cssText="display:flex;gap:8px;margin:10px 0;overflow:hidden";
 for(let i=0;i<3;i++){const clip=node("span",$("showcaseAutoplay").checked?"Muted preview":"▶");clip.style.cssText="display:grid;place-items:center;background:linear-gradient(145deg,#b8a99a,#62574f);color:white;border-radius:9px;font-size:11px;aspect-ratio:3/4;width:"+({compact:"88px",medium:"120px",large:"160px",full:"100%"}[$("showcaseSize").value]||"88px");row.append(clip)}
 root.replaceChildren(heading,row);
}
$("settingsBtn").onclick=async()=>{ $("displaySettings").hidden=false;$("displaySettings").scrollIntoView({block:"start"});$("saveSettings").disabled=true;$("settingsStatus").textContent="Loading…";try{const s=await api("showcase-settings");$("showcaseLayout").value=s.layout;mountLayoutChoices();$("showcaseHeading").value=s.heading;$("showcaseSize").value=s.size;$("showcaseAutoplay").checked=s.autoplay;$("showcaseLoop").checked=s.loop;renderSettingsPreview();$("settingsStatus").textContent="";$("saveSettings").disabled=false}catch(e){$("settingsStatus").textContent=e.message}};
$("closeSettings").onclick=()=>{$("displaySettings").hidden=true};
for(const id of ["showcaseLayout","showcaseHeading","showcaseSize","showcaseAutoplay","showcaseLoop"])$(id).addEventListener("input",renderSettingsPreview);
$("saveSettings").onclick=async()=>{const b=$("saveSettings");b.disabled=true;try{await api("showcase-settings",{layout:$("showcaseLayout").value,heading:$("showcaseHeading").value,size:$("showcaseSize").value,autoplay:$("showcaseAutoplay").checked,loop:$("showcaseLoop").checked});$("settingsStatus").textContent="Saved. Settings apply to your storefront."}catch(e){$("settingsStatus").textContent=e.message}finally{b.disabled=false}};

const page=location.pathname.slice(1)||new URLSearchParams(location.search).get("page");if(["creations","settings","billing"].includes(page)){document.querySelector(".hero").hidden=true;$("studio").hidden=true;if(page==="creations")history();if(page==="settings")$("settingsBtn").click();if(page==="billing")openPlans();}
