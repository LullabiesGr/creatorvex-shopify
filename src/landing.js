// Public landing only. Installation and all access grants remain Shopify-managed.
const handlePattern=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export function normalizeStore(raw){
 if(typeof raw!=="string"||raw.length>500)return null;
 const value=raw.trim().toLowerCase();
 if(handlePattern.test(value))return value;
 if(value.startsWith("www."))return null;
 let url;try{url=new URL(/^https?:\/\//.test(value)?value:"https://"+value)}catch{return null}
 if(url.protocol!=="https:"&&url.protocol!=="http:"||url.username||url.password||url.port)return null;
 if(url.hostname==="admin.shopify.com"){
  const match=url.pathname.match(/^\/store\/([^/]+)(?:\/|$)/);
  return match&&handlePattern.test(match[1])?match[1]:null;
 }
 const match=url.hostname.match(/^([a-z0-9-]+)\.myshopify\.com$/);
 return match&&handlePattern.test(match[1])?match[1]:null;
}
export function installDestination(store,key){
 if(!handlePattern.test(store||"")||typeof key!=="string"||!/^[a-zA-Z0-9_-]+$/.test(key))throw Error("Invalid installation destination.");
 return "https://admin.shopify.com/store/"+store+"/oauth/install?client_id="+encodeURIComponent(key);
}
export function isEmbeddedEntry(query){
 return typeof query.shop==="string"&&/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(query.shop)||typeof query.host==="string"&&/^[A-Za-z0-9_=-]{1,512}$/.test(query.host);
}
