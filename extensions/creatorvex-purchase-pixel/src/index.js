import {register} from '@shopify/web-pixels-extension';
register(({analytics,settings})=>{
 const send=payload=>fetch('https://creatorvex.afterwin.co/pixel/purchase-event',{method:'POST',body:JSON.stringify({...payload,shop:settings.shop,token:settings.token}),keepalive:true}).catch(()=>{});
 let pending=Promise.resolve();
 analytics.subscribe('creatorvex:video_play',event=>{
  const d=event.customData||{};
  pending=pending.then(()=>send({event:'play',clientId:event.clientId,playId:d.playId,productId:d.productId,fileId:d.fileId}));
 });
 analytics.subscribe('checkout_completed',event=>{
  const c=event.data?.checkout;
  if(!c?.order?.id||!event.clientId)return;
  const productIds=[...new Set((c.lineItems||[]).map(l=>l.variant?.product?.id).filter(Boolean))].slice(0,100);
  if(!productIds.length)return;
  pending=pending.then(()=>send({event:'purchase',clientId:event.clientId,orderId:c.order.id,productIds,amount:c.totalPrice?.amount,currency:c.totalPrice?.currencyCode}));
 });
});
