// Friendly defaults and shared, testable resolution of preset/custom inputs.
export const CUSTOM="__custom__",AUTO="__auto__";
export const CREATOR_OPTIONS=Object.freeze({
 appearance:{label:"Overall look",max:300,choices:["Natural / everyday","Beauty influencer","Fashion model","Sporty / fitness","Professional / business","Luxury / elegant","Alternative / edgy","Mature / sophisticated","Friendly lifestyle creator"]},
 skinTone:{label:"Skin tone",max:100,choices:["Very fair","Fair","Light","Medium","Olive","Tan","Brown","Deep brown"]},
 eyeColor:{label:"Eye color",max:100,choices:["Brown","Dark brown","Hazel","Blue","Green","Gray"]},
 hairColor:{label:"Hair color",max:100,choices:["Black","Dark brown","Light brown","Blonde","Platinum blonde","Auburn","Red","Gray / silver","Salt and pepper","Colorful / dyed"]},
 hair:{label:"Hair style",max:200,choices:["Long straight","Long wavy","Long curly","Shoulder-length","Bob","Pixie cut","Short textured","Short fade","Buzz cut","Natural afro","Braids","Ponytail","Bun","Bald / shaved"]},
 clothing:{label:"Clothing style",max:200,choices:["Casual everyday","Smart casual","Minimal / neutral","Business formal","Luxury / elegant","Streetwear","Athleisure / gym","Bohemian","Summer / resort"]}
});
export const AGE_PRESETS=[18,21,25,30,35,40,45,50,55,60,65,70,80];
export function resolveCharacteristic(key,choice,custom=""){
 const config=CREATOR_OPTIONS[key];
 if(!config)throw Error("Unknown creator characteristic.");
 if(choice===AUTO)return "";
 if(choice===CUSTOM){
  if(typeof custom!=="string"||!custom.trim()||custom.trim().length>config.max)throw Error("Enter a custom "+config.label.toLowerCase()+" (up to "+config.max+" characters).");
  return custom.trim();
 }
 if(!config.choices.includes(choice))throw Error("Choose a valid "+config.label.toLowerCase()+".");
 return choice;
}
export function resolveAge(choice,custom){
 const raw=choice===CUSTOM?custom:choice;
 if(typeof raw!=="string"&&typeof raw!=="number")throw Error("Choose an adult age.");
 if(!String(raw).trim()||!Number.isInteger(Number(raw))||Number(raw)<18||Number(raw)>100)throw Error("Enter an adult age from 18 to 100.");
 if(choice!==CUSTOM&&!AGE_PRESETS.includes(Number(raw)))throw Error("Choose a valid age.");
 return Number(raw);
}
