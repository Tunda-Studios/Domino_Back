// Look indices: complexion, hairstyle, hair colour, eyes, facial hair, glasses,
// then hat, shirt, pants, shoes, watch, chain and bangles.
// Apparel codes: slots 0..3 (hat..shoes) use 0 classic, 1..paidNations paid styles;
// slots 4..6 use non-overlapping IDs 100 + (slot - 4) * 16 + choice.
const defaultSizes=require('../catalog.seed.json').wardrobe.choices.map(list=>list.length);
const prices=require('../catalog.seed.json').wardrobe.prices;
// Optional index 13 is a free character type, outside the priced wardrobe catalog.
const characterTypes=Object.freeze(['Male','Female']);
function normalize(look,previous=[]){
  if(!Array.isArray(look) || ![10,12,13].includes(look.length)) return look;
  const result=[...look,...defaultSizes.slice(look.length).map((_,i)=>previous?.[look.length+i]??0)];
  if(previous?.length===14) result.push(previous[13]);
  return result;
}
function quote(look,owned=[],config=null){
  const sizes=Array.isArray(config?.choices) && config.choices.length===defaultSizes.length &&
    config.choices.every(list=>Array.isArray(list) && list.length>0)
    ? config.choices.map(list=>list.length)
    : defaultSizes;
  let normalized=normalize(look);
  if(Array.isArray(normalized) && normalized.length===14){
    const type=normalized[13];
    if(!Number.isInteger(type) || type<0 || type>=characterTypes.length)return null;
    normalized=normalized.slice(0,13);
  }
  if(!Array.isArray(normalized) || (normalized.length!==0 && normalized.length!==sizes.length)) return null;
  if(normalized.some((v,i)=>!Number.isInteger(v)||v<0||v>=sizes[i])) return null;
  const slotPrices=Array.isArray(config?.prices) && config.prices.length===prices.length ? config.prices : prices;
  const currency=config?.currency==='Rubies' ? 'Rubies' : 'Coins';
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
module.exports={prices,quote,normalize,characterTypes};
