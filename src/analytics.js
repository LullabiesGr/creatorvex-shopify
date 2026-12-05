import {proxyShop} from "./billing.js";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validEvent(b){
 return b&&typeof b.playId==="string"&&uuid.test(b.playId)&&["play","complete","cart"].includes(b.event)&&typeof b.productId==="string"&&/^gid:\/\/shopify\/Product\/\d{1,20}$/.test(b.productId)&&typeof b.fileId==="string"&&/^gid:\/\/shopify\/Video\/\d{1,20}$/.test(b.fileId);
}
export function normalizeMetrics(row){
 const plays=Number(row.plays||0),completed=Number(row.completed||0),cart=Number(row.cart||0);
 return {plays,completed,cart,completionRate:plays?Math.round(completed*1000/plays)/10:0,cartRate:plays?Math.round(cart*1000/plays)/10:0};
}
export function installAnalytics(app,{db,currentPlan}){
 const limits=new Map();
 function allow(shop){const now=Date.now(),prev=limits.get(shop);if(!prev||prev.until<now){if(limits.size>2000)limits.clear();limits.set(shop,{until:now+60000,count:1});return true}return ++prev.count<=600}
 app.post("/proxy/showcase-event",async(req,res)=>{
  const shop=proxyShop(req.originalUrl,process.env.SHOPIFY_API_SECRET.trim());
  if(!shop)return res.sendStatus(401);
  const b=req.body;if(!validEvent(b)||!allow(shop))return res.sendStatus(400);
  const args=[shop,b.playId,b.productId,b.fileId];
  if(b.event==="play"){
   await db.query("insert into creatorvex.showcase_plays(shop,play_id,product_id,file_id) select $1,$2,$3,$4 where exists(select 1 from creatorvex.jobs j join creatorvex.concept_sets s on s.id=j.concept_set_id join creatorvex.shop_accounts a on a.shop=j.shop where j.shop=$1 and j.status='completed' and j.shopify_file_id=$4 and s.product->>'id'=$3 and a.uninstalled_at is null) on conflict do nothing",args);
  }else{
   const col=b.event==="complete"?"completed_at":"cart_added_at";
   await db.query("update creatorvex.showcase_plays set "+col+"=coalesce("+col+",now()) where shop=$1 and play_id=$2 and product_id=$3 and file_id=$4 and started_at>now()-interval '30 minutes'",args);
  }
  res.sendStatus(204);
 });
 app.get("/api/analytics",async(req,res)=>{
  const plan=await currentPlan(req);if(!plan.pro)return res.json({pro:false});
  const days=Number(req.query.days??30);if(![7,30,90].includes(days))return res.status(400).json({error:"Invalid date range."});
  const args=[req.shop,days],where="shop=$1 and started_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC' - ($2::int-1)*interval '1 day'";
  const metrics="count(*)::int as plays,count(completed_at)::int as completed,count(cart_added_at)::int as cart";
  const {rows:[totals]}=await db.query("select "+metrics+" from creatorvex.showcase_plays where "+where,args);
  const {rows:daily}=await db.query("select to_char(started_at at time zone 'UTC','YYYY-MM-DD') as day,"+metrics+" from creatorvex.showcase_plays where "+where+" group by 1 order by 1",args);
  const {rows:videos}=await db.query("select p.product_id,p.file_id,coalesce(max(s.product->>'title'),'Product video') as title,count(*)::int as plays,count(p.completed_at)::int as completed,count(p.cart_added_at)::int as cart from creatorvex.showcase_plays p left join lateral (select c.product from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id where j.shop=p.shop and j.shopify_file_id=p.file_id limit 1) s on true where p."+where+" group by p.product_id,p.file_id order by plays desc limit 50",args);
  const {rows:purchaseRows}=await db.query("select p.file_id,p.product_id,o.currency,count(*)::int as orders,sum(o.amount)::text as revenue from creatorvex.showcase_purchases o join creatorvex.showcase_plays p on p.shop=o.shop and p.play_id=o.play_id where p."+where+" group by p.file_id,p.product_id,o.currency",args);
  const {rows:[converted]}=await db.query("select count(distinct p.play_id)::int as converted from creatorvex.showcase_purchases o join creatorvex.showcase_plays p on p.shop=o.shop and p.play_id=o.play_id where p."+where,args);
  const purchaseStats=rows=>{const currencies={};let purchases=0;for(const r of rows){purchases+=Number(r.orders);if(r.currency&&r.revenue!==null){const c=currencies[r.currency]||={amount:0,orders:0};c.amount+=Number(r.revenue);c.orders+=Number(r.orders)}}return {purchases,revenue:Object.entries(currencies).map(([currency,c])=>({currency,amount:c.amount,average:c.amount/c.orders}))}};
  const metricsTotal=normalizeMetrics(totals);
  res.json({pro:true,days,totals:{...metricsTotal,...purchaseStats(purchaseRows),purchaseRate:metricsTotal.plays?Math.round(Number(converted.converted)*1000/metricsTotal.plays)/10:0},daily:daily.map(r=>({day:r.day,...normalizeMetrics(r)})),videos:videos.map(r=>({title:r.title,productId:r.product_id,fileId:r.file_id,...normalizeMetrics(r),...purchaseStats(purchaseRows.filter(o=>o.file_id===r.file_id&&o.product_id===r.product_id))}))});
 });
}
