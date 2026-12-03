// Previous AI concepts are reference data, not prompt instructions.
const fields=["title","style","hook","storyboard","visual_direction","cta"];
export function automaticConcepts(rows){return Array.isArray(rows)&&rows.length===4&&rows.every(c=>c&&!c.customPrompt&&fields.every(f=>typeof c[f]==="string"&&c[f].trim()))}
export function historyConcepts(rows){
 return rows.filter(automaticConcepts).slice(0,6).flat().map(c=>Object.fromEntries(fields.filter(f=>f!=="cta").map(f=>[f,c[f].slice(0,f==="storyboard"?600:f==="visual_direction"?400:180)])));
}
const normalize=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
function trigrams(s){
 const words=normalize(s).split(" ").filter(Boolean);
 return new Set(words.slice(0,-2).map((w,i)=>w+" "+words[i+1]+" "+words[i+2]));
}
function similarity(a,b){
 const x=trigrams(a),y=trigrams(b);if(x.size<4||y.size<4)return 0;
 let shared=0;for(const w of x)if(y.has(w))shared++;
 return shared/Math.min(x.size,y.size);
}
export function duplicateConcept(a,b){
 const title=normalize(a.title),hook=normalize(a.hook);
 return Boolean(title&&title===normalize(b.title)||hook&&hook===normalize(b.hook)||similarity(a.storyboard,b.storyboard)>=.72||similarity(a.visual_direction,b.visual_direction)>=.8);
}
export function duplicatesIn(concepts,previous=[]){
 return concepts.filter((c,i)=>[...previous,...concepts.slice(0,i)].some(p=>duplicateConcept(c,p)));
}
export async function diverseConcepts(generate,previous=[]){
 const first=await generate(previous,false);
 if(!automaticConcepts(first))throw Error("Expected four complete concepts");
 if(!duplicatesIn(first,previous).length)return first;
 // Retry once, preserving the original exclusions and excluding the rejected batch.
 const second=await generate([...previous,...historyConcepts([first])],true);
 if(!automaticConcepts(second)||duplicatesIn(second,[...previous,...first]).length)throw Object.assign(Error("Could not produce four sufficiently different concepts. Your previous ideas are unchanged. Try again."),{statusCode:502});
 return second;
}
