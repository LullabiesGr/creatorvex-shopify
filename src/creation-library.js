const fail=(message)=>Object.assign(Error(message),{statusCode:400});
export const PAGE_SIZE=12;
export function libraryQuery(query){
 const raw=query.page??"1";
 if(typeof raw!=="string"||!/^[1-9]\d{0,4}$/.test(raw)||Number(raw)>10000)throw fail("Invalid page.");
 const productId=query.productId??null;
 if(productId!==null&&(typeof productId!=="string"||!/^gid:\/\/shopify\/Product\/\d{1,24}$/.test(productId)))throw fail("Invalid product.");
 const search=query.q??"";if(typeof search!=="string"||search.length>150)throw fail("Invalid search.");
 return {page:Number(raw),offset:(Number(raw)-1)*PAGE_SIZE,productId,search:search.trim()};
}
export const productDirectorySql=String.raw`with assets as (
 select c.product->>'id' as product_id,c.product->>'title' as title,c.product->'images'->>0 as image,j.created_at,'video' as kind
 from creatorvex.jobs j join creatorvex.concept_sets c on c.id=j.concept_set_id and c.shop=j.shop where j.shop=$1
 union all
 select c.product->>'id',c.product->>'title',c.product->'images'->>0,p.created_at,'image'
 from creatorvex.scene_previews p join creatorvex.concept_sets c on c.id=p.concept_set_id and c.shop=p.shop
 where p.shop=$1 and p.status='completed' and p.image_bytes is not null
), grouped as (
 select product_id,(array_agg(title order by created_at desc))[1] as title,(array_agg(image order by created_at desc) filter(where image is not null))[1] as image,
 count(*) filter(where kind='video')::int as videos,count(*) filter(where kind='image')::int as images,max(created_at) as latest
 from assets where product_id is not null group by product_id
)
select * from grouped where ($2='' or strpos(lower(coalesce(title,'')),lower($2))>0) order by latest desc,product_id limit $3 offset $4`;
export function pageResult(rows,page){return {page,hasNext:rows.length>PAGE_SIZE,items:rows.slice(0,PAGE_SIZE)}}
