import {createHmac,timingSafeEqual,createHash,createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
export const PRO_PLAN="CreatorVex Pro",PRO_PRICE_CENTS=1499,TRIAL_DAYS=0,CREDIT_VALUE_CENTS=20;
// Trust only the authenticated Shopify ShopPlan response. Never fall back to a real charge on a missing plan.
export function billingTest(data){
 const value=data?.shop?.plan?.partnerDevelopment;
 if(typeof value!=="boolean")throw Object.assign(Error("Shopify store billing eligibility could not be verified. Please retry."),{statusCode:503});
 return value;
}
export const free=(available=true)=>({plan:"free",pro:false,available,trialEndsAt:null});
export const subscriptionQuery="query { shop { plan { partnerDevelopment } } currentAppInstallation { activeSubscriptions { id name status test createdAt trialDays currentPeriodEnd lineItems { plan { pricingDetails { __typename ... on AppRecurringPricing { interval price { amount currencyCode } } } } } } } }";
export function activePro(data,{allowTest=false}={}){
 const list=data?.currentAppInstallation?.activeSubscriptions;
 if(!Array.isArray(list))throw Error("Shopify did not return subscriptions.");
 return list.find(s=>s.name===PRO_PLAN&&s.status==="ACTIVE"&&(s.test===false||(allowTest&&s.test===true))&&s.lineItems?.some(x=>{const p=x.plan?.pricingDetails;return p?.__typename==="AppRecurringPricing"&&p.interval==="EVERY_30_DAYS"&&p.price?.currencyCode==="USD"&&[PRO_PRICE_CENTS/100,6.99].includes(Number(p.price.amount))}))||null;
}
// Shopify staff/review stores can have partnerDevelopment=false but Shopify
// still creates a TEST charge even though the app requested a live charge.
// Only accept that exception for an authenticated current installation, and
// an exact charge ID we ourselves requested as live for this shop. A transferred
// dev store's old test charge must not become a free production subscription.
export async function activeInstallationPro(db,shop,data){
 const development=billingTest(data);
 const ordinary=activePro(data,{allowTest:false});
 if(ordinary)return ordinary;
 const test=activePro(data,{allowTest:true});
 if(!test||test.test!==true)return null;
 if(development)return test;
 const {rows}=await db.query("select charge_id from creatorvex.billing_checkouts where shop=$1 and kind='pro' and test=false and charge_id=$2 limit 1",[shop,test.id]);
 return rows.length?test:null;
}
export function planFromSubscription(s){
 if(!s)return free();
 return {plan:"creatorvex-pro",pro:true,available:true,trialEndsAt:null,trialDays:s.trialDays,subscriptionId:s.id,test:s.test,subscriptionCreatedAt:s.createdAt,currentPeriodEnd:s.currentPeriodEnd,subscriptionPriceCents:Math.round(Number(s.lineItems.find(x=>{const p=x.plan?.pricingDetails;return p?.__typename==="AppRecurringPricing"&&p.interval==="EVERY_30_DAYS"&&p.price?.currencyCode==="USD"&&[PRO_PRICE_CENTS/100,6.99].includes(Number(p.price.amount))}).plan.pricingDetails.price.amount)*100)};
}
export function checkoutPrice(quantity){
 if(!Number.isSafeInteger(quantity)||quantity<10||quantity>1000)throw Object.assign(Error("Choose 10 to 1,000 credits."),{statusCode:400});
 return quantity*CREDIT_VALUE_CENTS;
}
export function checkoutUrl(value){
 const u=new URL(value);
 if(u.protocol!=="https:"||u.username||u.password||u.port||!/(^|\.)(myshopify\.com|shopify\.com)$/.test(u.hostname))throw Error("Unexpected Shopify checkout URL.");
 return u.toString();
}
export function encrypt(value,shop,secret){
 const key=createHash("sha256").update("creatorvex-billing-v1:"+secret).digest(),iv=randomBytes(12),c=createCipheriv("aes-256-gcm",key,iv);
 c.setAAD(Buffer.from(shop));const body=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),body]).toString("base64");
}
export function decrypt(value,shop,secret){
 const b=Buffer.from(value,"base64"),key=createHash("sha256").update("creatorvex-billing-v1:"+secret).digest(),d=createDecipheriv("aes-256-gcm",key,b.subarray(0,12));
 d.setAAD(Buffer.from(shop));d.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString());
}
export function creditPurchaseName(row){return "CreatorVex "+row.credits+" credits ["+row.id+"]"}
export function verifiedPurchase(row,node){
 return node?.id===row.charge_id&&node.status==="ACTIVE"&&node.name===creditPurchaseName(row)&&typeof node.test==="boolean"&&node.price?.currencyCode==="USD"&&Math.round(Number(node.price.amount)*100)===row.amount_cents;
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
