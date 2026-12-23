// Look indices: complexion, hairstyle, hair colour, eyes, facial hair, glasses,
// then hat, shirt, pants and shoes. Apparel codes: 0 classic, 1 Barbados, 2 Jamaica.
const sizes=[6,6,5,4,3,3,3,3,3,3];
const prices=[10,15,15,10];
function quote(look,owned=[],config=null){
  if(!Array.isArray(look) || (look.length!==0 && look.length!==sizes.length) ||
     look.some((v,i)=>!Number.isInteger(v)||v<0||v>=sizes[i]))return null;
  const slotPrices=Array.isArray(config?.prices) && config.prices.length===4 ? config.prices : prices;
  const currency=config?.currency==='Rubies' ? 'Rubies' : 'Coins';
  const items=[];
  let cost=0;
  look.slice(6).forEach((country,slot)=>{
    const id=slot*2+country;
    if(country && !owned.includes(id)){
      items.push(id);
      cost+=slotPrices[slot];
    }
  });
  return {items,cost,currency};
}
module.exports={prices,quote};
