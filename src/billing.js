import {createHmac,timingSafeEqual} from "node:crypto";
export const PRO_PLAN="creatorvex-pro";
export const PRO_PRICE_CENTS=699;
export const TRIAL_DAYS=7;
const free=(available=true)=>({plan:"free",pro:false,trialEndsAt:null,available});
export function planFromContract(contract,shopId,handle=PRO_PLAN,now=Date.now()){
 if(!contract)return free();
 if(contract.shop?.id!==shopId)return free(false);
 const match=contract.billingPeriod==="EVERY_30_DAYS"&&contract.items?.some(i=>i.handle===handle&&i.price?.active===true&&i.price.__typename==="FlatRatePrice"&&i.price.currency==="USD"&&Number(i.price.amount)===6.99);
 if(!match)return free();
 const trial=Date.parse(contract.trialEndsAt||"");
 const end=Date.parse(contract.currentBillingCycle?.endTime||"");
 if(!(trial>now||end>now))return free();
 return {plan:PRO_PLAN,pro:true,trialEndsAt:trial>now?new Date(trial).toISOString():null,available:true,validUntil:trial>now?trial:end};
}
export function pricingUrl(shop,env=process.env){
 const handle=env.SHOPIFY_APP_HANDLE?.trim();
 if(!/^[a-z0-9][a-z0-9-]*$/.test(handle||"")||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop))return null;
 return "https://admin.shopify.com/store/"+shop.split(".")[0]+"/charges/"+handle+"/pricing_plans";
}
export function proxyShop(url,secret,now=Date.now()){
 const p=new URL(url,"https://proxy.invalid").searchParams;
 if(p.getAll("signature").length!==1||p.getAll("shop").length!==1||p.getAll("timestamp").length!==1)return null;
 const sig=p.get("signature"),shop=p.get("shop"),stamp=Number(p.get("timestamp"));
 if(!/^[a-f0-9]{64}$/.test(sig||"")||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop||"")||!Number.isSafeInteger(stamp)||Math.abs(now/1000-stamp)>300)return null;
 p.delete("signature");
 const message=[...new Set(p.keys())].map(k=>k+"="+p.getAll(k).join(",")).sort().join("");
 const expected=createHmac("sha256",secret).update(message).digest();
 return timingSafeEqual(expected,Buffer.from(sig,"hex"))?shop:null;
}
export function createBilling({env=process.env,request=fetch,now=Date.now}={}){
 const cache=new Map(),inflight=new Map();
 async function lookup(shopId){
  const org=env.SHOPIFY_PARTNER_ORG_ID?.trim(),app=env.SHOPIFY_PARTNER_APP_ID?.trim(),token=env.SHOPIFY_PARTNER_ACCESS_TOKEN?.trim();
  if(!/^\d+$/.test(org||"")||!/^gid:\/\/shopify\/App\/\d+$/.test(app||"")||!token||!/^gid:\/\/shopify\/Shop\/\d+$/.test(shopId||""))return free(false);
  try{
   const r=await request("https://partners.shopify.com/"+org+"/api/2026-10/graphql.json",{method:"POST",headers:{"Content-Type":"application/json","X-Shopify-Access-Token":token},body:JSON.stringify({query:"query($appId:ID!,$shopId:ID!){activeSubscription(appId:$appId,shopId:$shopId){shop{id} billingPeriod trialEndsAt currentBillingCycle{endTime} items{handle price{__typename active currency ... on FlatRatePrice{amount}}}}}",variables:{appId:app,shopId}}),signal:AbortSignal.timeout(5000)});
   if(!r.ok)return free(false);
   const data=await r.json();
   if(data.errors?.length||!data.data||!Object.hasOwn(data.data,"activeSubscription"))return free(false);
   return planFromContract(data.data.activeSubscription,shopId,env.SHOPIFY_PRO_PLAN_HANDLE?.trim()||PRO_PLAN,now());
  }catch{return free(false)}
 }
 async function status(shopId,{fresh=false}={}){
  const hit=cache.get(shopId);
  if(!fresh&&hit&&hit.expires>now())return hit.value;
  if(inflight.has(shopId))return inflight.get(shopId);
  if(inflight.size>=30)return free(false);
  const pending=lookup(shopId).then(value=>{
   if(cache.size>=2000)cache.delete(cache.keys().next().value);
   const expires=Math.min(now()+(value.available?60000:10000),value.validUntil||Infinity);
   cache.set(shopId,{value,expires});return value;
  }).finally(()=>inflight.delete(shopId));
  inflight.set(shopId,pending);return pending;
 }
 return {status};
}
