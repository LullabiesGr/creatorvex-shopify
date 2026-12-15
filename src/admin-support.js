import {ensureAccount} from "./credits.js";
import {checkoutPrice,PRO_PRICE_CENTS} from "./billing.js";
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
export const OWNER_SHOP="afterwin.myshopify.com",OWNER_ID="gid://shopify/Shop/75411718301";
export function isOwner(shop,profile){return shop===OWNER_SHOP&&profile?.myshopifyDomain===OWNER_SHOP&&profile?.id===OWNER_ID}
export function normalizeContactEmail(value){
 if(typeof value!=="string")throw fail(400,"Enter a valid email address.");
 const email=value.trim();if(!email)return null;
 if(email.length>254||!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(email))throw fail(400,"Enter a valid email address.");
 const [local,domain]=email.split("@");if(local.length>64||local.startsWith(".")||local.endsWith(".")||local.includes("..")||domain.split(".").some(p=>p.length>63))throw fail(400,"Enter a valid email address.");
 return local+"@"+domain.toLowerCase();
}
export function normalizePromo(value){if(value==null||value==="")return null;if(typeof value!=="string")throw fail(400,"Invalid discount code.");const code=value.trim().toUpperCase();if(!code)return null;if(!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code))throw fail(400,"Invalid discount code.");return code}
export function promoInput(b){const code=normalizePromo(b?.code),kind=b?.kind,percent=b?.percentOff,cycles=b?.cycles??1,max=b?.maxUses??null;
 if(!code||!["pro","credits","both"].includes(kind)||!Number.isInteger(percent)||percent<1||percent>100||!Number.isInteger(cycles)||cycles<1||cycles>12||max!==null&&(!Number.isInteger(max)||max<1||max>100000))throw fail(400,"Invalid promotion settings.");
 const expires=b.expiresAt==null||b.expiresAt===""?null:new Date(b.expiresAt);if(expires&&(!Number.isFinite(expires.getTime())||expires<=new Date()))throw fail(400,"Choose a future expiry date.");
 return {code,kind,percent,cycles,max,expires:expires?.toISOString()||null}
}
export function baseQuote(kind,quantity){if(!["pro","credits"].includes(kind))throw fail(400,"Invalid checkout type.");return kind==="pro"?PRO_PRICE_CENTS:checkoutPrice(quantity)}
export function discountQuote(kind,quantity,promo=null){const base=baseQuote(kind,quantity),discount=promo?Math.round(base*promo.percent_off/100):0;return {kind,baseCents:base,amountCents:base-discount,discountCents:discount,code:promo?.code||null,cycles:promo&&kind==="pro"?promo.cycles:0,percentOff:promo?.percent_off||0}}
export function recurringPricing(quote){return {interval:"EVERY_30_DAYS",price:{amount:(PRO_PRICE_CENTS/100).toFixed(2),currencyCode:"USD"},...(quote.discountCents?{discount:{durationLimitInIntervals:quote.cycles,value:quote.amountCents===0?{percentage:1}:{amount:(quote.discountCents/100).toFixed(2)}}}:{})}}
const counted="('creating','pending','abandoned','unknown','active','credited','canceled')";
export async function quotePromo(c,shop,kind,quantity,code,{lock=false,test=false}={}){
 const base=baseQuote(kind,quantity);if(!code)return discountQuote(kind,quantity);
 const {rows:[p]}=await c.query("select * from creatorvex.billing_promos where code=$1"+(lock?" for update":""),[code]);
 if(!p)throw fail(400,"Discount code is invalid.");
 // Preserve a reserved offer across a new Pro approval attempt, even if the promotion was paused.
 const {rows:[pending]}=await c.query("select amount_cents,discount_cents,promo_cycles from creatorvex.billing_checkouts b where shop=$1 and promo_code=$2 and kind=$3 and credits=$4 and test=$5 and status in ('pending','abandoned') and (b.kind<>'pro' or not exists(select 1 from creatorvex.billing_checkouts prior where prior.shop=b.shop and prior.promo_code=b.promo_code and prior.test=b.test and prior.status in ('active','credited','canceled'))) order by created_at desc limit 1",[shop,code,kind,kind==="credits"?quantity:0,test]);
 if(pending&&pending.amount_cents+pending.discount_cents===base)return {kind,baseCents:base,amountCents:pending.amount_cents,discountCents:pending.discount_cents,code,cycles:pending.promo_cycles,percentOff:p.percent_off};
 if(!p.active||p.expires_at&&new Date(p.expires_at)<=new Date()||!(p.kind==="both"||p.kind===kind))throw fail(400,"Discount code is unavailable for this purchase.");
 const {rows:[usage]}=await c.query("select count(distinct shop)::int as total,count(distinct shop) filter(where shop=$2)::int as own from creatorvex.billing_checkouts where promo_code=$1 and test=$3 and status in "+counted,[code,shop,test]);
 if(usage.own>0)throw fail(409,"This store already used or reserved this code.");
 if(p.max_uses!==null&&usage.total>=p.max_uses)throw fail(409,"Discount code has reached its redemption limit.");
 return discountQuote(kind,quantity,p)
}
export function installAdminSupport(app,{db,reserve,shopProfile,billingMode}){
 async function owner(req){if(req.shop!==OWNER_SHOP)throw fail(403,"Owner access required.");if(!isOwner(req.shop,await shopProfile(req)))throw fail(403,"Owner access required.")}
 async function account(req){const profile=await shopProfile(req);await reserve(req.shop,c=>ensureAccount(c,req.shop,profile))}
 app.get("/api/admin/access",async(req,res)=>{res.json({admin:req.shop===OWNER_SHOP&&isOwner(req.shop,await shopProfile(req))})});
 app.get("/api/admin/promos",async(req,res)=>{await owner(req);const {rows}=await db.query("select p.*, (select count(distinct b.shop)::int from creatorvex.billing_checkouts b where b.promo_code=p.code and not b.test and b.status in "+counted+") as reserved_or_used,(select count(distinct b.shop)::int from creatorvex.billing_checkouts b where b.promo_code=p.code and not b.test and b.status in ('active','credited','canceled')) as redeemed from creatorvex.billing_promos p order by p.created_at desc limit 500");res.json({promos:rows})});
 app.post("/api/admin/promos",async(req,res)=>{await owner(req);const b=req.body||{};if(b.action==="toggle"){const code=normalizePromo(b.code);if(!code||typeof b.active!=="boolean")throw fail(400,"Invalid promotion.");const result=await db.query("update creatorvex.billing_promos set active=$2 where code=$1 returning code",[code,b.active]);if(!result.rowCount)throw fail(404,"Code not found.");return res.json({ok:true})}
 const p=promoInput(b);const result=await db.query("insert into creatorvex.billing_promos(code,kind,percent_off,cycles,max_uses,expires_at) values($1,$2,$3,$4,$5,$6) on conflict do nothing returning code",[p.code,p.kind,p.percent,p.cycles,p.max,p.expires]);if(!result.rowCount)throw fail(409,"This code already exists. Pause it or create a new code.");res.json({ok:true})});
 app.post("/api/billing/quote",async(req,res)=>{const b=req.body||{},code=normalizePromo(b.promoCode);res.json(await quotePromo(db,req.shop,b.kind,b.quantity,code,{test:await billingMode(req)}))});
 const shopPattern=/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
 const selectedShop=req=>{const shop=req.query.shop??req.body?.shop;if(typeof shop!=="string"||!shopPattern.test(shop))throw fail(400,"Choose a store.");return shop};
 async function readThread(shop,role){
  const column=role==="admin"?"admin_read_at":"merchant_read_at";
  return reserve(shop,async c=>{const {rows:[t]}=await c.query("select status,contact_email,contact_updated_at from creatorvex.support_threads where shop=$1",[shop]);const {rows}=await c.query("select id,sender,body,created_at from (select id,sender,body,created_at from creatorvex.support_messages where shop=$1 order by created_at desc,id desc limit 200) recent order by created_at,id",[shop]);if(t){const seen=rows.at(-1)?.created_at||null;await c.query("update creatorvex.support_threads set "+column+"=greatest("+column+",coalesce($2::timestamptz,'-infinity'),case when $3 then coalesce(contact_updated_at,'-infinity') else '-infinity' end) where shop=$1",[shop,seen,role==="admin"])}return {status:t?.status||"open",messages:rows,contactEmail:t?.contact_email||null}})
 }
 async function send(shop,role,body){
  const msg=typeof body==="string"?body.trim():"";if(!msg||msg.length>3000)throw fail(400,"Enter a message of 1–3000 characters.");
  await reserve(shop,async c=>{const {rows:[a]}=await c.query("select shop from creatorvex.shop_accounts where shop=$1 and uninstalled_at is null",[shop]);if(!a)throw fail(404,"Store not found.");const {rows:[n]}=await c.query("select count(*)::int as n from creatorvex.support_messages where shop=$1 and sender=$2 and created_at>now()-interval '1 minute'",[shop,role]);if(n.n>=10)throw fail(429,"Too many messages. Try again shortly.");
   await c.query("insert into creatorvex.support_threads(shop) values($1) on conflict(shop) do update set status='open',updated_at=now()",[shop]);await c.query("insert into creatorvex.support_messages(shop,sender,body) values($1,$2,$3)",[shop,role,msg]);
  });return {ok:true}
 }
 app.get("/api/support",async(req,res)=>{res.json(await readThread(req.shop,"merchant"))});
 app.post("/api/support",async(req,res)=>{await account(req);res.json(await send(req.shop,"merchant",req.body?.body))});
 app.post("/api/support/contact",async(req,res)=>{
  const email=normalizeContactEmail(req.body?.email);await account(req);
  await reserve(req.shop,async c=>{
   const {rows:[t]}=await c.query("select contact_email,contact_updated_at from creatorvex.support_threads where shop=$1",[req.shop]);
   if((t?.contact_email||null)===email)return;
   if(t?.contact_updated_at&&Date.now()-new Date(t.contact_updated_at).getTime()<5000)throw fail(429,"Please wait a moment before changing your email.");
   await c.query("insert into creatorvex.support_threads(shop,contact_email,contact_updated_at) values($1,$2,now()) on conflict(shop) do update set contact_email=excluded.contact_email,contact_updated_at=now(),updated_at=now(),status=case when excluded.contact_email is not null then 'open' else creatorvex.support_threads.status end",[req.shop,email]);
  });res.json({contactEmail:email})
 });
 app.get("/api/support/unread",async(req,res)=>{const {rows:[r]}=await db.query("select count(*)::int as unread from creatorvex.support_messages m join creatorvex.support_threads t on t.shop=m.shop where m.shop=$1 and m.sender='admin' and m.created_at>t.merchant_read_at",[req.shop]);res.json(r)});
 app.get("/api/admin/support",async(req,res)=>{await owner(req);const {rows}=await db.query("select t.shop,t.status,t.updated_at,t.contact_email,a.store_name,(select body from creatorvex.support_messages m where m.shop=t.shop order by m.created_at desc,m.id desc limit 1) as preview,(exists(select 1 from creatorvex.support_messages m where m.shop=t.shop and m.sender='merchant' and m.created_at>t.admin_read_at) or coalesce(t.contact_updated_at>t.admin_read_at,false)) as unread from creatorvex.support_threads t join creatorvex.shop_accounts a on a.shop=t.shop where a.uninstalled_at is null order by t.updated_at desc limit 200");res.json({threads:rows})});
 app.get("/api/admin/support/thread",async(req,res)=>{await owner(req);res.json(await readThread(selectedShop(req),"admin"))});
 app.post("/api/admin/support/thread",async(req,res)=>{await owner(req);const shop=selectedShop(req);if(req.body?.action==="close"){await db.query("update creatorvex.support_threads set status='closed' where shop=$1",[shop]);return res.json({ok:true})}res.json(await send(shop,"admin",req.body?.body))});
}
