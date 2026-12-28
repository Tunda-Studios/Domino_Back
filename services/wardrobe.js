// Look indices: complexion, hairstyle, hair colour, eyes, facial hair, glasses,
// then hat, shirt, pants and shoes. Apparel codes: 0 classic, 1..paidNations paid styles.
const defaultSizes=[6,6,5,4,3,3,3,3,3,3];
const prices=require('../catalog.seed.json').wardrobe.prices;
function quote(look,owned=[],config=null){
  const sizes=Array.isArray(config?.choices) && config.choices.length===10 &&
    config.choices.every(list=>Array.isArray(list) && list.length>0)
    ? config.choices.map(list=>list.length)
    : defaultSizes;
  if(!Array.isArray(look) || (look.length!==0 && look.length!==sizes.length) ||
     look.some((v,i)=>!Number.isInteger(v)||v<0||v>=sizes[i]))return null;
  const slotPrices=Array.isArray(config?.prices) && config.prices.length===4 ? config.prices : prices;
  const currency=config?.currency==='Rubies' ? 'Rubies' : 'Coins';
  const paidNations=Math.max(1,(Array.isArray(config?.nations) && config.nations.length>=2 ? config.nations.length : 3)-1);
  const items=[];
  let cost=0;
  look.slice(6).forEach((country,slot)=>{
    const id=slot*paidNations+country;
    if(country && !owned.includes(id)){
      items.push(id);
      cost+=slotPrices[slot];
    }
  });
  return {items,cost,currency};
}
module.exports={prices,quote};
