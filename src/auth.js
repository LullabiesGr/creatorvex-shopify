import jwt from "jsonwebtoken";
export function validateShopifyToken(token,clientId,secret){
  if(!token)throw new Error("missing_bearer");
  let p;
  try{p=jwt.verify(token,secret.trim(),{algorithms:["HS256"],audience:clientId.trim(),clockTolerance:5})}
  catch(e){
    if(e.name==="TokenExpiredError")throw new Error("expired_token");
    if(e.name==="NotBeforeError")throw new Error("token_not_active");
    if(e.message.startsWith("jwt audience invalid"))throw new Error("client_id_mismatch");
    if(e.message==="invalid signature")throw new Error("client_secret_mismatch");
    throw new Error("invalid_token");
  }
  if(typeof p!=="object"||!Number.isFinite(p.exp)||!Number.isFinite(p.nbf))throw new Error("missing_time_claims");
  let dest,iss;
  try{dest=new URL(p.dest);iss=new URL(p.iss)}catch{throw new Error("invalid_shop_claims")}
  const shop=dest.hostname;
  if(dest.protocol!=="https:"||iss.protocol!=="https:"||dest.hostname!==iss.hostname||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)||dest.port||iss.port||dest.username||dest.password||iss.username||iss.password)throw new Error("invalid_shop_claims");
  return shop;
}
