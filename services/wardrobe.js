// Look indices: complexion, hairstyle, hair colour, eyes, facial hair, glasses,
// then hat, shirt, pants, shoes, watch and chain.
// Apparel codes: slots 0..3 (hat..shoes) use 0 classic, 1..paidNations paid styles;
// slots 4..5 (watch, chain) use non-overlapping IDs 100 + (slot - 4) * 16 + choice.
const defaultSizes=[6,6,5,4,3,3,3,3,3,3,3,3];
const prices=require('../catalog.seed.json').wardrobe.prices;
function quote(look,owned=[],config=null){
  const sizes=Array.isArray(config?.choices) && config.choices.length===12 &&
    config.choices.every(list=>Array.isArray(list) && list.length>0)
    ? config.choices.map(list=>list.length)
    : defaultSizes;
  if(!Array.isArray(look) || (look.length!==0 && look.length!==10 && look.length!==sizes.length)) return null;
  const normalized=look.length===10 ? [...look,0,0] : look;
  if(normalized.some((v,i)=>!Number.isInteger(v)||v<0||v>=sizes[i])) return null;
  const slotPrices=Array.isArray(config?.prices) && config.prices.length===6 ? config.prices : prices;
  const currency=config?.currency==='Rubies' ? 'Rubies' : 'Coins';
  const paidNations=Math.max(1,(Array.isArray(config?.nations) && config.nations.length>=2 ? config.nations.length : 3)-1);
  const items=[];
  let cost=0;
  normalized.slice(6).forEach((choice,slot)=>{
    const id=slot<4 ? slot*paidNations+choice : 100+(slot-4)*16+choice;
    if(choice && !owned.includes(id)){
      items.push(id);
      cost+=slotPrices[slot];
    }
  });
  return {items,cost,currency};
}
module.exports={prices,quote};
