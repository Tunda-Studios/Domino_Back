// Look indices: complexion, hairstyle, hair colour, eyes, facial hair, glasses,
// then hat, shirt, pants, shoes, watch, chain and bangles.
// Apparel codes: slots 0..3 (hat..shoes) use 0 classic, 1..paidNations paid styles;
// slots 4..6 use non-overlapping IDs 100 + (slot - 4) * 16 + choice.
// Slots 0-12 are the shared appearance format. Slot 13 is a free character type.
const lookSize=13;
function normalize(look,previous=[]){
  if(!Array.isArray(look) || ![10,12,13].includes(look.length)) return look;
  const result=look.slice();
  while(result.length<lookSize)result.push(previous?.[result.length]??0);
  if(previous?.length===14) result.push(previous[13]);
  return result;
}
function quote(look,owned=[],config=null){
  if(!Array.isArray(config?.choices) || config.choices.length!==lookSize ||
     !Array.isArray(config.prices) || config.prices.length!==lookSize-6 ||
     !config.prices.every(p=>Number.isSafeInteger(p) && p>0) ||
     !Array.isArray(config.characterTypes) || !['Coins','Rubies'].includes(config.currency))return null;
  const sizes=config.choices.map(list=>list.length);
  let normalized=normalize(look);
  if(Array.isArray(normalized) && normalized.length===14){
    const type=normalized[13];
    if(!Number.isInteger(type) || type<0 || type>=config.characterTypes.length)return null;
    normalized=normalized.slice(0,13);
  }
  if(!Array.isArray(normalized) || (normalized.length!==0 && normalized.length!==sizes.length)) return null;
  if(normalized.some((v,i)=>!Number.isInteger(v)||v<0||v>=sizes[i])) return null;
  const {prices:slotPrices,currency}=config;
  const items=[];
  let cost=0;
  normalized.slice(6).forEach((choice,slot)=>{
    // IDs 1..8 are permanent. Never derive ownership from the catalog length.
    const id=slot>=4 ? 100+(slot-4)*16+choice :
      choice<=2 ? slot*2+choice : 1000+slot*100+choice;
    if(choice && !owned.includes(id)){
      items.push(id);
      cost+=slotPrices[slot];
    }
  });
  return {items,cost,currency};
}
module.exports={quote,normalize};
