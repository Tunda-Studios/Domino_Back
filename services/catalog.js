const mongoose=require('mongoose');
const defaults=require('../catalog.seed.json');
const Settings=mongoose.model('DominoSettings',new mongoose.Schema({
  _id:String,dailyCoins:{type:[Number],default:undefined},roundReward:Number,winBonus:Number,bots:[String],
  themes:[mongoose.Schema.Types.Mixed],effects:[mongoose.Schema.Types.Mixed],
  wardrobe:{type:mongoose.Schema.Types.Mixed,default:undefined},
  rubyPacks:{type:[mongoose.Schema.Types.Mixed],default:undefined}
},{collection:'domino_settings'}));
const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
async function backfill(c){
  if(c.dailyCoins===undefined){
    const updated=await Settings.findOneAndUpdate({_id:'shop',dailyCoins:{$exists:false}},
      {$set:{dailyCoins:defaults.dailyCoins}},{new:true}).lean();
    c.dailyCoins=(updated||await Settings.findById('shop').lean()).dailyCoins;
  }
  if(Array.isArray(c.effects) && c.effects.length===3){
    const updated=await Settings.findOneAndUpdate({_id:'shop','effects.3':{$exists:false}},
      {$push:{effects:{$each:defaults.effects.slice(3)}}},{new:true}).lean();
    c.effects=(updated||await Settings.findById('shop').lean()).effects;
  }
  if(c.wardrobe===undefined){
    const updated=await Settings.findOneAndUpdate({_id:'shop',wardrobe:{$exists:false}},
      {$set:{wardrobe:defaults.wardrobe}},{new:true}).lean();
    c.wardrobe=(updated||await Settings.findById('shop').lean()).wardrobe;
  }
  if(c.rubyPacks===undefined){
    const updated=await Settings.findOneAndUpdate({_id:'shop',rubyPacks:{$exists:false}},
      {$set:{rubyPacks:defaults.rubyPacks}},{new:true}).lean();
    c.rubyPacks=(updated||await Settings.findById('shop').lean()).rubyPacks;
  }
  return c;
}
async function catalog(){
  const c=await backfill(await Settings.findById('shop').lean() || await Settings.findOneAndUpdate(
    {_id:'shop'},{$setOnInsert:defaults},{upsert:true,new:true}).lean());
  if(!Array.isArray(c.dailyCoins)||c.dailyCoins.length!==7||!c.dailyCoins.every(n=>valid(n)&&n>0))
    throw Error('Invalid daily sign-in schedule');
  if(!valid(c.roundReward)||!valid(c.winBonus)||c.bots.length!==3) throw Error('Invalid rewards or practice seats');
  for(const kind of ['themes','effects']){
    const list=c[kind];
    if(!Array.isArray(list)||list.length!==defaults[kind].length || !list[0].enabled || list[0].currency!=='free')
      throw Error('Invalid default artwork');
    for(const entry of list) {
      if(!entry || typeof entry.enabled!=='boolean' || typeof entry.name!=='string' || !entry.name.trim() ||
        !valid(entry.price) || !['free','Coins','Rubies'].includes(entry.currency) ||
        (entry.price===0)!==(entry.currency==='free')) throw Error('Invalid shop entry');
    }
  }
  if(!c.wardrobe || !['Coins','Rubies'].includes(c.wardrobe.currency) ||
    !Array.isArray(c.wardrobe.prices) || c.wardrobe.prices.length!==4 ||
    !c.wardrobe.prices.every(n=>valid(n)&&n>0)) throw Error('Invalid wardrobe pricing');
  if(!Array.isArray(c.rubyPacks) || !c.rubyPacks.length) throw Error('Invalid ruby packs');
  const seenPacks=new Set();
  for(const pack of c.rubyPacks){
    if(!pack || typeof pack.id!=='string' || !pack.id.trim() || seenPacks.has(pack.id) ||
      typeof pack.enabled!=='boolean' || !valid(pack.amount) || pack.amount<=0)
      throw Error('Invalid ruby pack entry');
    seenPacks.add(pack.id);
  }
  return c;
}
// Old games predate per-round accounting. Preserve the rates they originally used.
function prior(rounds,wins){return rounds*10+wins*15;}
module.exports={catalog,prior};
