import {studio as recreateStudio,community as recreateCommunity,libraryAdmin,publicLibrary,jobPrompt} from "./recreate.js";
import {createShowcasePublisher} from "./showcase-publish.js";
import {retryPublishingSession,isPublishingPath} from "./publishing-session.js";
import {referencePlan,referenceLabel,originalReferences,referenceCapacity,previewSelection} from "./reference-plan.js";
import {readyCreators,chooseReadyCreator,ugcRequest} from "./ugc-selection.js";
import {CUSTOM,AUTO,CREATOR_OPTIONS,AGE_PRESETS,resolveCharacteristic,resolveAge} from "./creator-options.js";
const $=id=>document.getElementById(id);
let creditBalance=null;
let billingBusy=false;let supportTimer=null;
// Shopify owns the hosted decline redirect. Remember only the requested UI destination
// in this browser tab; never store a charge, approval URL, token or entitlement here.
function proApprovalReturnKey(){
 try{
  const shop=window.shopify?.config?.shop||new URLSearchParams(location.search).get("shop");
  return typeof shop==="string"&&/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)?"creatorvex:pro-approval-return:"+shop:null;
 }catch{return null}
}
function rememberProApproval(){
 try{const key=proApprovalReturnKey();if(key)sessionStorage.setItem(key,String(Date.now()))}catch{}
}
function takeProApproval(){
 try{
  const key=proApprovalReturnKey();if(!key)return false;
  const raw=sessionStorage.getItem(key);if(raw===null)return false;
  sessionStorage.removeItem(key);
  const age=Date.now()-Number(raw);
  return Number.isFinite(age)&&age>=0&&age<2*60*60*1000;
 }catch{return false}
}
async function openPlans(){
 $("communityEarnings").textContent="Loading rewards…";
 $("plans").hidden=false;$("plans").scrollIntoView({block:"start"});$("planStatus").textContent="Checking your Shopify plan…";$("upgradePlan").disabled=true;$("buyCredits").disabled=true;$("cancelPlan").hidden=true;$("planUnavailable").hidden=true;
 try{const b=await api("billing");
 const earned=b.communityEarnings;
 $("communityEarnings").textContent=earned.credits+" credits earned all time from "+earned.videos+" approved "+(earned.videos===1?"video":"videos")+".";
 $("planStatus").textContent=(b.pro?"Current plan: CreatorVex Pro"+(Number.isSafeInteger(b.subscriptionPriceCents)?" ($"+(b.subscriptionPriceCents/100).toFixed(2)+"/month)":""):"Current plan: Free")+(b.testMode?" · Billing test mode":"");$("upgradePlan").hidden=b.pro;$("upgradePlan").disabled=false;$("cancelPlan").hidden=!b.pro;$("buyCredits").disabled=false;if(b.storefrontUnavailable)$("billingNotice").textContent="Storefront access needs reauthorization. Reopen the app from Shopify Admin.";await refreshCredits()}catch(e){$("communityEarnings").textContent="Rewards unavailable."; $("planUnavailable").hidden=false;$("planStatus").textContent=e.message}
}
const money=c=>"$"+(c/100).toFixed(2);
function openShopifyApproval(value){
 const url=new URL(value);
 if(url.protocol!=="https:"||!/(^|\.)(shopify\.com|myshopify\.com)$/.test(url.hostname))throw Error("Shopify returned an invalid approval link.");
 // Keep a visible, user-activated top-frame link if automatic navigation is blocked.
 const notice=$("billingNotice");
 notice.textContent="Continue in Shopify to approve your charge. ";
 const link=document.createElement("a");link.href=url.toString();link.target="_top";link.rel="noopener";link.textContent="Open Shopify approval";
 notice.appendChild(link);
 try{window.open(url.toString(),"_top")}catch{ /* The link remains available. */ }
}
const promoFields=kind=>kind==="pro"?[$("proPromo"),$("proPromoStatus")]:[$("creditsPromo"),$("creditsPromoStatus")];
let promoRevision={pro:0,credits:0};
function resetPromo(kind){promoRevision[kind]++;const [,status]=promoFields(kind);status.textContent="";status.className="";if(kind==="credits"){const q=Number($("buyQuantity").value);$("creditQuote").textContent=q+" credits · "+money(q*20);$("buyCredits").textContent="Buy "+q+" credits — "+money(q*20)}else $("upgradePlan").textContent="Subscribe to Pro"}
async function checkPromo(kind){
 const [field,status]=promoFields(kind),quantity=kind==="credits"?Number($("buyQuantity").value):0,code=String(field.value??"").trim(),revision=++promoRevision[kind];
 status.textContent="Checking price…";
 try{const quote=await api("billing/quote",{kind,quantity,promoCode:code});if(revision!==promoRevision[kind])throw Error("Price changed. Apply again.");
  status.className="promo-success";status.textContent=quote.code?(quote.percentOff+"% off · "+money(quote.amountCents)+(kind==="pro"?"/month for "+quote.cycles+" paid billing cycle(s), then "+money(quote.baseCents)+"/month":"")+" · code "+quote.code):"Standard price: "+money(quote.amountCents);
  if(kind==="credits"){$("creditQuote").textContent=quantity+" credits · "+money(quote.amountCents);$("buyCredits").textContent="Buy "+quantity+" credits — "+money(quote.amountCents)}
  else $("upgradePlan").textContent=quote.code?"Subscribe — "+money(quote.amountCents)+"/month":"Subscribe to Pro";
  return quote;
 }catch(e){if(revision===promoRevision[kind]){resetPromo(kind);status.className="error";status.textContent=e.message}throw e}
}
async function startCheckout(kind){
 if(billingBusy)return;const quantity=Number($("buyQuantity").value);
 if(kind==="credits"&&(!Number.isSafeInteger(quantity)||quantity<10||quantity>1000)){notice("Choose 10 to 1,000 credits.",true);return}
 billingBusy=true;$("upgradePlan").disabled=true;$("buyCredits").disabled=true;
 const [,status]=promoFields(kind);$("billingNotice").textContent="";status.textContent="Checking price…";
 try{
  const quote=await checkPromo(kind);
  // Shopify's hosted approval page is the confirmation step; browser modal dialogs are unreliable in embedded apps.
  const freeRedemption=kind==="credits"&&quote.amountCents===0;
  status.textContent=freeRedemption?"Redeeming credits…":"Opening Shopify checkout…";$("billingNotice").textContent=status.textContent;
  const result=await api("billing/start",{kind,...(kind==="credits"?{quantity}:{}),promoCode:quote.code,expectedAmountCents:quote.amountCents});
  if(result.confirmationUrl){if(kind==="pro")rememberProApproval();openShopifyApproval(result.confirmationUrl);return}
  if(Number.isSafeInteger(result.freeCreditsGranted)&&result.freeCreditsGranted>0){const message=result.freeCreditsGranted+" credits added for free.";resetPromo(kind);promoFields(kind)[0].value="";await refreshCredits();status.textContent=message;$("billingNotice").textContent=message;toast(message);return}
  if(result.alreadyActive){status.textContent="Your Pro subscription is already active.";await openPlans();return}
  throw Error("Shopify did not return a checkout link. Refresh your billing status before retrying.");
 }catch(e){status.className="error";status.textContent=e.message;$("billingNotice").textContent=e.message;toast(e.message,true)}finally{billingBusy=false;$("upgradePlan").disabled=false;$("buyCredits").disabled=false}
}
async function cancelPro(){
 if(billingBusy)return;
 billingBusy=true;$("cancelPlan").disabled=true;$("upgradePlan").disabled=true;$("buyCredits").disabled=true;
 const status=$("planActionStatus");status.textContent="Switching to Free through Shopify…";
 try{
  const result=await api("billing/cancel",{});
  await openPlans();
  const message=result.pendingDowngrade?"Shopify is processing your downgrade. Refresh your plan shortly.":"Your Pro subscription was cancelled in Shopify. You are now on Free.";
  status.textContent=message;if(!result.pendingDowngrade)toast(message);
 }catch(e){status.textContent=e.message;toast(e.message,true)}
 finally{billingBusy=false;$("cancelPlan").disabled=false;$("upgradePlan").disabled=false;$("buyCredits").disabled=false}
}
async function refreshCredits(){try{const a=await api("account");creditBalance=a.credits;$("creditBalance").textContent=a.credits+" credits";$("walletBreakdown").textContent=a.permanentCredits+" permanent credits · "+a.monthlyCredits+" monthly Pro credits"+(a.monthlyCreditsExpireAt?" · monthly credits expire "+new Date(a.monthlyCreditsExpireAt).toLocaleDateString():"");$("analyticsNav").textContent=a.pro?"Analytics":"Analytics · Pro";return a.credits}catch{creditBalance=null;$("creditBalance").textContent="Credits unavailable";return null}}
let libraryReference=null;
let cursor=null,search="",chosen=null,selection=null,epoch=0,jobKey=null,historyTimer=null,models=[],purpose="advertising";
const modelLabel=id=>models.find(m=>m.id===id)?.name||id||"Seedance 2.5";
const active=new Set(["submitting","queued","in_progress"]);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
function notice(text="",error=false){$("notice").textContent=text;$("notice").className=error?"error":""}
// Native Shopify feedback; notification failures must never change the outcome of an API request.
function toast(message,isError=false){
 if(!message)return;
 try{const t=window.shopify?.toast;if(typeof t?.show==="function"){const result=t.show(message,{duration:isError?6000:3500,isError});if(result&&typeof result.catch==="function")result.catch(()=>{});return}}catch{}
}
function mutationFeedback(path,body){
 if(!body)return null;
 if(path==="showcase-settings")return "Settings saved";
 if(/^(jobs|previews)\/[^/]+\/showcase$/.test(path))return body.action==="remove"?"Removed from showcase":"Showcase layout saved";
 if(/^(jobs|previews)\/[^/]+\/publish$/.test(path))return "Media published";
 if(/^creators\/[^/]+\/delete$/.test(path))return "AI creator deleted";
 if(path==="billing/cancel")return null;
 if(path==="support/contact")return body.email?"Contact email saved":"Contact email removed";
 if(path==="support"||path==="admin/support/thread")return body.action==="close"?"Conversation closed":"Message sent";
 if(path==="admin/promos")return body.action==="toggle"?"Discount code updated":"Discount code created";
 if(path==="admin/inspiration/import")return "Video added to inspiration";
 if(path==="admin/inspiration")return ({edit:"Inspiration details saved",toggle:"Inspiration status updated",move:"Inspiration order saved",delete:"Inspiration removed"})[body.action]||"Inspiration updated";
 if(/^recreate\/community\/[^/]+$/.test(path))return body.action==="withdraw"?"Community video withdrawn":"Video submitted for approval";
 if(path==="admin/recreate/import")return "Reference published";
 if(path==="admin/recreate/manage")return "Library updated";
 return null;
}
async function api(path,body,{quiet=false,timeout=0}={}){
 const feedback=!quiet&&mutationFeedback(path,body);
 try{
  for(let i=0;i<30&&!window.shopify?.idToken;i++)await new Promise(r=>setTimeout(r,200));
  if(!window.shopify?.idToken)throw Error("Shopify App Bridge could not initialize. Open the app from Shopify Admin.");
  const send=async()=>{
   const token=await window.shopify.idToken();
   return fetch("/api/"+path,{...(timeout?{signal:AbortSignal.timeout(timeout)}:{}),method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  };
  // App Bridge normally refreshes and retries automatically. If it returns
  // a marked pre-mutation 401, make one bounded retry with a new ID token.
  const r=isPublishingPath(path)?await retryPublishingSession(send):await send();
  const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error||"Request failed"),{status:r.status});
  if(feedback){
   if(/^(jobs|previews)\/[^/]+\/publish$/.test(path)){
    if(data.status==="published")toast("Media added to product gallery");
    else if(data.status==="showcase_published")toast("Media published to showcase");
    else if(data.error)toast(data.error,true);
   }else if(!data.error){toast(feedback)}else{toast(data.error,true)}
  }
  return data
 }catch(e){if(feedback)toast(e.message||"Action could not be completed",true);throw e}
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
    const b=button(libraryReference?"Use this product":"Create video",()=>choosePurpose(p));b.disabled=!p.images.length;card.append(b);$("products").append(card)
  }
  if(!$("products").children.length)$("products").append(node("p","No products found."));
  cursor=r.pageInfo.endCursor;$("more").hidden=!r.pageInfo.hasNextPage
 }catch(e){if(current===epoch){notice(e.message,true);if(!append)$("products").replaceChildren(node("p","Unable to load catalog: "+e.message),button("Retry catalog",()=>products(),"secondary"))}}finally{$("more").disabled=false}
}
function show(section){for(const id of ["productsSection","conceptSection","videoSection"])$(id).hidden=id!==section}
function modeExample(kind){
 const base="/static/mode-examples/"+({advertising:"ads",showcase:"showcase",ugc:"ugc"}[kind]);
 const root=node("div",null,"mode-example");root.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;margin:12px 0;align-items:start";root.hidden=true;root.style.display="none";
 const makeColumn=(label,media)=>{const col=node("div");col.style.cssText="min-width:0;display:grid;gap:6px";col.append(node("small",label),media);return col};
 const img=node("img");img.alt="Example reference image";img.loading="eager";img.style.cssText="width:100%;aspect-ratio:2/3;object-fit:contain;background:#f4f4f4;border-radius:8px;display:block";
 const exampleVideo=(src,poster,label)=>{
  const video=node("video");video.controls=true;video.playsInline=true;video.preload="none";video.poster=poster;video.style.cssText=img.style.cssText;video.setAttribute("aria-label",label);
  video.addEventListener("error",()=>{video.replaceWith(node("small","Example video unavailable."))},{once:true});
  video.addEventListener("play",()=>{for(const other of document.querySelectorAll(".mode-example video"))if(other!==video)other.pause()});
  video.src=src;return video;
 };
 if(kind==="recreate"){
  for(const [side,label] of [["before","Before · Reference video"],["after","After · New product"]]){
   const path="/static/mode-examples/recreate-"+side;
   root.append(makeColumn(label,exampleVideo(path+".mp4",path+".jpg",label)));
  }
  root.hidden=false;root.style.display="grid";return root;
 }
 img.addEventListener("load",()=>{root.hidden=false;root.style.display="grid"},{once:true});
 img.addEventListener("error",()=>{root.hidden=true;root.style.display="none"},{once:true});
 root.append(makeColumn("Reference image",img),makeColumn("Generated video",exampleVideo(base+"-output.mp4",base+"-input.jpg","Example generated video")));img.src=base+"-input.jpg";return root;
}
function choosePurpose(p){
 if(libraryReference){mountRecreate(p,libraryReference);return;}
 ++epoch;chosen=p;selection=null;notice();show("conceptSection");$("chosen").textContent=p.title;
 const make=(title,desc,kind)=>{const a=node("article",null,"tile");a.append(node("h3",title),node("p",desc),modeExample(kind),button("Choose",()=>{purpose=kind;concepts(p)}));return a};
 $("concepts").replaceChildren(make("Cinematic Ads","Cinematic, viral and impossible product commercials for social ads.","advertising"),make("Product Showcase","Clean product details and lifestyle motion for your Shopify gallery.","showcase"));
 const ugc=node("article",null,"tile");ugc.append(node("h3","UGC Video"),node("p","Choose a reusable AI creator to present your product."),modeExample("ugc"),button("Choose AI creator",()=>mountUgc(p)));$("concepts").append(ugc);
 const recreate=node("article",null,"tile");recreate.append(node("h3","Recreate"),node("p","See the same shot with a new product in this illustrated example."),modeExample("recreate"),button("Choose Recreate",()=>mountRecreate(p)));$("concepts").append(recreate);
 const custom=node("article",null,"tile");const field=node("s-text-area");field.setAttribute("label","Your video prompt");field.setAttribute("max-length","2000");field.setAttribute("placeholder","Describe the scene, camera movement, lighting and product action…");const mode=node("s-select");mode.setAttribute("label","Video purpose");for(const [v,t] of [["advertising","Advertising video"],["showcase","Product showcase"]]){const o=node("s-option",t);o.value=v;mode.append(o)}mode.value="advertising";custom.append(node("h3","Write your own prompt"),node("p","Use your own instructions instead of AI-generated concepts. Your product photos remain the reference."),mode,field,button("Continue with custom prompt",()=>{const value=String(field.value||"").trim();if(!value||value.length>2000){notice("Enter a prompt of 1–2000 characters.",true);return}purpose=mode.value||"advertising";concepts(p,value)}));$("concepts").append(custom);
}
function mountRecreate(p,reference=null){
 const current=++epoch;chosen=p;selection=null;notice();show("conceptSection");$("chosen").textContent=p.title;
 recreateStudio($("concepts"),p,api,async id=>{if(current!==epoch)return;show("videoSection");$("videoResult").replaceChildren(loading("Preparing your video…"));await refreshCredits();await poll(id,current)},openPlans,()=>reference?selectLibraryProduct(reference):studio(),reference);
}
function openPublicLibrary(){
 ++epoch;clearTimeout(historyTimer);libraryReference=null;notice();
 document.querySelector(".hero").hidden=true;$("studio").hidden=true;$("history").hidden=true;$("creatorsPage").hidden=true;$("publicLibraryPage").hidden=false;
 $("concepts").replaceChildren();
 publicLibrary($("publicLibraryContent"),api,selectLibraryProduct,openPlans);
}
function selectLibraryProduct(reference){
 studio();libraryReference=reference;
 const banner=$("libraryProductSelection");
 banner.replaceChildren(button("Back to Public Library",openPublicLibrary,"secondary"),node("s-text","Choose a product to recreate: "+reference.title));
 banner.style.display="";
}
async function concepts(p,customPrompt,creator){
 const current=++epoch;chosen=p;selection=null;jobKey=null;notice();show("conceptSection");$("chosen").textContent=p.title;$("concepts").replaceChildren(loading("Your AI creative director is developing four concepts…"));
 try{
  const r=await api("concepts",{productId:p.id,purpose,...(customPrompt?{customPrompt}:{}),...(creator?{creator}:{})});if(current!==epoch)return;selection=r;$("concepts").replaceChildren();
  if(customPrompt){await chooseSettings(0);return}
  renderConceptCards(current);
 }catch(e){if(current===epoch){notice(e.message,true);$("concepts").replaceChildren(button("Try again",()=>concepts(p,customPrompt,creator),"secondary"))}}
}
function renderConceptCards(current){
 if(!selection)return;const set=selection,slots=new Map(),grid=$("concepts");grid.replaceChildren();
 const toolbar=node("div",null,"concept-refresh-toolbar"),copy=node("div"),status=node("p",null,"concept-refresh-status");status.setAttribute("role","status");copy.append(node("strong","Your creative concepts"),node("small","Want a different direction? Generate four new ideas and previews."),status);
 const regenerate=button("Regenerate concepts",async()=>{
  if(regenerate.disabled||current!==epoch||selection!==set)return;
  const revision=++epoch;regenerate.disabled=true;regenerate.textContent="Generating new concepts…";status.textContent="Creating four different concepts. Your current ideas will be kept until the new set is ready.";notice();
  for(const b of grid.querySelectorAll(".concept-choose"))b.disabled=true;
  try{const r=await api("concepts",{productId:set.product.id,purpose:set.purpose,regenerateFrom:set.id});if(revision!==epoch||selection!==set)return;selection=r;jobKey=null;renderConceptCards(revision)}
  catch(e){if(revision===epoch&&selection===set){renderConceptCards(revision);notice(e.message,true);const message=grid.querySelector(".concept-refresh-status");if(message)message.textContent="Could not refresh concepts. Your previous ideas are still available."}}
 },"secondary");toolbar.append(copy,regenerate);grid.append(toolbar);
 set.concepts.forEach((c,i)=>{
  const card=node("article",null,"tile concept-card"),visual=node("div",null,"concept-visual");
  visual.append(node("span","Generating scene preview…","concept-preview-status"));slots.set(i,visual);
  const title=node("div",null,"concept-card-title");title.append(node("span",c.style,"pill"),node("h3",c.title));
  const select=button("Choose concept",()=>chooseSettings(i));select.className="concept-choose";
  card.append(visual,title,node("strong",c.hook),node("p",c.storyboard),node("small",c.visual_direction),node("p","CTA: "+c.cta),select);grid.append(card)
 });
 function paint(rows){let pending=0;for(const [i,slot] of slots){const row=rows.find(p=>p.auto_preview&&p.concept_index===i);if(row?.status==="processing"){pending++;continue}
  if(row?.status==="completed"&&row.reference_url){if(slot.dataset.previewId===row.id)continue;slot.dataset.previewId=row.id;const img=node("img");img.src=row.reference_url;img.alt="AI scene preview: "+set.concepts[i].title;img.loading="lazy";img.onerror=()=>slot.replaceChildren(node("span","Preview image unavailable","concept-preview-status"));slot.replaceChildren(img,node("span","Free preview","concept-preview-free"))}
  else slot.replaceChildren(node("span","Preview unavailable · concept ready","concept-preview-status"));
 }return pending}
 let attempts=0,errors=0;
 async function poll(){if(current!==epoch||selection!==set)return;try{const r=await api("previews?conceptSetId="+encodeURIComponent(set.id));if(current!==epoch||selection!==set)return;errors=0;if(paint(r.previews)&&++attempts<150){setTimeout(poll,4000)}else if(attempts>=150){for(const slot of slots.values())if(!slot.dataset.previewId)slot.replaceChildren(node("span","Preview still processing · choose concept anytime","concept-preview-status"))}}catch{if(current!==epoch)return;if(++errors<5)setTimeout(poll,5000);else for(const slot of slots.values())if(!slot.dataset.previewId)slot.replaceChildren(node("span","Preview temporarily unavailable","concept-preview-status"))}}
 poll();
}
async function chooseSettings(i,reuse=null){
 if(!selection)return;
 const current=++epoch;
 $("concepts").replaceChildren(loading("Loading video models…"));
 try{models=(await api("models")).models;if(purpose==="ugc")models=models.filter(m=>m.mode==="reference"&&m.audio&&m.ugcReferenceLimit>=selection.product.images.length+1);if(!models.length)throw Error("No compatible video model for these reference images.");if(current!==epoch)return;
 await refreshCredits();if(current!==epoch)return;
 const initial=reuse?.videoSettings;
 let model=models.find(m=>m.id===initial?.modelId)||models[0],duration=model.durations.includes(initial?.duration)?initial.duration:5,ratio=model.ratios.includes(initial?.aspectRatio)?initial.aspectRatio:model.ratios[0],resolution=model.resolutions.includes(initial?.resolution)?initial.resolution:model.resolution,audio=purpose!=="showcase";
 const panel=node("section",null,"settings");const list=node("div",null,"model-grid");list.setAttribute("role","group");list.setAttribute("aria-label","Video generation model");
 const durationSelect=node("s-select"),ratioSelect=node("s-select"),resolutionSelect=node("s-select"),audioSelect=node("s-select"),summary=node("p",null,"estimate");
 const refsPanel=node("div");const previewArea=node("div");let selectedPreview=null,previewBusy=false,removedProductIndices=[],planValid=true;
 const confirmRefs=node("s-checkbox");confirmRefs.setAttribute("label","I confirm these are the exact references that will be sent");
 const chosenUsage=()=>previewSelection(selection.product,model,purpose,removedProductIndices,selectedPreview);
 const currentPlan=()=>{const u=chosenUsage();return referencePlan(selection.product,model,purpose,u.usage,u.index,selectedPreview?.url,removedProductIndices)};
 const generateButton=button("Generate video",()=>{try{const plan=currentPlan(),u=chosenUsage();if(!confirmRefs.checked||!planValid||previewBusy)return;generate(i,{confirmedFinalReferences:plan.map(e=>e.url),referencesConfirmed:true,removedProductIndices,modelId:model.id,duration,aspectRatio:ratio,resolution,...(model.audio?{generateAudio:audio}:{}),expectedCredits:model.creditRates[resolution]*duration,...(selectedPreview?{previewId:selectedPreview.id,previewUsage:u.usage,previewReferenceUrl:selectedPreview.url,replaceProductIndex:u.index}:{})})}catch(e){notice(e.message,true)}});
 function options(select,values,value,label){select.replaceChildren(...values.map(v=>{const o=node("s-option",label(v));o.value=String(v);return o}));select.value=String(value)}
 function refresh(){
  confirmRefs.checked=false;const photos=node("div",null,"final-reference-grid");
  if(selectedPreview?.usage==="image"){
   const original=originalReferences(selection.product,model,purpose,removedProductIndices),targets=original.map(e=>e.role==="creator"?"creator":String(e.index));
   if(original.length<referenceCapacity(model)||!targets.includes(selectedPreview.target))selectedPreview={...selectedPreview,target:""};
  }
  let plan,error="";try{plan=currentPlan();planValid=true}catch(e){plan=originalReferences(selection.product,model,purpose,removedProductIndices);planValid=false;error=e.message}
  const productsPanel=node("div",null,"product-reference-controls");
  const source=selection.product.images.slice(0,model.mode==="first_frame"?1:3);
  source.forEach((url,index)=>{const item=node("div",null,"final-reference-card");const img=node("img");img.src=url;img.alt="Product image "+(index+1);const excluded=removedProductIndices.includes(index);if(excluded)item.classList.add("reference-excluded");const toggle=button(excluded?"Restore":"Remove",()=>{removedProductIndices=excluded?removedProductIndices.filter(i=>i!==index):[...removedProductIndices,index];refresh()},"secondary");item.append(img,node("small","Product image "+(index+1)+(excluded?" · Removed":"")),toggle);productsPanel.append(item)});
  plan.forEach((entry,index)=>{const card=node("div",null,"final-reference-card");const img=node("img");img.src=entry.url;img.alt=referenceLabel(entry);card.append(img,node("strong","Reference "+(index+1)),node("small",referenceLabel(entry)));photos.append(card)});
  confirmRefs.disabled=!planValid;refsPanel.replaceChildren(node("h3","Product reference images"),node("p","Remove or restore individual product photos. Original Shopify images are not deleted."),productsPanel,node("h3","Final reference images · "+plan.length+"/"+referenceCapacity(model)),node("p",planValid?"These exact images, in this order, will be sent to the video model.":error),photos,confirmRefs);
  previewArea.dispatchEvent(new Event("model-change"));
  for(const card of list.children){const selected=card.dataset.model===model.id;card.classList.toggle("selected",selected);card.setAttribute("aria-pressed",String(selected));}
  if(!model.durations.includes(duration))duration=model.durations[0];
  if(!model.resolutions.includes(resolution))resolution=model.resolution;
  if(!model.ratios.includes(ratio))ratio=purpose==="showcase"&&model.ratios.includes("1:1")?"1:1":model.ratios[0];
  options(durationSelect,model.durations,duration,v=>v+" seconds");options(ratioSelect,model.ratios,ratio,v=>v==="source"?"Original image framing":v);
  options(resolutionSelect,model.resolutions,resolution,v=>v);options(audioSelect,["true","false"],String(audio),v=>v==="true"?"On":"Off");al.hidden=!model.audio||purpose==="ugc";rl.hidden=model.ratios.length===1;
  const rate=model.creditRates[resolution],cost=duration*rate;
  summary.textContent=model.name+" · "+resolution+" · "+duration+"s · "+rate+" credits/s · "+cost+" credits"+(creditBalance===null?" · Balance unavailable":creditBalance<cost?" · Not enough credits":" · "+(creditBalance-cost)+" credits left after generation");
  generateButton.disabled=previewBusy||!planValid||!confirmRefs.checked||!Number.isSafeInteger(cost)||creditBalance===null||creditBalance<cost;generateButton.textContent="Generate video — "+cost+" credits";
 }
 for(const m of models){
  const b=node("button",null,"model-option");b.type="button";b.dataset.model=m.id;b.onclick=()=>{model=m;resolution=m.resolution;refresh()};
  const top=node("div",null,"model-card-top");top.append(node("span",m.tier,"model-tier"),node("span",null,"model-selection-dot"));
  const heading=node("div",null,"model-card-name");heading.append(node("strong",m.name));if(m.recommended)heading.append(node("span","Recommended","model-recommended-badge"));
  const meta=node("div",null,"model-card-meta");meta.append(node("span",m.audio?"Audio supported":"Silent video"),node("span",m.mode==="first_frame"?"Image to video":m.referenceLimit+" reference slots"));
  b.append(top,heading,node("p",m.description,"model-card-description"),meta,node("span","From "+Math.min(...Object.values(m.creditRates))+" credits / sec","model-card-rate"));list.append(b)
 }
 const dl=node("label","Duration");dl.append(durationSelect);const rl=node("label","Aspect ratio");rl.append(ratioSelect);const resl=node("label","Resolution");resl.append(resolutionSelect);const al=node("label","Generate audio");al.append(audioSelect);
 durationSelect.onchange=()=>{duration=Number(durationSelect.value);refresh()};ratioSelect.onchange=()=>{ratio=ratioSelect.value;refresh()};resolutionSelect.onchange=()=>{resolution=resolutionSelect.value;refresh()};audioSelect.onchange=()=>{audio=audioSelect.value==="true";refresh()};
 if(!initial&&purpose==="showcase"&&model.ratios.includes("1:1"))ratio="1:1";
 confirmRefs.addEventListener("change",()=>{const cost=model.creditRates[resolution]*duration;generateButton.disabled=previewBusy||!planValid||!confirmRefs.checked||creditBalance===null||creditBalance<cost});
 const config=node("div",null,"settings-row");config.append(dl,rl,resl,al);
 if(reuse)panel.append(node("p",reuse.previewId?"Reusing your saved image. Review the reference selection and confirm before generating.":"Reusing your saved video concept. Choose new settings and generate a new video."),button("Back to My Creations",history,"secondary"));
 panel.append(node("h3",selection.concepts[i].title),...(selection.concepts[i].customPrompt?[node("p",selection.concepts[i].customPrompt)]:[]),node("p","Choose your generation model"),list,config,previewArea,refsPanel,summary,generateButton,button("Back to concepts",()=>{const c=++epoch;if(selection?.concepts?.[0]?.customPrompt)choosePurpose(chosen);else renderConceptCards(c)},"secondary"));$("concepts").replaceChildren(panel);refresh();mountPreview(previewArea,selection.id,i,current,{preferredPreviewId:reuse?.previewId||null,onBusy:async busy=>{previewBusy=busy;if(busy){generateButton.disabled=true;return}await refreshCredits();if(current===epoch&&!previewBusy){const cost=model.creditRates[resolution]*duration;summary.textContent=model.name+" · "+resolution+" · "+duration+"s · "+cost+" credits · "+(creditBalance===null?"Balance unavailable":creditBalance+" credits available");generateButton.disabled=!planValid||!confirmRefs.checked||creditBalance===null||creditBalance<cost}},onSelect:value=>{selectedPreview=value;refresh()},getTargets:()=>originalReferences(selection.product,model,purpose,removedProductIndices).map(e=>({value:e.role==="creator"?"creator":String(e.index),label:referenceLabel(e)})),hasSpace:()=>originalReferences(selection.product,model,purpose,removedProductIndices).length<referenceCapacity(model)});
 }catch(e){if(current===epoch){notice(e.message,true);$("concepts").replaceChildren(button("Try again",()=>chooseSettings(i,reuse),"secondary"))}}
}
async function generate(i,config){
 if(!selection)return;
 if(!config.confirmedFinalReferences?.length||!config.referencesConfirmed)return;
 if(creditBalance===null||creditBalance<config.expectedCredits){notice("Not enough credits or balance unavailable.",true);return}
 // The visible generation button and required reference confirmation already authorize the stated credit cost.
 const current=++epoch;const id=selection.id;jobKey=crypto.randomUUID();show("videoSection");notice();
 $("videoResult").replaceChildren(loading("Preparing the production prompt and submitting your video…"));
 try{const job=await api("jobs",{conceptSetId:id,conceptIndex:i,idempotencyKey:jobKey,...config});await refreshCredits();if(current===epoch)await poll(job.id,current)}
 catch(e){await refreshCredits();if(current===epoch){notice(e.message,true);$("videoResult").replaceChildren(node("p","Check My creations for the request before creating another video."))}}
}
function qualityPanel(job){
 const panel=node("section",null,"tile");panel.style.cssText="padding:12px;margin:8px 0;display:grid;gap:6px";
 const title=node("strong","AI Quality Score"),body=node("div","Checking visual quality…");panel.append(title,body);
 let attempts=0;
 async function refresh(){
  try{
   const {state,review}=await api("jobs/"+job.id+"/quality");
   if(!panel.isConnected)return;
   if(state==="pending"||state==="checking"){
    body.replaceChildren(node("small",state==="pending"?"Quality review queued…":"AI is reviewing sampled frames…"));
    if(++attempts<90)setTimeout(refresh,6000);else body.textContent="Quality review pending. Reopen My creations to see the result.";return;
   }
   if(state==="not_checked"){panel.hidden=true;return}
   if(state!=="complete"||!review){body.textContent="Quality review unavailable. Your video is ready to use.";return}
   const score=review.score;
   if(Number.isInteger(score)&&score>=0&&score<=100){
    const line=node("strong",score+"/100 — "+(score>=90?"Excellent":score>=75?"Good":score>=60?"Fair":"Needs review"));line.style.fontSize="18px";
    const meter=node("progress");meter.max=100;meter.value=score;meter.style.width="100%";
    body.replaceChildren(line,meter);
   }else body.replaceChildren(node("p","Insufficient visible product detail for an overall score."));
   const names={product:"Product fidelity",packaging:"Logo & packaging",naturalness:"Face & hands",visual:"Visual quality"};
   const details=node("details");details.append(node("summary","Quality breakdown"));
   for(const [key,label] of Object.entries(names))details.append(node("p",label+": "+(Number.isInteger(review.criteria?.[key])?review.criteria[key]+"/100":"Not assessable")));
   if(review.summary)details.append(node("p",review.summary));
   for(const issue of review.issues||[])details.append(node("p","Possible issue: "+issue));
   body.append(details,node("small","AI estimate from "+review.frameCount+" sampled frames; not a guarantee. Audio and motion are not assessed."));
  }catch{
   if(!panel.isConnected)return;
   if(++attempts<3)setTimeout(refresh,6000);else body.textContent="Quality review unavailable. Your video is ready to use.";
  }
 }
 setTimeout(refresh,0);return panel;
}
function reuseButton(kind,id,card){
 const b=button(kind==="image"?"Create video from image":"Create another video",async()=>{
  if(b.disabled)return;b.disabled=true;const current=epoch;notice();
  try{
   const r=await api("creations/reuse",{kind,id});if(current!==epoch||!card.isConnected)return;
   clearTimeout(historyTimer);$("history").hidden=true;$("studio").hidden=false;$("creatorsPage").hidden=true;
   chosen=r.product;purpose=r.purpose;selection=r;jobKey=null;show("conceptSection");$("chosen").textContent=chosen.title;
   await chooseSettings(r.conceptIndex,{previewId:r.previewId,videoSettings:r.videoSettings});
  }catch(e){if(current===epoch)notice(e.message,true)}
  finally{b.disabled=false}
 },"secondary");return b;
}
function placementHelp(action,diagram,title){
 const group=node("span",null,"placement-action");
 const trigger=node("button","!","placement-help");
 const popup=node("div",null,"placement-popover");
 popup.id="placement-"+crypto.randomUUID();
 popup.setAttribute("popover","auto");
 popup.setAttribute("role","tooltip");
 popup.append(diagram);
 trigger.type="button";
 trigger.setAttribute("aria-label",title+" placement preview");
 trigger.setAttribute("aria-describedby",popup.id);
 group.append(action,trigger,popup);

 let pinned=false, timer;
 function open(){
  clearTimeout(timer);
  if(!popup.matches(":popover-open"))popup.showPopover();
  const anchor=trigger.getBoundingClientRect();
  const panel=popup.getBoundingClientRect();
  const left=Math.max(8,Math.min(innerWidth-panel.width-8,anchor.left+anchor.width/2-panel.width/2));
  const top=anchor.bottom+panel.height+8<=innerHeight?anchor.bottom+4:Math.max(8,anchor.top-panel.height-4);
  popup.style.left=left+"px";
  popup.style.top=top+"px";
 }
 function scheduleClose(){
  clearTimeout(timer);
  timer=setTimeout(()=>{if(!pinned&&!trigger.matches(":focus-visible")&&!popup.matches(":hover"))popup.hidePopover()},140);
 }
 trigger.onpointerenter=e=>{if(e.pointerType!=="touch")open()};
 trigger.onpointerleave=scheduleClose;
 trigger.onfocus=()=>{if(trigger.matches(":focus-visible"))open()};
 trigger.onblur=scheduleClose;
 trigger.onclick=()=>{if(pinned&&popup.matches(":popover-open")){pinned=false;popup.hidePopover()}else{open();pinned=true}};
 popup.onpointerenter=()=>clearTimeout(timer);
 popup.onpointerleave=scheduleClose;
 popup.addEventListener("toggle",e=>{if(e.newState==="closed")pinned=false});
 return group;
}
async function downloadVideo(job,b,status){
 if(b.disabled)return;
 b.disabled=true;b.textContent="Preparing download…";status.textContent="Preparing your MP4. Free downloads include a CreatorVex watermark.";
 try{
  for(let i=0;i<30&&!window.shopify?.idToken;i++)await new Promise(r=>setTimeout(r,200));
  if(!window.shopify?.idToken)throw Error("Shopify App Bridge could not initialize. Reopen the app from Shopify Admin.");
  const r=await fetch("/api/jobs/"+encodeURIComponent(job.id)+"/download",{headers:{Authorization:"Bearer "+await window.shopify.idToken()}});
  if(!r.ok){const data=await r.json().catch(()=>({}));throw Error(data.error||"Video download failed. Try again.");}
  const blob=await r.blob();if(!blob.size)throw Error("Video download is empty.");
  const url=URL.createObjectURL(blob),a=node("a");a.href=url;a.download="creatorvex-"+job.id+".mp4";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);status.textContent="Download ready.";
 }catch(e){status.textContent=e.message;}finally{b.disabled=false;b.textContent="Download video";}
}
function videoCard(job){
 const card=node("div",null,"tile");card.append(node("h3",job.concept_title||"Product video"),node("small",job.product_title||""),node("span",job.status.replaceAll("_"," "),"pill"));
 if(job.video_url){const v=node("video");v.src=job.video_url;v.controls=true;v.setAttribute("controlslist","nodownload");v.playsInline=true;v.preload="metadata";card.append(v);if(job.status==="completed"){const status=node("p");status.setAttribute("role","status");const download=button("Download video",()=>downloadVideo(job,download,status),"secondary");card.append(download,status)}}
 if(job.model_id)card.append(node("small",modelLabel(job.model_id)+" · "+job.duration+"s · "+job.resolution+" · "+job.aspect_ratio));
 if(job.error)card.append(node("p",job.error));
 if(job.model_id==="recreate")jobPrompt(card,job,api,openPlans);
 if(job.status==="completed"&&job.video_url){
 recreateCommunity(card,job,api);
 card.append(qualityPanel(job));
 const info=node("p",job.publish_status==="published"?"Added to product gallery":job.publish_error||"");
 const actions=node("div");actions.style.cssText="display:flex;flex-wrap:wrap;gap:8px";
 const gallery=button(job.publish_status==="published"?"Remove from product gallery":"Add to product page",()=>job.publish_status==="published"?removeVideoGallery(job,gallery,info):publish(job,gallery,info));
 gallery.disabled=["unknown","uploading","linking"].includes(job.publish_status);
 let showcaseAdded=false,showcaseRevision=0;
 const showcase=button("Add to Showcase",async()=>{
  if(showcase.disabled)return;
  if(!showcaseAdded){await openShowcase(job,card);return}
  const panel=card.querySelector(".cvx-showcase-settings");
  if(panel?.removeShowcase){await panel.removeShowcase();return}
  showcase.disabled=true;info.textContent="Removing video from showcase…";
  try{const result=await card.removeShowcase();info.textContent="Video removed from showcase. "+result.count+" media item(s).";toast("Video removed from showcase")}
  catch(e){info.textContent=e.message;toast(e.message,true)}
  finally{showcase.disabled=false}
 },"secondary");
 card.setShowcaseAdded=(added,busy=false)=>{showcaseRevision++;showcaseAdded=!!added;showcase.textContent=busy?"Updating showcase…":showcaseAdded?"Remove from showcase":"Add to Showcase";showcase.disabled=busy};
 card.removeShowcase=async()=>{
  card.setShowcaseAdded(true,true);
  try{const result=await api("jobs/"+job.id+"/showcase",{action:"remove"});showcasePublisher.clear(job.id);card.setShowcaseAdded(result.added);return result}
  catch(e){card.setShowcaseAdded(true);throw e}
 };
 const task=showcasePublisher.get(job.id);
 if(task?.running){card.setShowcaseAdded(false,true);task.promise.then(()=>card.setShowcaseAdded(!!task.result))}
 else if(job.publish_status!=="not_published"||task?.result){
  const revision=showcaseRevision;showcase.disabled=true;
  api("jobs/"+job.id+"/showcase").then(state=>{if(revision===showcaseRevision)card.setShowcaseAdded(state.added)}).catch(e=>{if(revision===showcaseRevision){showcase.disabled=false;info.textContent=e.message}});
 }
 if(job.model_id!=="recreate")actions.append(reuseButton("video",job.id,card));card.append(info,actions);
 for(const mode of ["gallery","showcase"]){
  const tile=node("div",null,"publish-placement-tile");const label=node("strong",mode==="gallery"?"Product gallery":"Video Showcase");
  const mock=node("div",null,"publish-placement-page"),media=node("div",null,"publish-placement-media"),details=node("div",null,"publish-placement-details");
  media.append(node("small","Product media"));
  const image=node("div",mode==="gallery"?"Video":"Product image",mode==="gallery"?"publish-placement-video publish-placement-main":"publish-placement-photo publish-placement-main");
  media.append(image);
  const strip=node("div",null,"publish-placement-strip");
  if(mode==="gallery"){strip.append(node("div","Image","publish-placement-photo"),node("div","Image","publish-placement-photo"),node("div","▶","publish-placement-video"));media.append(strip)}
  else{strip.append(node("div","Image","publish-placement-photo"),node("div","Image","publish-placement-photo"));media.append(strip);const showcase=node("div",null,"publish-placement-showcase");showcase.append(node("small","Showcase"),node("div","▶ Video","publish-placement-video"));media.append(showcase)}
  details.append(node("small","Product info"),node("div",null,"publish-placement-line"),node("div",null,"publish-placement-line short"),node("div","Buy buttons","publish-placement-buy"));
  mock.append(media,details);tile.append(label,mock,node("small",mode==="gallery"?"Video inside the native product media gallery.":"Separate showcase in the product media area (theme-dependent)."));
  actions.append(placementHelp(mode==="gallery"?gallery:showcase,tile,label.textContent));
 }
 }
 return card
}
const showcasePublisher=createShowcasePublisher({request:(id,layout)=>api("jobs/"+id+"/publish",{destination:"showcase",layout})});
async function openShowcase(job,card){
 const existing=card.querySelector(".cvx-showcase-settings");if(existing){existing.cleanupShowcase?.();existing.remove();return}
 const panel=node("section",null,"cvx-showcase-settings");panel.append(loading("Loading product showcase…"));card.append(panel);
 try{
  const completedBeforeRead=showcasePublisher.get(job.id)?.result;
  const state=await api("jobs/"+job.id+"/showcase");
  if(!panel.isConnected)return;
  card.setShowcaseAdded?.(state.added,!!showcasePublisher.get(job.id)?.running);
  const info=node("p",(state.added?"Video is added to showcase. ":"")+state.count+" media item(s) in this product's showcase.");info.setAttribute("role","status");info.setAttribute("aria-live","polite");
  const help=node("p","Change your store-wide layout in Settings. Review AI product accuracy before publishing. Removing a video from Showcase does not delete its Shopify file or original product gallery media.");
  if(!state.billing?.pro){
   panel.replaceChildren(node("p",state.billing?.available?"CreatorVex Pro unlocks Carousel, Grid, Featured and Stories on your product pages. $14.99/month through Shopify.":"Shopify billing verification is unavailable."),button("View plans",openPlans,"secondary"),info);
   if(state.added){const remove=button("Remove from showcase",async()=>{if(remove.disabled)return;remove.disabled=true;info.textContent="Removing video from showcase…";try{const result=await card.removeShowcase();info.textContent="Removed. "+result.count+" media item(s) in this product's showcase.";remove.hidden=true}catch(e){info.textContent=e.message;remove.disabled=false}},"secondary");panel.removeShowcase=()=>{if(!remove.hidden&&!remove.disabled)return remove.click()};panel.append(remove)}
   return;
  }
  let layout=state.layout;
  if(!state.count){try{layout=(await api("showcase-settings")).layout||layout}catch{ /* The product's valid default layout remains usable. */ }}
  if(!panel.isConnected)return;
  let removing=false;
  const add=button("Add video to showcase",()=>{
   if(add.disabled||removing||state.added)return;
   // This explicit action publishes only to the separate showcase. No browser confirm dialog.
   const task=showcasePublisher.start(job.id,layout);
   card.setShowcaseAdded?.(false,true);
   task.promise.then(()=>{card.setShowcaseAdded?.(!!task.result);if(task.result)job.publish_status=job.publish_status==="published"?"published":"ready"});
  });
  const remove=button("Remove from showcase",async()=>{
   if(remove.disabled||removing||!state.added)return;
   removing=true;add.disabled=true;remove.disabled=true;info.textContent="Removing video from showcase…";
   try{const result=await card.removeShowcase();state.added=result.added;state.count=result.count;info.textContent="Removed. "+state.count+" media item(s) in this product's showcase."}
   catch(e){info.textContent=e.message;toast(e.message,true)}
   finally{removing=false;add.hidden=state.added;add.disabled=state.added;remove.disabled=!state.added}
  },"secondary");
  panel.removeShowcase=()=>{if(!remove.disabled)return remove.click()};
  function renderTask(task){
   if(!panel.isConnected||removing)return;
   card.setShowcaseAdded?.(task?.result?true:state.added,!!task?.running);
   if(task?.running){info.textContent=task.message;add.textContent="Adding video…";add.disabled=true;remove.disabled=true;return}
   if(task?.result){state.added=true;state.count=task.result.count;info.textContent="Video added to showcase. "+state.count+" media item(s) in this product's showcase. Save the app block in the Theme Editor to display it on your storefront."}
   else if(task?.error&&!state.added)info.textContent=task.error;
   add.textContent=state.publishStatus==="processing"?"Resume adding video":"Add video to showcase";
   add.hidden=state.added;add.disabled=state.added;remove.disabled=!state.added;
  }
  const setup=node("section",null,"cvx-showcase-setup");
  const link=node("a","Activate in Theme Editor ↗");link.href="shopify://admin/themes/current/editor?template=product&addAppBlockId=311d39d765aacf944345ba6a06e589db/video-showcase&target=mainSection";link.target="_blank";link.rel="noopener noreferrer";
  setup.append(node("h3","Set up your Video Showcase"),node("p","1. CreatorVex installed"),node("p","2. Activate the Video Showcase block in your product template."),link,node("p","In the editor, select the product template, add CreatorVex Video Showcase under Apps if needed, position it in the product media area where your theme supports it, and click Save. Repeat for other product templates. This is an app block, not an app embed."),node("p","3. Publish your video below."));
  panel.replaceChildren(node("h3","Video Showcase"),setup,help,info,add,remove);
  const task=showcasePublisher.get(job.id);
  // If publishing finished during this GET, retain the newly verified result rather than the earlier count.
  if(task?.result&&!state.added&&task.result===completedBeforeRead)showcasePublisher.clear(job.id);
  if(!state.added&&state.publishError)info.textContent=state.publishError;
  else if(!state.added&&state.publishStatus==="processing")info.textContent="Your Shopify video is processing. Resume adding it to the showcase below.";
  panel.cleanupShowcase=showcasePublisher.watch(job.id,renderTask);
  renderTask(showcasePublisher.get(job.id));
 }catch(e){if(panel.isConnected)panel.replaceChildren(node("p",e.message),button("Retry showcase",()=>{panel.remove();openShowcase(job,card)},"secondary"))}
}
async function removeVideoGallery(job,b,info){
 if(b.disabled)return;
 b.disabled=true;info.textContent="Removing video from product gallery…";
 try{const result=await api("jobs/"+job.id+"/gallery/remove",{});if(result.status!=="ready")throw Error("Shopify did not confirm removal.");job.publish_status="ready";b.textContent="Add to product page";info.textContent="Video removed from product gallery.";toast("Video removed from product gallery")}
 catch(e){info.textContent=e.message;toast(e.message,true)}
 finally{b.disabled=false}
}
async function publish(job,b,info){
 if(b.disabled)return;
 b.disabled=true;const current=epoch;
 try{
  for(let i=0;i<30&&current===epoch;i++){
   info.textContent="Uploading or processing on Shopify…";
   const r=await api("jobs/"+job.id+"/publish",{});
   if(current!==epoch)return;
   if(r.status==="published"){
     job.publish_status="published";
     info.textContent="Video added to product gallery.";b.textContent="Remove from product gallery";b.disabled=false;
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
   else{$("videoResult").replaceChildren(videoCard(job));if(job.status==="completed")toast("Your video is ready");else if(["failed","nsfw","canceled"].includes(job.status))toast(job.error||"Video generation failed",true);await refreshCredits();return}
  }catch(e){if(current!==epoch)return;notice("Connection interrupted. Retrying status…",true)}
  await new Promise(r=>setTimeout(r,5000));
 }
}
function libraryPager(root,page,hasNext,onPage){
 const previous=button("Previous",()=>onPage(page-1),"secondary"),next=button("Next",()=>onPage(page+1),"secondary");previous.disabled=page<=1;next.disabled=!hasNext;root.replaceChildren(previous,node("span","Page "+page),next);
}
async function history(){
 const current=++epoch;clearTimeout(historyTimer);notice();$("publicLibraryPage").hidden=true;$("studio").hidden=true;$("history").hidden=false;
 let product=null,tab="videos",directoryPage=1,query="",revision=0;
 const directory=$("creationDirectory"),detail=$("creationDetail"),productsRoot=$("creationProducts");
 const alive=rev=>current===epoch&&rev===revision;
 async function list(page=1){
  const rev=++revision;clearTimeout(historyTimer);product=null;directory.hidden=false;detail.hidden=true;$("jobs").replaceChildren();$("savedPreviews").replaceChildren();directoryPage=page;
  productsRoot.replaceChildren(loading("Loading products…"));$("creationProductPager").replaceChildren();
  try{const r=await api("creation-products?"+new URLSearchParams({page:String(page),q:query}));if(!alive(rev))return;productsRoot.replaceChildren();
   for(const p of r.products){const card=node("button",null,"library-product");card.type="button";const art=node("div",null,"library-product-photo");if(p.image){const img=node("img");img.src=p.image;img.alt="";img.loading="lazy";img.onerror=()=>img.remove();art.append(img)}else art.append(node("span","Product"));const meta=node("div");meta.append(node("strong",p.title||"Product"),node("small",p.videos+" video"+(p.videos===1?"":"s")+" · "+p.images+" image"+(p.images===1?"":"s")));card.append(art,meta,node("span","›","library-arrow"));card.onclick=()=>select(p);productsRoot.append(card)}
   if(!r.products.length)productsRoot.append(node("p",query?"No products match your search.":"No creations yet. Create a video or scene preview in Studio."));
   libraryPager($("creationProductPager"),r.page,r.hasNext,list);
  }catch(e){if(alive(rev))productsRoot.replaceChildren(node("p",e.message),button("Retry",()=>list(page),"secondary"))}
 }
 function select(p){
  product=p;directory.hidden=true;detail.hidden=false;
  const title=node("div");title.append(node("h3",p.title||"Product"),node("small",p.videos+" videos · "+p.images+" saved images"));
  $("creationSelected").replaceChildren(button("All products",()=>list(directoryPage),"secondary"),title);
  showTab(p.videos?"videos":"images");
 }
 function showTab(value){
  if(!product)return;tab=value;$("creationVideosTab").setAttribute("aria-pressed",String(tab==="videos"));$("creationImagesTab").setAttribute("aria-pressed",String(tab==="images"));
  $("creationVideos").hidden=tab!=="videos";$("creationImages").hidden=tab!=="images";loadPage(1)
 }
 async function loadPage(page){
  const rev=++revision,p=product,kind=tab;clearTimeout(historyTimer);
  const root=$(kind==="videos"?"jobs":"savedPreviews"),pager=$(kind==="videos"?"videoPager":"imagePager");$("jobs").replaceChildren();$("savedPreviews").replaceChildren();root.replaceChildren(loading("Loading creations…"));pager.replaceChildren();
  try{
   const r=await api((kind==="videos"?"jobs":"saved-previews")+"?"+new URLSearchParams({page:String(page),productId:p.product_id}));if(!alive(rev))return;
   const rows=kind==="videos"?r.jobs:r.previews;
   if(kind==="images"){renderSavedPreviewCards(root,rows);if(!rows.length)root.append(node("p","No saved images for this product."))}
   else{
    const cards=new Map(),pending=new Map();root.replaceChildren();for(const j of rows){const card=videoCard(j);cards.set(j.id,card);root.append(card);if(active.has(j.status))pending.set(j.id,j)}
    if(!rows.length)root.append(node("p","No videos for this product."));
    async function pollVisible(){
     if(!alive(rev)||!pending.size)return;
     // Poll only visible-page unfinished jobs, at most three per tick.
     const batch=[...pending.values()].slice(0,3);for(const j of batch){pending.delete(j.id);pending.set(j.id,j)}
     const results=await Promise.allSettled(batch.map(j=>api("jobs/"+j.id)));if(!alive(rev))return;
     for(let i=0;i<results.length;i++){const result=results[i];if(result.status!=="fulfilled")continue;const j=batch[i],updated={...j,...result.value};if(updated.status!==j.status||updated.video_url!==j.video_url||updated.error!==j.error){const replacement=videoCard(updated);cards.get(j.id)?.replaceWith(replacement);cards.set(j.id,replacement)}if(active.has(updated.status))pending.set(j.id,updated);else{pending.delete(j.id);void refreshCredits()}}
     if(pending.size)historyTimer=setTimeout(pollVisible,10000);
    }
    if(pending.size)void pollVisible()
   }
   libraryPager(pager,r.page,r.hasNext,loadPage);
  }catch(e){if(alive(rev))root.replaceChildren(node("p",e.message),button("Retry",()=>loadPage(page),"secondary"))}
 }
 $("creationSearchForm").onsubmit=e=>{e.preventDefault();query=$("creationSearch").value.trim();list(1)};$("creationSearch").value="";
 $("creationVideosTab").onclick=()=>showTab("videos");$("creationImagesTab").onclick=()=>showTab("images");
 await list()
}
function studio(){++epoch;clearTimeout(historyTimer);libraryReference=null;$("libraryProductSelection").style.display="none";$("publicLibraryPage").hidden=true;$("publicLibraryContent").replaceChildren();$("history").hidden=true;$("studio").hidden=false;$("creatorsPage").hidden=true;show("productsSection");notice();products()}
$("searchForm").addEventListener("submit",e=>{e.preventDefault();search=$("search").value.trim();products()});
$("plansBtn").onclick=openPlans;$("upgradePlan").onclick=()=>startCheckout("pro");$("buyCredits").onclick=()=>startCheckout("credits");$("buyQuantity").oninput=()=>resetPromo("credits");for(const [kind,id] of [["pro","applyProPromo"],["credits","applyCreditsPromo"]]){$(id).onclick=()=>checkPromo(kind).catch(()=>{});promoFields(kind)[0].oninput=()=>resetPromo(kind)};$("cancelPlan").onclick=cancelPro;$("closePlans").onclick=()=>{$("plans").hidden=true};$("more").onclick=()=>products(true);$("back").onclick=studio;$("newBtn").onclick=studio;$("historyBtn").onclick=history;$("studioBtn").onclick=studio;api("models").then(r=>{models=r.models}).catch(()=>{});refreshCredits();products();

const showcaseLabels={carousel:"Swipe carousel",grid:"Video grid",featured:"Featured video + clips",stories:"Story circles"};
const showcaseDemo=[{poster:"/static/cvx-product.svg",title:"Product detail"},{poster:"/static/cvx-scene.svg",title:"Lifestyle creative"},{poster:"/static/cvx-product.svg",title:"Product hero"}];
let showcaseMedia={source:"demo",clips:showcaseDemo},showcaseRevision=0,showcaseDevice="desktop",showcaseChoices=[];
function stopShowcasePreview(){for(const s of $("settingsPreview").querySelectorAll(".cvx-showcase"))s.cleanupPreview?.();for(const v of $("settingsPreview").querySelectorAll("video")){v.pause();v.removeAttribute("src");v.load()}const d=$("settingsPreview").querySelector("dialog");if(d?.open)d.close()}
function showcaseState(){return {layout:$("showcaseLayout").value||"carousel",size:$("showcaseSize").value||"compact",heading:$("showcaseHeading").value||"See it in action",autoplay:$("showcaseAutoplay").checked,loop:$("showcaseLoop").checked}}
function buildShowcasePreview(state,clips,{mini=false}={}){
 const root=node("section",null,"cvx-showcase");root.dataset.layout=state.layout;root.dataset.size=state.size;
 const track=node("div",null,"cvx-track");track.setAttribute("role","list");
 const heading=node("h3",state.heading,"cvx-heading");if(!mini)root.append(heading);root.append(track);
 let dialog,player,still,previous,next,activeIndex=0,opener;const previews=new Map(),visible=new Set();
 const items=clips.map((clip,i)=>{
  const item=node("div",null,"cvx-item");item.setAttribute("role","listitem");
  const thumb=node(mini?"div":"button",null,"cvx-preview");if(!mini){thumb.type="button";thumb.setAttribute("aria-label",(clip.type==="image"?"View image ":"Play video ")+(i+1)+": "+clip.title);if(clip.type==="image")thumb.dataset.image=clip.url}
  if(clip.poster){const img=node("img");img.src=clip.poster;img.alt="";img.loading="lazy";img.addEventListener("error",()=>{img.remove();if(!mini&&clip.url&&clip.type!=="image"&&!thumb.querySelector("video")){const v=node("video",null,"cvx-inline-preview");v.muted=true;v.playsInline=true;v.preload="metadata";v.src=clip.url;thumb.prepend(v)}},{once:true});thumb.append(img)}
  if(!mini&&clip.url&&clip.type!=="image"&&(state.autoplay||!clip.poster)){
   const v=node("video",null,"cvx-inline-preview");v.muted=true;v.defaultMuted=true;v.playsInline=true;v.preload="metadata";v.loop=!!state.loop;v.setAttribute("aria-hidden","true");thumb.prepend(v);
   if(state.autoplay&&!matchMedia("(prefers-reduced-motion: reduce)").matches){v.preload="none";v.style.visibility="hidden";v.addEventListener("loadeddata",()=>{v.style.visibility="visible"});previews.set(thumb,{v,url:clip.url})}else if(!clip.poster){v.src=clip.url}
   v.addEventListener("error",()=>v.remove(),{once:true});
  }
  if(!mini){thumb.disabled=!clip.url;thumb.addEventListener("click",()=>{opener=thumb;play(i)})}
  item.append(thumb);track.append(item);return thumb;
 });
 if(mini)return root;
 const nav=node("div",null,"cvx-nav");const prevScroll=node("button","‹"),nextScroll=node("button","›");prevScroll.type=nextScroll.type="button";prevScroll.setAttribute("aria-label","Previous videos");nextScroll.setAttribute("aria-label","Next videos");nav.append(prevScroll,nextScroll);root.append(nav);
 const sync=()=>{nav.hidden=!["carousel","stories"].includes(state.layout)||track.scrollWidth<=track.clientWidth+2;prevScroll.disabled=track.scrollLeft<=1;nextScroll.disabled=track.scrollLeft+track.clientWidth>=track.scrollWidth-2};
 const scroll=dir=>track.scrollBy({left:dir*Math.max(100,track.clientWidth*.8),behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
 prevScroll.onclick=()=>scroll(-1);nextScroll.onclick=()=>scroll(1);track.addEventListener("scroll",sync,{passive:true});requestAnimationFrame(sync);if(typeof ResizeObserver!=="undefined"){const observer=new ResizeObserver(()=>{if(!root.isConnected){observer.disconnect();return}sync()});observer.observe(track)}
 dialog=node("dialog",null,"cvx-dialog");dialog.setAttribute("aria-label","Video preview");const close=node("button","×","cvx-close");close.type="button";close.setAttribute("aria-label","Close video");close.onclick=()=>dialog.close();player=node("video");player.controls=true;player.playsInline=true;player.preload="none";const controls=node("div",null,"cvx-dialog-nav");previous=node("button","Previous");next=node("button","Next");previous.type=next.type="button";previous.onclick=()=>play(activeIndex-1);next.onclick=()=>play(activeIndex+1);controls.append(previous,next);still=node("img",null,"cvx-dialog-image");still.hidden=true;dialog.append(close,player,still,controls);root.append(dialog);
 function syncInline(){for(const [thumb,{v,url}] of previews){if(root.isConnected&&visible.has(thumb)&&!dialog.open&&!document.hidden){if(!v.getAttribute("src"))v.src=url;if(v.paused&&(!v.ended||v.loop))v.play().catch(()=>{})}else v.pause()}}
 if(previews.size&&typeof IntersectionObserver!=="undefined"){
  const observer=new IntersectionObserver(entries=>{if(!root.isConnected){observer.disconnect();return}for(const e of entries){if(e.isIntersecting&&e.intersectionRatio>=.6)visible.add(e.target);else visible.delete(e.target)}syncInline()},{threshold:[0,.6]});
  for(const thumb of previews.keys())observer.observe(thumb);
  document.addEventListener("visibilitychange",syncInline);
  root.cleanupPreview=()=>{observer.disconnect();document.removeEventListener("visibilitychange",syncInline)};
 }
 function play(i){const clip=clips[i];if(!clip?.url)return;activeIndex=i;player.pause();player.removeAttribute("src");player.load();player.hidden=clip.type==="image";still.hidden=!player.hidden;if(player.hidden){still.src=clip.url;still.alt=clip.title||"Product image"}else{still.removeAttribute("src");player.src=clip.url;player.setAttribute("aria-label",clip.title||"Product video")}previous.disabled=i===0||!clips[i-1]?.url;next.disabled=i===clips.length-1||!clips[i+1]?.url;if(!dialog.open)dialog.showModal();syncInline();if(!player.hidden)player.play().catch(()=>{})}
 dialog.addEventListener("close",()=>{player.pause();player.removeAttribute("src");player.load();if(opener?.isConnected)opener.focus();still.removeAttribute("src");syncInline()});
 return root;
}
function syncShowcaseChoices(){for(const [value,tile] of showcaseChoices)tile.setAttribute("aria-pressed",String($("showcaseLayout").value===value))}
function mountLayoutChoices(){
 const previews=node("div",null,"showcase-layout-grid");showcaseChoices=[];
 for(const [value,label] of Object.entries(showcaseLabels)){
  const tile=node("button",null,"showcase-layout-choice");tile.type="button";
  const title=node("strong",label);const mock=node("div",null,"showcase-choice-art");mock.append(buildShowcasePreview({layout:value,size:"compact",heading:""},showcaseDemo,{mini:true}));
  tile.append(title,mock);tile.onclick=()=>{$("showcaseLayout").value=value;renderSettingsPreview()};showcaseChoices.push([value,tile]);previews.append(tile);
 }$("layoutChoices").replaceChildren(previews);syncShowcaseChoices()
}
function renderSettingsPreview(){
 const root=$("settingsPreview"),state=showcaseState();stopShowcasePreview();syncShowcaseChoices();
 const toolbar=node("div",null,"showcase-preview-toolbar");const copy=node("div");copy.append(node("strong","Live storefront layout"),node("small",showcaseMedia.source==="published"?"Published showcase · "+showcaseMedia.productTitle:showcaseMedia.source==="creations"?"Using your recent creations · illustrative grouping":showcaseMedia.source==="loading"?"Loading your videos…":"Sample artwork · publish videos to see your own media"));
 const devices=node("div",null,"showcase-device-switch");for(const [value,label] of [["desktop","Desktop"],["mobile","Mobile"]]){const btn=node("button",label);btn.type="button";btn.setAttribute("aria-pressed",String(showcaseDevice===value));btn.onclick=()=>{showcaseDevice=value;renderSettingsPreview()};devices.append(btn)}toolbar.append(copy,devices);
 const stage=node("div",null,"showcase-stage"),frame=node("div",null,"showcase-product-frame "+showcaseDevice);
 const eyebrow=node("div","PRODUCT PAGE PREVIEW","showcase-preview-eyebrow");const content=buildShowcasePreview(state,showcaseMedia.clips.length?showcaseMedia.clips:showcaseDemo);const mock=node("div",null,"preview-product-columns"),media=node("div",null,"preview-product-media"),photo=node("img");photo.src=showcaseMedia.productImage||"/static/cvx-product.svg";photo.alt="Product gallery photo";media.append(node("small","PRODUCT MEDIA"),photo,content);const details=node("div",null,"preview-product-details");details.append(node("small","PRODUCT INFORMATION"),node("h3",showcaseMedia.productTitle||"Example product"),node("p","Product details"),node("div","Add to cart","preview-buy-button"));mock.append(media,details);frame.append(eyebrow,mock);stage.append(frame);
 const note=node("p",showcaseMedia.source==="published"?"Preview uses your actual published showcase. Theme colors, fonts and product-column width may vary.":"Preview uses the storefront layout rules. Theme styling and actual product videos may vary.","showcase-preview-note");
 root.replaceChildren(toolbar,stage,note);
}
$("settingsBtn").onclick=async()=>{
 const revision=++showcaseRevision;$("displaySettings").hidden=false;$("displaySettings").scrollIntoView({block:"start"});$("saveSettings").disabled=true;$("settingsStatus").textContent="Loading…";
 showcaseMedia={source:"loading",clips:showcaseDemo};renderSettingsPreview();
 try{const s=await api("showcase-settings");if(revision!==showcaseRevision)return;
 $("showcaseLayout").value=s.layout;$("showcaseHeading").value=s.heading;$("showcaseSize").value=s.size;$("showcaseAutoplay").checked=s.autoplay;$("showcaseLoop").checked=s.loop;mountLayoutChoices();renderSettingsPreview();$("settingsStatus").textContent="";$("saveSettings").disabled=false;
 try{const media=await api("showcase-preview");if(revision!==showcaseRevision)return;showcaseMedia=media.clips?.length?media:{source:"demo",clips:showcaseDemo};renderSettingsPreview()}catch{if(revision===showcaseRevision){showcaseMedia={source:"demo",clips:showcaseDemo};renderSettingsPreview()}}
 }catch(e){if(revision===showcaseRevision)$("settingsStatus").textContent=e.message}
};
$("closeSettings").onclick=()=>{showcaseRevision++;stopShowcasePreview();$("displaySettings").hidden=true};
for(const id of ["showcaseLayout","showcaseHeading","showcaseSize","showcaseAutoplay","showcaseLoop"]){const el=$(id);el.addEventListener("change",renderSettingsPreview);if(id==="showcaseHeading")el.addEventListener("input",renderSettingsPreview)}
$("saveSettings").onclick=async()=>{const b=$("saveSettings");b.disabled=true;try{await api("showcase-settings",{layout:$("showcaseLayout").value,heading:$("showcaseHeading").value,size:$("showcaseSize").value,autoplay:$("showcaseAutoplay").checked,loop:$("showcaseLoop").checked});$("settingsStatus").textContent="Saved. Settings apply to your storefront."}catch(e){$("settingsStatus").textContent=e.message}finally{b.disabled=false}};

const requestedPage=location.pathname.slice(1)||new URLSearchParams(location.search).get("page");
const resumedApproval=takeProApproval();
const page=new URLSearchParams(location.search).get("billing")==="return"||(resumedApproval&&(!requestedPage||requestedPage==="studio"))?"billing":requestedPage;
// A restored document (browser Back) should also refresh the current plan; never auto-start checkout.
window.addEventListener("pageshow",event=>{if(event.persisted&&takeProApproval())void openPlans()});
if(["creations","public-library","settings","billing","creators","analytics","admin"].includes(page)){document.querySelector(".hero").hidden=true;$("studio").hidden=true;if(page==="creations")history();if(page==="public-library")openPublicLibrary();if(page==="settings")$("settingsBtn").click();if(page==="billing")openPlans();if(page==="creators")openCreators();if(page==="analytics")openAnalytics();if(page==="admin")openAdmin();}

function creatorField(tag,label,value=""){
 const el=node(tag);el.setAttribute("label",label);el.value=String(value);return el
}
function creatorSelect(label,values){
 const el=creatorField("s-select",label);for(const v of values){const o=node("s-option",v);o.value=v;el.append(o)}el.value=values[0];return el
}
function avatarCard(c,onSelect,refresh){
 const card=node("article",null,"tile creator-card");
 if(c.image_url){const img=node("img");img.src=c.image_url;img.alt=c.name;img.loading="lazy";card.append(img)}
 else if(active.has(c.status)){card.append(loading("Generating your creator…"))}
 card.append(node("h3",c.name));const label=node("s-badge",c.is_default?"Free":"Custom");card.append(label,node("small",c.status.replaceAll("_"," ")));
 if(c.error_message){const err=node("s-banner",c.error_message);err.setAttribute("tone","critical");card.append(err)}
 const actions=node("div",null,"creator-actions");
 const select=button("Select Creator",()=>onSelect(c));select.disabled=c.status!=="completed"||!c.image_url;actions.append(select);
 if(!c.is_default){const del=button("Delete",async()=>{if(!confirm("Delete this personal AI creator?"))return;del.disabled=true;try{await api("creators/"+c.id+"/delete",{});await refresh()}catch(e){notice(e.message,true);del.disabled=false}},"secondary");del.setAttribute("tone","critical");del.disabled=active.has(c.status);actions.append(del)}
 card.append(actions);return card
}
function creatorQuotaText(q){return !q?"Checking creator limit…":q.pro?`${q.used} personal creators · Unlimited with Pro`:`${q.used} / ${q.limit} personal creators used · Free plan`}
function creatorLimitNotice(q){const box=node("div",null,"tile");box.append(node("strong",creatorQuotaText(q)),node("p",q.available===false?"Shopify billing verification is unavailable. Try again later.":"Upgrade to CreatorVex Pro for unlimited personal creators, or delete an unused personal creator."),button("View plans",openPlans,"secondary"));return box}
async function renderCreatorLibrary(root,onSelect){
 clearTimeout(root.creatorTimer);
 let revision=(root.creatorRevision||0)+1;root.creatorRevision=revision;
 if(!root.children.length)root.replaceChildren(loading("Loading AI creators…"));
 async function refresh(){
  clearTimeout(root.creatorTimer);
  if(!root.isConnected||root.creatorRevision!==revision)return;
  try{
   const r=await api("creators");if(!root.isConnected||root.creatorRevision!==revision)return;
   const pending=r.creators.filter(c=>active.has(c.status));
   const checked=await Promise.allSettled(pending.slice(0,4).map(c=>api("creators/"+c.id)));
   if(!root.isConnected||root.creatorRevision!==revision)return;
   const updated=new Map(checked.filter(x=>x.status==="fulfilled").map(x=>[x.value.id,x.value]));
   const creators=r.creators.map(c=>updated.get(c.id)||c);
   const sections=[["Free Creators",true,"Free creators will appear here when the library is populated."],["My Creators",false,"You have no personal creators yet. Create one for 1 credit."]];
   root.replaceChildren(node("p",creatorQuotaText(r.quota)),...(!r.quota?.canCreate?[creatorLimitNotice(r.quota||{used:0,limit:2,available:false})]:[]),...sections.map(([title,isDefault,empty])=>{
    const sec=node("s-section");sec.setAttribute("heading",title);
    const grid=node("div",null,"creator-grid");for(const c of creators.filter(c=>c.is_default===isDefault))grid.append(avatarCard(c,onSelect,refresh));
    if(!grid.children.length)grid.append(node("s-paragraph",empty));sec.append(grid);return sec
   }));
   if(creators.some(c=>active.has(c.status)))root.creatorTimer=setTimeout(refresh,10000);
  }catch(e){if(root.isConnected){root.replaceChildren(node("s-banner",e.message),button("Retry",refresh,"secondary"));root.creatorTimer=setTimeout(refresh,15000)}}
 }
 await refresh();
}
function presetCreatorField(label,choices,{max=100,defaultValue=AUTO,age=false}={}){
 const wrap=node("div",null,"creator-option");
 const select=creatorField("s-select",label);
 const values=[...(age?[]:[[AUTO,"Let AI decide"]]),...choices.map(v=>[String(v),String(v)]),[CUSTOM,"Custom…"]];
 for(const [v,t] of values){const o=node("s-option",t);o.value=v;select.append(o)}
 select.value=String(defaultValue);
 const custom=creatorField(age?"s-number-field":"s-text-field","Custom "+label.toLowerCase());
 if(age){custom.setAttribute("min","18");custom.setAttribute("max","100");custom.setAttribute("step","1")}
 else custom.setAttribute("max-length",String(max));
 const customWrap=node("div");customWrap.append(custom);
 const sync=()=>{customWrap.hidden=select.value!==CUSTOM};
 select.addEventListener("change",sync);select.addEventListener("input",sync);sync();
 wrap.append(select,customWrap);
 return {wrap,select,custom,get choice(){return select.value},get customValue(){return custom.value}};
}
async function createCreatorForm(root,onReady){
 root.replaceChildren(loading("Checking creator allowance…"));
 try{const r=await api("creators");if(!root.isConnected)return;if(r.quota&&!r.quota.canCreate){root.replaceChildren(creatorLimitNotice(r.quota));return}}catch(e){if(root.isConnected)root.replaceChildren(node("s-banner",e.message),button("Retry",()=>createCreatorForm(root,onReady),"secondary"));return}
 const form=node("s-section");form.setAttribute("heading","Create AI Creator");
 const name=creatorField("s-text-field","Creator name");name.setAttribute("max-length","80");
 const gender=creatorSelect("Gender",["woman","man","non-binary"]);
 const age=presetCreatorField("Age",AGE_PRESETS,{age:true,defaultValue:"25"});
 const traits=Object.fromEntries(Object.entries(CREATOR_OPTIONS).map(([key,{label,choices,max}])=>[key,presetCreatorField(label,choices,{max})]));
 const custom=creatorField("s-text-area","Additional instructions (optional)");custom.setAttribute("max-length","1000");
 custom.setAttribute("placeholder","E.g. subtle freckles, glasses, a warm smile…");
 const formFields=[name,gender,age.select,age.custom,...Object.values(traits).flatMap(t=>[t.select,t.custom]),custom];const status=node("div");let payload=null,busy=false;
 const identityGrid=node("div",null,"creator-fields");identityGrid.append(name,gender,age.wrap);
 const lookGrid=node("div",null,"creator-fields");lookGrid.append(...Object.values(traits).map(t=>t.wrap));
 const generate=button("Generate Creator — 1 credit",async()=>{
  if(busy)return;busy=true;generate.disabled=true;notice();
  try{
   if(!payload){
    const n=String(name.value||"").trim();
    if(!n||n.length>80)throw Error("Enter a creator name (1–80 characters).");
    const ageValue=resolveAge(age.choice,age.customValue);
    const details=Object.fromEntries(Object.entries(traits).map(([key,t])=>[key,resolveCharacteristic(key,t.choice,t.customValue)]));
    for(const f of formFields)f.disabled=true;
    if((await refreshCredits())<1)throw Error("Not enough credits or balance unavailable.");
    if(!confirm("Generate this creator for 1 credit? Failed generation returns the credit."))return;
    payload={name:n,gender:gender.value,age:ageValue,...details,customPrompt:String(custom.value||""),expectedCredits:1,idempotencyKey:crypto.randomUUID()};
   }
   for(const f of formFields)f.disabled=true;status.replaceChildren(loading("Creating your AI creator at 1080p…"));
   let row=await api("creators",payload);await refreshCredits();
   while(root.isConnected&&active.has(row.status)){status.replaceChildren(loading(row.status==="queued"?"Your creator is queued…":"Generating and saving your creator…"));await new Promise(r=>setTimeout(r,5000));try{row=await api("creators/"+row.id)}catch{status.replaceChildren(loading("Connection interrupted. Checking again…"))}}
   if(!root.isConnected)return;
   await refreshCredits();payload=null;
   if(row.status==="completed"){const img=node("img");img.src=row.image_url;img.alt=row.name;img.className="creator-reference";status.replaceChildren(img,node("p",row.name+" is ready. Saved to My Creators."));toast("AI creator saved");await onReady(row)}
   else{status.replaceChildren(node("s-banner",row.error_message||"Creator generation did not complete."));await onReady(null)}
   generate.textContent="Generate Creator — 1 credit";for(const f of formFields)f.disabled=false;
  }catch(e){status.replaceChildren(node("s-banner",e.message+(payload?" Retry will use the same request ID to avoid duplicate charges.":"")));generate.textContent=payload?"Retry same request":"Generate Creator — 1 credit"}
  finally{busy=false;generate.disabled=false;if(!payload)for(const f of formFields)f.disabled=false}
 });
 form.append(node("s-heading","Creator identity"),identityGrid,node("s-heading","Customize the look"),node("s-paragraph","Choose ready-made characteristics, let AI decide, or select Custom to describe your own. Only the name, gender and adult age are required."),lookGrid,custom,node("s-paragraph","One photorealistic 1080p reference image. This is a fictional adult avatar. Reuse and storage are free."),generate,status);
 root.replaceChildren(form);
}
function openCreators(){
 ++epoch;document.querySelector(".hero").hidden=true;$("studio").hidden=true;$("history").hidden=true;$("creatorsPage").hidden=false;
 const select=c=>{try{sessionStorage.setItem("creatorvex:selectedCreator",c.id)}catch{}const q=new URLSearchParams(location.search);q.delete("page");location.assign("/studio"+(q.size?"?"+q:""))};
 const refresh=()=>renderCreatorLibrary($("creatorLibrary"),select);
 $("newCreator").onclick=()=>createCreatorForm($("creatorForm"),async()=>refresh());
 refresh();
}
function mountUgc(p){
 const current=++epoch;purpose="ugc";let avatar=null,available=[],preferred=null,loadRevision=0,submitting=false;
 try{preferred=sessionStorage.getItem("creatorvex:selectedCreator")}catch{}
 const panel=node("section",null,"settings ugc-setup"),preview=node("div",null,"creator-selected"),form=node("div"),status=node("p",null,"ugc-status");
 status.setAttribute("role","status");status.setAttribute("aria-live","polite");
 const creatorLabel=node("label","AI Creator");creatorLabel.className="ugc-picker-label";
 const picker=node("select");picker.setAttribute("aria-label","AI Creator");picker.disabled=true;creatorLabel.append(picker);
 const language=creatorSelect("Spoken language",["English","Greek","Spanish","French","German","Italian"]),environment=creatorSelect("Environment",["home","studio","outdoors","office","bathroom"]),style=creatorSelect("Presentation style",["natural","review","tutorial","energetic","premium"]);
 const custom=creatorField("s-text-area","Your UGC prompt (optional)");custom.setAttribute("max-length","2000");custom.setAttribute("placeholder","Describe what the creator says or does…");
 function submit(useCustom){
  if(submitting||current!==epoch)return;
  try{
   const request=ugcRequest(avatar,language.value||"English",environment.value||"home",style.value||"natural",useCustom?String(custom.value||""):undefined);
   submitting=true;sync();purpose="ugc";concepts(p,request.customPrompt,request.creator);
  }catch(e){status.textContent=e.message;notice(e.message,true)}
 }
 const proceed=button("Create UGC concepts",()=>submit(false));
 const own=button("Continue with custom prompt",()=>submit(true),"secondary");
 function sync(){
  proceed.disabled=!avatar||submitting;
  own.disabled=!avatar||submitting||!String(custom.value||"").trim();
 }
 function select(c){
  if(current!==epoch)return;
  avatar=c||null;picker.value=avatar?.id||"";
  if(!avatar){preview.replaceChildren();sync();return}
  const img=node("img");img.src=avatar.image_url;img.alt=avatar.name;img.className="creator-reference";
  preview.replaceChildren(img,node("div",null,"ugc-selected-description"));
  preview.lastChild.append(node("strong",avatar.name),node("p","Selected · Free to reuse"));
  status.textContent="Creator selected. Generate concepts or use your own prompt.";
  preferred=avatar.id;try{sessionStorage.setItem("creatorvex:selectedCreator",avatar.id)}catch{}
  sync();
 }
 function populate(rows,preferredId){
  available=readyCreators(rows);
  picker.replaceChildren();
  if(!available.length){
   const opt=node("option","No ready creators yet");opt.value="";picker.append(opt);picker.disabled=true;
   select(null);status.textContent="Create a new AI creator to start UGC generation.";return
  }
  for(const [label,isDefault] of [["My Creators",false],["Free Creators",true]]){
   const group=node("optgroup");group.label=label;
   for(const c of available.filter(c=>Boolean(c.is_default)===isDefault)){const o=node("option",c.name);o.value=c.id;group.append(o)}
   if(group.children.length)picker.append(group);
  }
  picker.disabled=false;select(chooseReadyCreator(available,preferredId||avatar?.id,preferred));
 }
 async function refresh(preferredId){
  const revision=++loadRevision;
  if(!avatar)status.textContent="Loading your AI creators…";
  try{
   const r=await api("creators");
   if(current!==epoch||revision!==loadRevision)return;
   populate(r.creators,preferredId);
  }catch(e){if(current===epoch&&revision===loadRevision){status.textContent=e.message+" Use Reload creators to try again.";sync()}}
 }
 picker.addEventListener("change",()=>{const c=available.find(x=>x.id===picker.value);select(c)});
 custom.addEventListener("input",sync);custom.addEventListener("change",sync);
 const actions=node("div",null,"ugc-action-row");
 const create=button("Create new creator",()=>{if(form.children.length){form.replaceChildren();return}createCreatorForm(form,async c=>{if(c&&current===epoch){populate([...available.filter(x=>x.id!==c.id),c],c.id);form.replaceChildren()}await refresh(c?.id)})},"secondary");
 actions.append(create,button("Reload creators",()=>refresh(),"secondary"));
 const identity=node("div",null,"ugc-identity");identity.append(creatorLabel,preview,actions,form,status);
 const direction=node("div",null,"creator-fields");direction.append(language,environment,style);
 const customBox=node("s-section");customBox.setAttribute("heading","Or use your own prompt");customBox.append(custom,own);
 panel.append(node("h3","UGC Video"),node("p","Select your creator and video style. Your product and creator images will be confirmed before video generation."),identity,node("h3","UGC direction"),direction,proceed,customBox,button("Back to video modes",()=>choosePurpose(p),"secondary"));
 $("concepts").replaceChildren(panel);sync();refresh();
}

function mountPreview(root,setId,index,current,{onBusy,onSelect,getTargets,hasSpace,preferredPreviewId=null}){
 const sec=node("s-section");sec.setAttribute("heading","Preview before generation");
 const direction=creatorField("s-text-area","Optional scene changes");direction.setAttribute("max-length","500");direction.setAttribute("placeholder","E.g. bright bathroom, natural daylight, creator holding product");
 const result=node("div",null,"scene-preview-result");let busy=false,key=null,previewRevision=0;
 root.addEventListener("model-change",()=>root.onModelChange?.());root.addEventListener("reference-reset",()=>root.onReferenceReset?.());
 const help=node("p","Review your included concept preview or generate a new, customizable scene preview for 1 credit. A preview is not a guaranteed video frame.");
 const recommended=node("span","Recommended","model-recommended-badge");
 const create=button("Generate preview — 1 credit",async()=>{
  if(busy||current!==epoch)return;
  const text=String(direction.value||"").trim();if(text.length>500){notice("Scene direction must be 500 characters or less.",true);return}
  if(!key){if(!confirm("Generate one scene preview for 1 credit?"))return;key=crypto.randomUUID()}
  busy=true;const revision=++previewRevision;create.disabled=true;direction.disabled=true;onSelect(null);await onBusy(true);result.replaceChildren(loading("Generating your scene preview…"));
  try{
   let row=await api("previews",{conceptSetId:setId,conceptIndex:index,idempotencyKey:key,expectedCredits:1,direction:text});
   await pollPreview(row.id,revision,false,true);
   key=null;
  }catch(e){if(current===epoch){result.replaceChildren(node("p",e.message+" Retry uses the same request ID."));create.textContent="Retry same preview"}}
  finally{busy=false;create.disabled=false;direction.disabled=Boolean(key);await onBusy(false)}
 },"secondary");
 async function pollPreview(id,revision,automatic=false,notifyCompletion=false){
  let errors=0;
  while(current===epoch&&root.isConnected&&revision===previewRevision){
   let row;try{row=await api("previews/"+id)}catch(e){if(++errors>=6)throw Error("Could not retrieve preview. Reopen this concept to check its status.");result.replaceChildren(loading("Connection interrupted. Checking preview…"));await new Promise(r=>setTimeout(r,5000));continue}errors=0;
   if(current!==epoch||revision!==previewRevision)return;
   if(row.status==="processing"){await new Promise(r=>setTimeout(r,3000));continue}
   if(row.status==="completed"&&row.image_url){
    const img=node("img");img.src=row.image_url;img.alt="Generated scene preview";
    const download=node("a","Download preview");download.href=row.image_url;download.download="creatorvex-preview.jpg";
    const usage=node("select");usage.setAttribute("aria-label","Use this preview");
    const useLabel=node("label","Use this preview");useLabel.append(usage);
    for(const [v,t] of [["none","Do not use preview"],...(row.direction?[["prompt_only","Use scene notes only"]]:[]),...(row.reference_url?[["image","Use preview image as reference"]]:[])]){const opt=node("option",t);opt.value=v;usage.append(opt)}
    const target=node("select");target.setAttribute("aria-label","Replace reference");const targetLabel=node("label","Replace which reference?");targetLabel.append(target);const warning=node("p",null,"preview-warning");
    function targets(){const prior=target.value;target.replaceChildren();const blank=node("option","Choose a reference…");blank.value="";target.append(blank);for(const t of getTargets()){const o=node("option",t.label);o.value=t.value;target.append(o)}target.value=[...target.options].some(o=>o.value===prior)?prior:"";}
    function paint(){const image=usage.value==="image",space=hasSpace();targetLabel.hidden=!image||space;warning.hidden=!image;
     warning.textContent=space?"A free slot is available. The preview will be added without replacing any image.":!target.value?"All slots are full. Choose a replacement or remove a product image.":target.value==="creator"?"Replacing the creator image may reduce identity consistency.":"Replacing a product image may reduce product detail fidelity.";
    }
    function update(){targets();paint();
     if(usage.value==="image")onSelect({id:row.id,usage:"image",target:target.value,url:row.reference_url});
     else onSelect(usage.value==="prompt_only"?{id:row.id,usage:"prompt_only"}:null);
    }
    targets();usage.value=preferredPreviewId===row.id&&row.reference_url?"image":"none";paint();
    usage.addEventListener("change",update);target.addEventListener("change",update);
    root.onModelChange=()=>{targets();if(hasSpace())target.value="";paint()};
    root.onReferenceReset=()=>{usage.value="none";paint()};
    const saved=node("p",row.auto_preview?"Included concept preview · 0 credits · saved to My Creations.":"Saved automatically to My Creations · no extra credits.");saved.className="preview-saved";if(notifyCompletion)toast("Image saved to My Creations");
    result.replaceChildren(img,node("p","AI preview — review product details and creator appearance."),download,saved,useLabel,targetLabel,warning);if(usage.value==="image")update();else onSelect(null);
   }else{onSelect(null);if(notifyCompletion)toast(row.error_message||"Preview failed",true);result.replaceChildren(node("p",row.error_message||"Preview failed. Credit returned."))}
   create.textContent="Generate another preview — 1 credit";return
  }
 }
 const actionRow=node("div",null,"preview-action-row");actionRow.append(create,recommended);sec.append(help,direction,actionRow,result);root.append(sec);
 (async()=>{let resumed=false;const revision=previewRevision;try{if(preferredPreviewId){resumed=true;busy=true;create.disabled=true;direction.disabled=true;await onBusy(true);result.replaceChildren(loading("Loading your selected saved image…"));await pollPreview(preferredPreviewId,revision);return}const r=await api("previews?conceptSetId="+encodeURIComponent(setId));if(current!==epoch||busy||revision!==previewRevision)return;const matching=r.previews.filter(x=>x.concept_index===index);const latest=matching.find(x=>!x.auto_preview&&x.status!=="failed")||matching.find(x=>x.auto_preview);if(!latest)return;
 if(latest.auto_preview){result.replaceChildren(loading("Loading your free concept preview…"));await pollPreview(latest.id,revision,true)}
 else{resumed=true;busy=true;create.disabled=true;direction.disabled=true;await onBusy(true);await pollPreview(latest.id,revision)}
 }catch(e){if(current===epoch&&revision===previewRevision)result.replaceChildren(node("p","Preview temporarily unavailable. You can still generate the video."))}
 finally{if(current===epoch&&resumed&&revision===previewRevision){busy=false;create.disabled=false;direction.disabled=false;await onBusy(false)}}})();
}
async function openAnalytics(){
 ++epoch;$("analyticsPage").hidden=false;
 const root=$("analyticsContent");const period=creatorSelect("Date range",["30","7","90"]);
 const summary=node("div",null,"analytics-body");root.replaceChildren(period,summary);
 let analyticsRevision=0;
 async function refresh(){
  const revision=++analyticsRevision;summary.replaceChildren(loading("Loading video performance…"));
  try{
   const data=await api("analytics?days="+(period.value||"30"));if(revision!==analyticsRevision)return;
   const locked=!data.pro;period.hidden=false;
   if(locked){data.days=Number(period.value||30);data.totals={plays:1284,completed:946,completionRate:73.7,cart:82,cartRate:6.4};data.daily=Array.from({length:data.days},(_,i)=>({day:new Date(Date.now()-(data.days-1-i)*86400000).toISOString().slice(0,10),plays:12+(i*17)%47}));data.videos=[{title:"Example product video",fileId:"sample/1",plays:482,completed:351,cart:32},{title:"Example product video",fileId:"sample/2",plays:325,completed:243,cart:21},{title:"Example product video",fileId:"sample/3",plays:216,completed:147,cart:15}]};
   const t=data.totals,grid=node("div",null,"analytics-kpis");
   const money=(rows,key)=>rows?.length?rows.map(r=>new Intl.NumberFormat(undefined,{style:"currency",currency:r.currency}).format(r[key])).join(" / "):"—";
   for(const [label,value] of [["Video plays",t.plays],["Completed plays",t.completed],["Completion rate",t.completionRate+"%"],["Plays followed by cart addition",t.cart],["Cart addition rate",t.cartRate+"%"],["Attributed purchases",t.purchases??0],["Purchase conversion rate",(t.purchaseRate??0)+"%"],["Attributed order value",money(t.revenue,"amount")],["Average order value",money(t.revenue,"average")]]){
    const card=node("s-section");card.append(node("small",label),node("strong",locked?"••••":String(value),"analytics-number"+(locked?" analytics-blurred":"")));grid.append(card)
   }
   const trend=node("div",null,"analytics-trend");const days=Array.from({length:data.days},(_,i)=>new Date(Date.now()-(data.days-1-i)*86400000).toISOString().slice(0,10));
   const byDay=new Map(data.daily.map(x=>[x.day,x.plays])),max=Math.max(1,...data.daily.map(x=>x.plays));
   for(const day of days){const b=node("div");const count=byDay.get(day)||0;b.className="analytics-bar";b.style.height=Math.max(2,count/max*100)+"%";if(!locked){b.title=day+": "+count+" plays";b.setAttribute("aria-label",b.title)}else b.setAttribute("aria-hidden","true");trend.append(b)}
   const table=node("div",null,"analytics-table");const head=node("div",null,"analytics-line analytics-head");for(const v of ["Product / video","Plays","Completed","Cart / purchases"])head.append(node("strong",v));table.append(head);
   for(const v of data.videos){const line=node("div",null,"analytics-line");for(const [i,value] of [v.title+" · "+v.fileId.split("/").at(-1),v.plays,v.completed,v.cart+" / "+(v.purchases??0)].entries())line.append(node("span",locked&&i>0?"•••":String(value),locked&&i>0?"analytics-blurred":""));table.append(line)}
   const explainer=node("p","Consent-based Showcase plays, not unique visitors. Cart additions are observed quantity increases on the same product page after playback; full-page navigations and unsupported cart flows may be missed. Purchases are observed completed checkouts attributed to the most recent matching product video play within 24 hours. Order value includes the full checkout total, grouped by currency, and is not adjusted for refunds. Consent and pixel availability affect coverage. These metrics do not prove causation.");
   if(locked){const upsell=node("div",null,"analytics-locked");upsell.append(node("span","PRO ONLY","pill"),node("h3","Unlock your real performance analytics"),node("p","Preview only — all numbers and charts are locked. Upgrade to CreatorVex Pro to see your actual video plays, completion rates and cart additions."),button("View Pro plan",openPlans));trend.classList.add("analytics-locked-trend");trend.setAttribute("aria-label","Illustrative chart, locked");summary.replaceChildren(upsell,grid,node("h3","Daily video plays (UTC)"),trend,node("h3","Video performance"),table,explainer)}else summary.replaceChildren(grid,node("h3","Daily video plays (UTC)"),trend,node("h3","Video performance"),table,explainer);
   if(!locked)summary.append(node("p","Purchase tracking is configured automatically after Shopify permissions are approved. Only consenting checkout events can be attributed."));
   if(!locked&&!t.plays)summary.append(node("s-banner","No tracked plays yet. Publish a Showcase video using the latest theme app extension and open it on a live product page. Analytics are not retroactive."));
  }catch(e){if(revision===analyticsRevision)summary.replaceChildren(node("p",e.message),button("Try again",refresh,"secondary"))}
 }
 period.addEventListener("change",refresh);refresh();
}

const imageShowcasePublisher=createShowcasePublisher({
 media:"image",
 async request(id,layout){
  const path="previews/"+id;
  try{
   return await api(path+"/publish",{destination:"showcase",layout},{quiet:true,timeout:90000});
  }catch(error){
   if(error.status===401)throw Error("Reopen CreatorVex from Shopify Admin to refresh your session.");
   if(error.status>=400&&error.status<500&&error.status!==429)throw error;
   // A lost response can follow a successful write. Reconcile with reads only.
   for(let i=0;i<4;i++){
    if(i)await new Promise(resolve=>setTimeout(resolve,2000));
    let state;
    try{state=await api(path+"/showcase",undefined,{timeout:12000})}catch{continue}
    if(state.added)return {status:"showcase_published",added:true,count:state.count,layout:state.layout};
    if(state.publishStatus==="uploading"||state.publishStatus==="linking")return {status:"processing"};
    if(state.publishStatus==="unknown")throw Error("Check Shopify Files before trying again. The previous upload could not be confirmed.");
   }
   throw Error("Publication could not be confirmed. Reload the showcase to check the image before retrying.");
  }
 }
});

function renderSavedPreviewCards(root,rows){
 root.replaceChildren();
 // All cards on the current page belong to the same selected product.
 const counters=new Set();
 function updateCount(count){
  for(const counter of counters)counter.textContent=count+" media item"+(count===1?"":"s")+" published to this product's showcase.";
 }
   for(const p of rows){
    const card=node("article",null,"tile saved-preview-card"),img=node("img");img.src=p.reference_url;img.alt=p.product_title||"Saved preview";img.loading="lazy";
    card.append(img,node("h3",p.product_title||"Scene preview"),node("p",p.concept_title||"Saved AI image"),node("small",new Date(p.created_at).toLocaleString()));
    if(p.direction)card.append(node("small",p.direction));
    const actions=node("div",null,"creator-actions");const open=node("a","View image");open.href=p.reference_url;open.target="_blank";open.rel="noopener noreferrer";
    const download=button("Download",async()=>{try{const row=await api("previews/"+p.id);if(!row.image_url)throw Error("Image unavailable.");const a=node("a");a.href=row.image_url;a.download="creatorvex-preview-"+p.id+".jpg";document.body.append(a);a.click();a.remove()}catch(e){notice(e.message,true)}},"secondary");
    actions.append(open,download,reuseButton("image",p.id,card));card.append(actions);
    const status=node("p",p.gallery_published?"Added to product gallery":p.image_publish_error||"","image-publish-status");
    let working=false;const gallery=button(p.gallery_published?"Remove from product gallery":"Add to product page",()=>p.gallery_published?removeImageGallery():publishGalleryImage(),"secondary");
    gallery.disabled=["unknown","uploading","linking"].includes(p.image_publish_status);
    async function removeImageGallery(){
     if(working||gallery.disabled)return;
     working=true;gallery.disabled=true;showcase.disabled=true;status.textContent="Removing image from product gallery…";
     try{const result=await api("previews/"+p.id+"/gallery/remove",{});if(result.status!=="ready")throw Error("Shopify did not confirm removal.");p.gallery_published=false;p.image_publish_status="ready";gallery.textContent="Add to product page";status.textContent="Image removed from product gallery.";toast(status.textContent)}
     catch(e){status.textContent=e.message;toast(e.message,true)}
     finally{working=false;gallery.disabled=false;showcase.disabled=false}
    }
    const showcase=button("Add to Showcase",()=>toggleShowcase(),"secondary"),showcasePanel=node("div",null,"image-showcase-panel");showcasePanel.hidden=true;
    async function publishGalleryImage(){
     if(working||!confirm("Add this AI image to the original product gallery? Existing images remain unchanged."))return;
     working=true;gallery.disabled=true;showcase.disabled=true;for(const b of showcasePanel.querySelectorAll("s-button"))b.disabled=true;
     try{for(let i=0;i<30&&card.isConnected;i++){
      status.textContent="Uploading or preparing Shopify image…";const result=await api("previews/"+p.id+"/publish",{destination:"gallery",layout:"carousel"});
      p.image_publish_status=result.status;
      if(result.status==="published"){p.gallery_published=true;gallery.textContent="Remove from product gallery";status.textContent="Image added to product gallery.";return}
      if(result.status!=="processing"){status.textContent=result.error||"Status: "+result.status;return}
      await new Promise(r=>setTimeout(r,4000));
     }status.textContent="Still processing. Use the same button again to resume."}
     catch(e){status.textContent=e.message}
     finally{working=false;gallery.disabled=["unknown","uploading","linking"].includes(p.image_publish_status);showcase.disabled=false;for(const b of showcasePanel.querySelectorAll("s-button"))b.disabled=false}
    }
    status.setAttribute("role","status");
    function lockImageControls(busy){
     working=busy;
     gallery.disabled=busy||["unknown","uploading","linking"].includes(p.image_publish_status);
     showcase.disabled=busy;
    }
    const counter=node("p");
    counters.add(counter);
    function renderImageShowcase(state){
     showcase.textContent=state.added?"Manage Showcase":"Add to Showcase";
     updateCount(state.count);
     showcasePanel.replaceChildren(counter);
     if(state.added){
      const remove=button("Remove from showcase",async()=>{
       if(working)return;
       lockImageControls(true);remove.disabled=true;status.textContent="Removing image from showcase…";
       try{
        const result=await api("previews/"+p.id+"/showcase",{action:"remove"});
        status.textContent="Removed from showcase.";
        updateCount(result.count);
        if(state.billing)renderImageShowcase({...state,...result});
        else{lockImageControls(false);await loadShowcase()}
       }catch(e){status.textContent=e.message}
       finally{lockImageControls(false);remove.disabled=false}
      },"secondary");
      showcasePanel.append(node("small","Removing this image keeps the Shopify file and product gallery unchanged."),remove);
     }else if(state.billing?.pro){
      const add=button("Publish image to showcase",()=>{
       if(working)return;
       trackImageShowcase(imageShowcasePublisher.start(p.id,state.layout),state);
      });
      showcasePanel.append(node("small","Review the image for accuracy before publishing."),add);
     }else showcasePanel.append(node("p","CreatorVex Pro is required for Showcase."),button("View plans",openPlans,"secondary"));
    }
    async function trackImageShowcase(task,state){
     lockImageControls(true);
     showcase.textContent="Publishing…";
     showcasePanel.setAttribute("aria-busy","true");
     showcasePanel.replaceChildren(loading("Adding image to showcase…"));
     const progress=()=>{status.textContent=task.message};
     progress();
     const unsubscribe=imageShowcasePublisher.watch(p.id,progress);
     try{
      await task.promise;
      if(!card.isConnected)return;
      if(task.result){
       p.image_publish_status="ready";
       status.textContent="Image added to showcase.";
       toast(status.textContent);
       renderImageShowcase({...state,...task.result});
      }else{
       showcase.textContent="Add to Showcase";
       status.textContent=task.error;
       showcasePanel.replaceChildren(button("Reload showcase",loadShowcase,"secondary"));
      }
     }finally{
      unsubscribe();imageShowcasePublisher.clear(p.id);
      showcasePanel.setAttribute("aria-busy","false");lockImageControls(false);
     }
    }
    async function loadShowcase(){
     if(working)return;
     lockImageControls(true);
     showcasePanel.replaceChildren(loading("Loading product showcase…"));
     try{
      const state=await api("previews/"+p.id+"/showcase",undefined,{timeout:20000});
      status.textContent=state.added?"Image added to showcase.":state.galleryPublished?"Added to product gallery":"";
      if(!state.added&&state.billing?.pro&&!state.count){
       try{state.layout=(await api("showcase-settings",undefined,{timeout:10000})).layout||state.layout}catch{ /* Keep the product layout. */ }
      }
      renderImageShowcase(state);
     }catch{showcasePanel.replaceChildren(node("p","Showcase unavailable. Check your connection and try again."),button("Reload showcase",loadShowcase,"secondary"))}
     finally{lockImageControls(false)}
    }
    async function toggleShowcase(){if(working)return;showcasePanel.hidden=!showcasePanel.hidden;if(!showcasePanel.hidden)await loadShowcase()}
    const pending=imageShowcasePublisher.get(p.id);
    if(pending?.running){showcasePanel.hidden=false;trackImageShowcase(pending)}
    const publishing=node("div",null,"creator-actions");publishing.append(gallery,showcase);card.append(status,publishing,showcasePanel);root.append(card)
   }
}

async function checkOwnerNav(){
 try{const r=await api("admin/access");if(r.admin&&!document.querySelector("s-app-nav [href='/admin']")){const link=node("s-link","Admin");link.setAttribute("href","/admin");document.querySelector("s-app-nav").append(link)}}catch{}
}
async function updateSupportUnread(){try{const r=await api("support/unread");$("supportUnread").hidden=!r.unread;$("supportUnread").textContent=String(r.unread||"")}catch{}}

function field(label,input){const box=node("label",null,"admin-field");box.append(node("span",label),input);return box}
function nativeInput(type,value="",placeholder=""){const el=node("input");el.type=type;el.value=String(value);el.placeholder=placeholder;return el}
async function openAdmin(){
 const current=++epoch,root=$("adminContent");$("adminPage").hidden=false;root.replaceChildren(loading("Verifying owner access…"));
 try{const access=await api("admin/access");if(current!==epoch)return;if(!access.admin){root.replaceChildren(node("p","Owner access required."));return}
  const head=node("div",null,"heading");head.append(node("h2","CreatorVex Admin"),node("span","Afterwin only","pill"));
  const tabs=node("div",null,"admin-tabs"),content=node("div");const promos=button("Discount codes",()=>renderPromos(content),"secondary"),support=button("Support inbox",()=>renderSupport(content,true),"secondary"),inspiration=button("Inspiration Showcase",()=>renderInspirationAdmin(content),"secondary");tabs.append(promos,support,inspiration,button("Recreate Library",()=>libraryAdmin(content,api),"secondary"));root.replaceChildren(head,tabs,content);renderPromos(content);
 }catch(e){if(current===epoch)root.replaceChildren(node("p",e.message))}
}
async function renderPromos(root){
 clearTimeout(supportTimer);root.supportInstance=null;root.replaceChildren(loading("Loading discount codes…"));
 try{
  const r=await api("admin/promos");if(!root.isConnected)return;
  const form=node("form",null,"promo-form"),code=nativeInput("text","","WELCOME20"),kind=node("select"),percent=nativeInput("number",20),cycles=nativeInput("number",1),max=nativeInput("number"),expiry=nativeInput("datetime-local");
  for(const [v,t] of [["pro","Pro subscription"],["credits","Credit purchases"],["both","Both"]]){const o=node("option",t);o.value=v;kind.append(o)}
  code.maxLength=32;code.required=true;percent.min=1;percent.max=100;cycles.min=1;cycles.max=12;max.min=1;max.max=100000;
  const submit=node("button","Create code","admin-primary");submit.type="submit";const status=node("p");status.setAttribute("role","status");
  form.append(field("Code",code),field("Applies to",kind),field("Discount (%)",percent),field("Pro paid billing cycles",cycles),field("Maximum redemptions (optional)",max),field("Expiry (optional, local time)",expiry),submit,status);
  form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{await api("admin/promos",{code:code.value,kind:kind.value,percentOff:Number(percent.value),cycles:Number(cycles.value),maxUses:max.value?Number(max.value):null,expiresAt:expiry.value?new Date(expiry.value).toISOString():null});await renderPromos(root)}catch(e){status.textContent=e.message}finally{submit.disabled=false}};
  const list=node("div",null,"admin-promo-list");for(const p of r.promos){const tile=node("article",null,"tile");tile.append(node("h3",p.code),node("p",p.percent_off+"% off · "+p.kind+(p.kind!=="credits"?" · "+p.cycles+" paid billing cycle(s)":"")),node("small",(p.active?"Active":"Paused")+" · "+p.redeemed+" redeemed · "+p.reserved_or_used+" reserved/used"+(p.max_uses?" / "+p.max_uses:"")),node("small",p.expires_at?"Expires "+new Date(p.expires_at).toLocaleString():"No expiry"));const toggle=button(p.active?"Pause code":"Activate code",async()=>{toggle.disabled=true;try{await api("admin/promos",{action:"toggle",code:p.code,active:!p.active});await renderPromos(root)}catch(e){notice(e.message,true)}finally{toggle.disabled=false}},"secondary");tile.append(toggle);list.append(tile)}
  if(!r.promos.length)list.append(node("p","No discount codes yet."));
  root.replaceChildren(node("h3","Create discount code"),node("p","One redemption per store per code. Discounts are confirmed in Shopify before charging. A paused code cannot be used for new checkouts."),form,node("h3","Existing codes"),list);
 }catch(e){root.replaceChildren(node("p",e.message))}
}

function renderSupport(root,isAdmin){
 clearTimeout(supportTimer);const instance=Symbol();root.supportInstance=instance;
 const heading=node("h2",isAdmin?"Support inbox":"CreatorVex Support");
 const shell=node("div",null,"support-shell"+(isAdmin?" admin-inbox":"")),threads=node("div",null,"support-threads"),room=node("div",null,"support-room");
 const title=node("strong",isAdmin?"Select a conversation":"Chat with our support team"),messages=node("div",null,"support-messages"),status=node("p",null,"support-status"),form=node("form",null,"support-compose"),body=node("textarea"),send=node("button","Send","admin-primary"),close=node("button","Close conversation","admin-secondary");body.maxLength=3000;body.placeholder="Write your message…";body.setAttribute("aria-label","Support message");send.type="submit";close.type="button";close.hidden=!isAdmin;form.append(body,send);
 const contact=node("div",null,"support-contact");contact.hidden=true;room.append(title,contact,messages,status,form,close);if(isAdmin)shell.append(threads);shell.append(room);root.replaceChildren(heading,node("p",isAdmin?"Messages from installed stores.":"Send a message here. Our team will reply in this conversation. Do not share passwords or payment details."),shell);
 let selected="",sending=false,busy=false,lastId="",revision=0;
 const alive=()=>root.isConnected&&root.supportInstance===instance&&!(root.closest("[hidden]"));
 function paint(data){const bottom=messages.scrollHeight-messages.scrollTop-messages.clientHeight<60;const newest=data.messages.at(-1)?.id||"";if(newest===lastId&&messages.children.length)return;lastId=newest;messages.replaceChildren();if(!data.messages.length)messages.append(node("p","No messages yet."));for(const m of data.messages){const bubble=node("div",null,"support-message"+(m.sender===(isAdmin?"admin":"merchant")?" own":""));bubble.append(node("span",m.body),node("small",(m.sender==="admin"?"Support":"Merchant")+" · "+new Date(m.created_at).toLocaleString()));messages.append(bubble)}if(bottom||data.messages.length===1)messages.scrollTop=messages.scrollHeight}
 async function refresh(){
  if(!alive()||busy)return;busy=true;const rev=revision;try{
   if(isAdmin){const r=await api("admin/support");if(!alive()||rev!==revision)return;threads.replaceChildren();if(!r.threads.length)threads.append(node("p","No conversations yet."));for(const t of r.threads){const b=node("button",null,"support-thread");b.type="button";b.setAttribute("aria-pressed",String(selected===t.shop));b.append(node("strong",(t.unread?"● ":"")+(t.store_name||t.shop)),node("small",t.shop+" · "+t.status),node("small",(t.preview|| (t.contact_email?"Email reply requested":"")).slice(0,100)));b.onclick=()=>{selected=t.shop;revision++;lastId="";messages.replaceChildren();contact.replaceChildren();contact.hidden=true;title.textContent=t.shop;body.value="";void refresh()};threads.append(b)}if(!selected){form.hidden=true;close.hidden=true;return}}
   form.hidden=false;close.hidden=!isAdmin;
   const data=await api(isAdmin?"admin/support/thread?shop="+encodeURIComponent(selected):"support");if(!alive()||rev!==revision)return;paint(data);contact.replaceChildren();contact.hidden=!data.contactEmail;if(data.contactEmail){const mail=node("a","Reply by email");mail.href="mailto:"+data.contactEmail.split("@").map(encodeURIComponent).join("@")+"?subject="+encodeURIComponent("CreatorVex Support");contact.append(node("strong","Email reply requested"),node("span",data.contactEmail),mail)}status.textContent=data.status==="closed"?"Conversation closed. Sending a message reopens it.":"";if(isAdmin)close.disabled=data.status==="closed";else void updateSupportUnread()
  }catch(e){if(alive())status.textContent=e.message}finally{busy=false;if(alive()){clearTimeout(supportTimer);supportTimer=setTimeout(refresh,4000)}}
 }
 form.onsubmit=async e=>{e.preventDefault();if(sending||!body.value.trim()||isAdmin&&!selected)return;sending=true;send.disabled=true;const value=body.value,shop=selected;try{await api(isAdmin?"admin/support/thread":"support",{body:value,...(isAdmin?{shop}:{})});if(selected===shop&&body.value===value)body.value="";await refresh()}catch(e){status.textContent=e.message}finally{sending=false;send.disabled=false}};
 close.onclick=async()=>{if(!selected||!confirm("Close this conversation?"))return;try{await api("admin/support/thread",{shop:selected,action:"close"});await refresh()}catch(e){status.textContent=e.message}};
 void refresh();
}
void checkOwnerNav();void updateSupportUnread();setInterval(()=>{if(!document.hidden)void updateSupportUnread()},30000);

function mountSupportWidget(){
 const panel=$("supportWidget"),toggle=$("supportBubble"),messages=$("supportWidgetMessages"),form=$("supportWidgetForm"),body=$("supportWidgetBody"),email=$("supportEmail"),emailForm=$("supportEmailForm"),emailStatus=$("supportEmailStatus"),status=$("supportWidgetStatus");
 let timer=null,loadingThread=false,sending=false,savingEmail=false,emailDirty=false,lastSignature=null,revision=0;
 const welcome="Hi! Welcome to CreatorVex. A member of our team will be with you as soon as possible. If you'd prefer a reply by email, leave your email address below. How can we help?";
 function paint(rows){
  const key=rows.map(m=>m.id).join(",");if(key===lastSignature)return;lastSignature=key;
  const nearBottom=messages.scrollHeight-messages.scrollTop-messages.clientHeight<80;
  const hello=node("div",null,"support-message support-welcome");hello.append(node("small","CreatorVex · Automated welcome"),node("span",welcome));
  const parts=[hello];for(const m of rows){const bubble=node("div",null,"support-message"+(m.sender==="merchant"?" own":""));bubble.append(node("span",m.body),node("small",(m.sender==="admin"?"Support":"You")+" · "+new Date(m.created_at).toLocaleString()));parts.push(bubble)}
  messages.replaceChildren(...parts);if(nearBottom)messages.scrollTop=messages.scrollHeight;
 }
 function schedule(){clearTimeout(timer);if(!panel.hidden)timer=setTimeout(refresh,4000)}
 async function refresh(){
  if(panel.hidden||loadingThread)return;loadingThread=true;const rev=revision;clearTimeout(timer);
  try{const data=await api("support");if(panel.hidden||rev!==revision)return;
   paint(data.messages);if(!emailDirty&&!savingEmail){email.value=data.contactEmail||"";emailStatus.textContent=data.contactEmail?"Saved. Our team can reply to this address.":"Leave an email if you'd like us to reply there."}
   if(data.status==="closed")status.textContent="Conversation closed. Send a message to reopen it.";else if(!sending)status.textContent="";
   void updateSupportUnread();
  }catch(e){if(!panel.hidden&&rev===revision)status.textContent=e.message}
  finally{loadingThread=false;schedule()}
 }
 function show(open){
  if(open===!panel.hidden)return;revision++;panel.hidden=!open;toggle.setAttribute("aria-expanded",String(open));toggle.setAttribute("aria-label",open?"Minimize support chat":"Open support chat");
  if(open){if(lastSignature===null)paint([]);void refresh();body.focus({preventScroll:true})}
  else{clearTimeout(timer);toggle.focus({preventScroll:true});void updateSupportUnread()}
 }
 toggle.onclick=()=>show(panel.hidden);$("supportMinimize").onclick=()=>show(false);
 panel.addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();show(false)}});
 email.oninput=()=>{emailDirty=true;emailStatus.textContent="Save to update your reply email."};
 emailForm.onsubmit=async e=>{e.preventDefault();if(savingEmail)return;savingEmail=true;const save=emailForm.querySelector("button"),value=email.value.trim();save.disabled=true;
  try{const result=await api("support/contact",{email:value});if(email.value.trim()===value){email.value=result.contactEmail||"";emailDirty=false;emailStatus.textContent=result.contactEmail?"Saved. Our team can reply to this address.":"Email removed. You can still chat here."}void refresh()}
  catch(e){emailStatus.textContent=e.message}finally{savingEmail=false;save.disabled=false}
 };
 form.onsubmit=async e=>{e.preventDefault();if(sending||!body.value.trim())return;sending=true;const send=form.querySelector("button"),value=body.value;send.disabled=true;status.textContent="Sending…";
  try{await api("support",{body:value});if(body.value===value)body.value="";status.textContent="Message sent.";await refresh()}
  catch(e){status.textContent=e.message}finally{sending=false;send.disabled=false}
 };
 if(page==="support")show(true);
}
mountSupportWidget();

const inspirationCategoryNames={ugc:"UGC",advertising:"Cinematic Ad",showcase:"Product Showcase"};
async function mountInspiration(){
 const root=$("heroInspiration"),hero=root.closest(".hero"),v=$("inspirationVideo");
 if(hero.hidden)return;
 try{
  const {videos}=await api("inspiration");if(!Array.isArray(videos)||!videos.length||hero.hidden)return;
  let index=0,visible=false,userPaused=matchMedia("(prefers-reduced-motion: reduce)").matches,failed=new Set();
  const play=$("inspirationPlay"),prev=$("inspirationPrevious"),next=$("inspirationNext");
  v.muted=true;v.defaultMuted=true;v.playsInline=true;
  const sync=()=>{play.textContent=v.paused?"Play":"Pause";play.setAttribute("aria-label",v.paused?"Play inspiration video":"Pause inspiration video")};
  function resume(){if(visible&&!document.hidden&&!hero.hidden&&!userPaused){const p=v.play();if(p)p.catch(sync)}else v.pause();sync()}
  function select(n){index=(n+videos.length)%videos.length;const clip=videos[index];v.pause();v.src=clip.url;v.loop=videos.length===1;v.load();$("inspirationTitle").textContent=clip.title;$("inspirationCategory").textContent=inspirationCategoryNames[clip.category]||"";$("inspirationCount").textContent=(index+1)+" / "+videos.length;resume()}
  function step(dir){for(let i=1;i<=videos.length;i++){const n=(index+dir*i+videos.length*2)%videos.length;if(!failed.has(n)){select(n);return}}root.hidden=true;hero.classList.remove("with-inspiration");v.pause()}
  prev.hidden=next.hidden=videos.length<2;prev.onclick=()=>step(-1);next.onclick=()=>step(1);
  play.onclick=()=>{if(v.paused){userPaused=false;v.play().catch(sync)}else{userPaused=true;v.pause()}sync()};
  v.addEventListener("play",sync);v.addEventListener("pause",sync);v.addEventListener("ended",()=>step(1));v.addEventListener("error",()=>{failed.add(index);step(1)});
  root.hidden=false;hero.classList.add("with-inspiration");
  if("IntersectionObserver" in window){const obs=new IntersectionObserver(entries=>{visible=!!entries[0]?.isIntersecting;resume()},{threshold:.25});obs.observe(root)}else visible=true;
  document.addEventListener("visibilitychange",resume);select(0);
 }catch{}
}
async function renderInspirationAdmin(root){
 clearTimeout(supportTimer);root.supportInstance=null;
 const instance=Symbol();root.inspirationInstance=instance;
 const alive=()=>root.isConnected&&root.inspirationInstance===instance&&root.querySelector(".inspiration-admin")===shell;
 const shell=node("div",null,"inspiration-admin");root.replaceChildren(shell);shell.append(loading("Loading Inspiration Showcase…"));
 try{
  const data=await api("admin/inspiration");if(!alive())return;
  const form=node("form",null,"inspiration-admin-form"),title=nativeInput("text","","e.g. Skincare UGC"),category=node("select"),file=nativeInput("file"),status=node("p",null,"inspiration-status");
  title.required=true;title.maxLength=80;file.accept="video/mp4,.mp4";file.required=true;for(const [v,t] of Object.entries(inspirationCategoryNames)){const o=node("option",t);o.value=v;category.append(o)}
  const upload=node("button","Upload MP4","admin-primary");upload.type="submit";upload.disabled=data.videos.length>=data.maxVideos;
  form.append(field("Title",title),field("Category",category),field("MP4 video (up to 15 MiB)",file),upload,status);
  form.onsubmit=async e=>{e.preventDefault();const selected=file.files[0];if(!selected||!selected.size||selected.size>data.maxBytes){status.textContent="Choose an MP4 file up to 15 MiB.";return}upload.disabled=true;status.textContent="Uploading video…";
   try{const token=await window.shopify.idToken();const q=new URLSearchParams({title:title.value.trim(),category:category.value});const response=await fetch("/api/admin/inspiration/upload?"+q,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"video/mp4"},body:selected});const r=await response.json();if(!response.ok)throw Error(r.error||"Upload failed.");toast("Inspiration video uploaded");if(alive())await renderInspirationAdmin(root)}
   catch(e){status.textContent=e.message;toast(e.message,true);upload.disabled=false}
  };
  const importRoot=node("div",null,"inspiration-import"),sourceList=node("div",null,"inspiration-source-list"),sourcePager=node("div",null,"library-pager"),searchForm=node("form",null,"library-search"),search=nativeInput("search","","Search your creations by product"),searchButton=node("button","Search","admin-secondary");searchButton.type="submit";search.maxLength=150;searchForm.append(search,searchButton);
  let sourceRev=0;
  async function sources(page=1){
   const rev=++sourceRev;sourceList.replaceChildren(loading("Loading your videos…"));sourcePager.replaceChildren();
   try{const r=await api("admin/inspiration/sources?"+new URLSearchParams({page:String(page),q:search.value.trim()}));if(!alive()||rev!==sourceRev)return;sourceList.replaceChildren();
    for(const s of r.sources){const row=node("div",null,"inspiration-source"),info=node("div");info.append(node("strong",s.concept_title||"Video"),node("small",s.product_title||"Product"));const view=node("a","View");view.href=s.video_url;view.target="_blank";view.rel="noopener noreferrer";const add=button(data.videos.some(x=>x.source_job_id===s.id)?"Already added":"Add to inspiration",async()=>{if(!confirm("Copy this video into the global Inspiration library? It stays disabled until you activate it."))return;add.disabled=true;add.textContent="Importing…";try{await api("admin/inspiration/import",{jobId:s.id,title:String(s.concept_title||s.product_title||"AI video").slice(0,80),category:inspirationCategoryNames[s.purpose]?s.purpose:"advertising"});if(alive())await renderInspirationAdmin(root)}catch(e){if(alive()){add.textContent="Add to inspiration";add.disabled=false;notice(e.message,true)}}},"secondary");add.disabled=data.videos.length>=data.maxVideos||data.videos.some(x=>x.source_job_id===s.id);row.append(info,view,add);sourceList.append(row)}
    if(!r.sources.length)sourceList.append(node("p","No completed videos found."));libraryPager(sourcePager,r.page,r.hasNext,sources);
   }catch(e){if(alive()&&rev===sourceRev)sourceList.replaceChildren(node("p",e.message),button("Retry",()=>sources(page),"secondary"))}
  }
  searchForm.onsubmit=e=>{e.preventDefault();sources(1)};importRoot.append(node("h3","Select from My Creations"),searchForm,sourceList,sourcePager);
  const list=node("div",null,"inspiration-admin-list");
  for(const [i,clip] of data.videos.entries()){
   const card=node("article",null,"tile inspiration-admin-card"),summary=node("p",(clip.active?"Active in all stores":"Disabled")+" · "+(clip.size/1048576).toFixed(1)+" MiB");
   if(clip.url){const preview=node("video");preview.src=clip.url;preview.controls=true;preview.muted=true;preview.playsInline=true;preview.preload="none";card.append(preview)}
   const editTitle=nativeInput("text",clip.title),editCategory=node("select");editTitle.maxLength=80;for(const [v,t] of Object.entries(inspirationCategoryNames)){const o=node("option",t);o.value=v;editCategory.append(o)}editCategory.value=clip.category;
   const actions=node("div",null,"creator-actions"),error=node("p");
   async function change(body){for(const b of actions.querySelectorAll("s-button"))b.disabled=true;try{await api("admin/inspiration",{id:clip.id,...body});if(alive())await renderInspirationAdmin(root)}catch(e){error.textContent=e.message;for(const b of actions.querySelectorAll("s-button"))b.disabled=false;up.disabled=i===0;down.disabled=i===data.videos.length-1}}
   const toggle=button(clip.active?"Disable":"Activate",()=>{if(!clip.active&&!confirm("Publish this video to the Studio banner of every installed store?"))return;change({action:"toggle",active:!clip.active})});
   const up=button("Move up",()=>change({action:"move",direction:"up"}),"secondary"),down=button("Move down",()=>change({action:"move",direction:"down"}),"secondary");up.disabled=i===0;down.disabled=i===data.videos.length-1;
   actions.append(toggle,button("Save details",()=>change({action:"edit",title:editTitle.value,category:editCategory.value}),"secondary"),up,down,button("Delete",()=>{if(confirm("Remove this inspiration copy? Your original creation remains unchanged."))change({action:"delete"})},"secondary"));
   card.append(node("strong","Clip "+(i+1)),summary,field("Title",editTitle),field("Category",editCategory),actions,error);list.append(card);
  }
  if(!data.videos.length)list.append(node("p","No inspiration videos yet. Upload or select a video below."));
  shell.replaceChildren(node("h3","Inspiration Showcase"),node("p","Manage the Studio banner for every store. New clips are disabled until you activate them. Active clips play muted and rotate automatically."),node("p",data.videos.length+" / "+data.maxVideos+" videos · 15 MiB per video"),list,node("h3","Upload a video"),form,importRoot);void sources();
 }catch(e){if(alive())shell.replaceChildren(node("p",e.message),button("Retry",()=>renderInspirationAdmin(root),"secondary"))}
}
void mountInspiration();
