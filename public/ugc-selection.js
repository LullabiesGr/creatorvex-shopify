// Selection is derived only from ready creators returned by the authenticated API.
export function readyCreators(rows){
 return (Array.isArray(rows)?rows:[]).filter(c=>c&&typeof c.id==="string"&&c.status==="completed"&&typeof c.image_url==="string"&&c.image_url.length>0);
}
export function chooseReadyCreator(rows,currentId,preferredId){
 const available=readyCreators(rows);
 return available.find(c=>c.id===currentId)||available.find(c=>c.id===preferredId)||available[0]||null;
}
export function ugcRequest(avatar,language,environment,style,customPrompt){
 if(!readyCreators([avatar]).length)throw Error("Select or create an AI creator first.");
 if(!["English","Greek","Spanish","French","German","Italian"].includes(language)||!["home","studio","outdoors","office","bathroom"].includes(environment)||!["natural","review","tutorial","energetic","premium"].includes(style))throw Error("Choose language, environment and presentation style.");
 const result={creator:{id:avatar.id,language,environment,style}};
 if(customPrompt!==undefined){
  if(typeof customPrompt!=="string"||!customPrompt.trim()||customPrompt.trim().length>2000)throw Error("Enter a prompt of 1–2000 characters.");
  result.customPrompt=customPrompt.trim();
 }
 return result;
}
