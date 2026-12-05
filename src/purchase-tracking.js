import {createHmac,timingSafeEqual} from "node:crypto";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const shopRe=/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const productRe=/^gid:\/\/shopify\/Product\/\d{1,20}$/;
const videoRe=/^gid:\/\/shopify\/Video\/\d{1,20}$/;
const hmac=(...parts)=>createHmac("sha256",process.env.SHOPIFY_API_SECRET.trim()).update(JSON.stringify(parts)).digest("hex");
const tokenFor=shop=>hmac("purchase-pixel-v1",shop);
function validToken(shop,token){return typeof token==="string"&&/^[a-f0-9]{64}$/.test(token)&&timingSafeEqual(Buffer.from(token),Buffer.from(tokenFor(shop)))}
const gid=(kind,v)=>typeof v==="string"&&/^\d{1,20}$/.test(v)?"gid://shopify/"+kind+"/"+v:v;
export function purchasePayload(b){
 if(!b||typeof b.clientId!=="string"||!b.clientId||b.clientId.length>200)return null;
 if(b.event==="play")return uuid.test(b.playId||"")&&productRe.test(b.productId||"")&&videoRe.test(b.fileId||"")?b:null;
 if(b.event!=="purchase"||typeof b.orderId!=="string"||!/^gid:\/\/shopify\/Order\/\d{1,20}$/.test(gid("Order",b.orderId))||!Array.isArray(b.productIds)||b.productIds.length>100)return null;
 const productIds=[...new Set(b.productIds.map(v=>gid("Product",v)).filter(v=>typeof v==="string"&&productRe.test(v)))];
 if(!productIds.length)return null;
 const amount=Number(b.amount),validMoney=b.amount!=null&&Number.isFinite(amount)&&amount>=0&&amount<1e11&&typeof b.currency==="string"&&/^[A-Z]{3}$/.test(b.currency);
 return {...b,orderId:gid("Order",b.orderId),productIds,amount:validMoney?amount:null,currency:validMoney?b.currency:null};
}
// Coalesce simultaneous app opens and back off when scopes/extension aren't ready.
export function createPixelProvisioner(admin,{now=Date.now,successTtl=600000,retryTtl=60000}={}){
 const cache=new Map();
 async function provision(req){
  const wanted={shop:req.shop,token:tokenFor(req.shop)};
  let current;
  try{current=(await admin(req,"{webPixel{id settings}}",{})).webPixel}catch{}
  if(current?.id){
   let settings=current.settings;
   if(typeof settings==="string")try{settings=JSON.parse(settings)}catch{settings=null}
   if(settings?.shop===wanted.shop&&settings?.token===wanted.token)return true;
  }
  const query=current?.id?"mutation($id:ID!,$pixel:WebPixelInput!){webPixelUpdate(id:$id,webPixel:$pixel){webPixel{id} userErrors{message}}}":"mutation($pixel:WebPixelInput!){webPixelCreate(webPixel:$pixel){webPixel{id} userErrors{message}}}";
  const data=await admin(req,query,{pixel:{settings:JSON.stringify(wanted)},...(current?.id?{id:current.id}:{})});
  const result=data.webPixelUpdate||data.webPixelCreate;
  return Boolean(result?.webPixel?.id&&!result.userErrors?.length);
 }
 function ensure(req){
  const old=cache.get(req.shop);
  if(old&&(old.pending||old.until>now()))return old.promise;
  if(cache.size>=2000){for(const [shop,value] of cache){if(!value.pending&&value.until<=now())cache.delete(shop)}if(cache.size>=2000)return Promise.resolve(false)}
  const entry={pending:true,until:0,promise:null};
  entry.promise=Promise.resolve().then(()=>provision(req)).catch(()=>false).then(ok=>{
   entry.pending=false;entry.until=now()+(ok?successTtl:retryTtl);
   if(!ok)console.warn("CreatorVex purchase pixel provisioning unavailable");
   return ok;
  });
  cache.set(req.shop,entry);return entry.promise;
 }
 ensure.clear=shop=>cache.delete(shop);
 return ensure;
}

export function installPurchaseTracking(app,{db,currentPlan,admin,textParser}){
 const ensurePixel=createPixelProvisioner(admin);
 const limits=new Map();
 app.post("/pixel/purchase-event",textParser,async(req,res)=>{
  res.set("Access-Control-Allow-Origin","*");
  let raw;try{raw=typeof req.body==="string"?JSON.parse(req.body):req.body}catch{return res.sendStatus(400)}
  const shop=raw?.shop;if(typeof shop!=="string"||!shopRe.test(shop)||!validToken(shop,raw.token))return res.sendStatus(401);
  const now=Date.now(),l=limits.get(shop);if(!l||l.until<now){if(limits.size>2000)limits.clear();limits.set(shop,{until:now+60000,count:1})}else if(++l.count>600)return res.sendStatus(429);
  const b=purchasePayload(raw);if(!b)return res.sendStatus(400);
  const client=hmac("visitor",shop,b.clientId);
  if(b.event==="play"){
   await db.query("insert into creatorvex.showcase_plays(shop,play_id,product_id,file_id,client_hash) select $1,$2,$3,$4,$5 where exists(select 1 from creatorvex.jobs j join creatorvex.concept_sets s on s.id=j.concept_set_id join creatorvex.shop_accounts a on a.shop=j.shop where j.shop=$1 and j.status='completed' and j.shopify_file_id=$4 and s.product->>'id'=$3 and a.uninstalled_at is null) on conflict(shop,play_id) do update set client_hash=excluded.client_hash where showcase_plays.product_id=excluded.product_id and showcase_plays.file_id=excluded.file_id and showcase_plays.client_hash is null and showcase_plays.started_at>now()-interval '30 minutes'",[shop,b.playId,b.productId,b.fileId,client]);
  }else{
   await db.query("insert into creatorvex.showcase_purchases(shop,order_hash,play_id,amount,currency) select p.shop,$2,p.play_id,$5,$6 from creatorvex.showcase_plays p join creatorvex.shop_accounts a on a.shop=p.shop and a.uninstalled_at is null where p.shop=$1 and p.client_hash=$3 and p.product_id=any($4::text[]) and p.started_at>now()-interval '24 hours' order by p.started_at desc,p.play_id limit 1 on conflict(shop,order_hash) do nothing",[shop,hmac("order",shop,b.orderId),client,b.productIds,b.amount,b.currency]);
  }
  res.sendStatus(204);
 });
 // Retain the legacy endpoint for cached app assets; new UI provisions automatically.
 app.post("/api/analytics/enable-purchases",async(req,res)=>{
  if(!(await currentPlan(req)).pro)return res.status(403).json({error:"CreatorVex Pro required."});
  if(!await ensurePixel(req))return res.status(409).json({error:"Purchase tracking requires the released Shopify web pixel and approved permissions."});
  res.json({enabled:true});
 });
 // Short-lived pseudonymous attribution link; keep only aggregated purchase evidence.
 const cleanup=()=>db.query("update creatorvex.showcase_plays set client_hash=null where client_hash is not null and started_at<now()-interval '24 hours'").catch(()=>{});
 setInterval(cleanup,3600000).unref();
 return ensurePixel;
}

export async function redactPurchaseOrders(db,shop,orders){if(!Array.isArray(orders))return;const hashes=orders.slice(0,1000).map(id=>hmac("order",shop,gid("Order",String(id))));if(!hashes.length)return;await db.query("with erased as (delete from creatorvex.showcase_purchases where shop=$1 and order_hash=any($2::text[]) returning play_id) update creatorvex.showcase_plays set client_hash=null where shop=$1 and play_id in(select play_id from erased)",[shop,hashes]);}
