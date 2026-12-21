const mongoose=require('mongoose');
const defaults=require('../catalog.seed.json');
const Settings=mongoose.model('DominoSettings',new mongoose.Schema({
  _id:String,dailyCoins:{type:[Number],default:undefined},roundReward:Number,winBonus:Number,bots:[String],
  themes:[mongoose.Schema.Types.Mixed],effects:[mongoose.Schema.Types.Mixed]
},{collection:'domino_settings'}));
const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
async function catalog(){
  const c=await Settings.findById('shop').lean() || await Settings.findOneAndUpdate(
    {_id:'shop'},{$setOnInsert:defaults},{upsert:true,new:true}).lean();
  if(c.dailyCoins===undefined){
    const updated=await Settings.findOneAndUpdate({_id:'shop',dailyCoins:{$exists:false}},
      {$set:{dailyCoins:defaults.dailyCoins}},{new:true}).lean();
    c.dailyCoins=(updated||await Settings.findById('shop').lean()).dailyCoins;
  }
  if(!Array.isArray(c.dailyCoins)||c.dailyCoins.length!==7||!c.dailyCoins.every(n=>valid(n)&&n>0))
    throw Error('Invalid daily sign-in schedule');
  if(!valid(c.roundReward)||!valid(c.winBonus)||c.bots.length!==3) throw Error('Invalid rewards or practice seats');
  for(const kind of ['themes','effects']){
    const list=c[kind];
    if(list.length!==defaults[kind].length || !list[0].enabled || list[0].currency!=='free')
      throw Error('Invalid default artwork');
    for(const entry of list) {
      if(!entry || typeof entry.enabled!=='boolean' || typeof entry.name!=='string' || !entry.name.trim() ||
        !valid(entry.price) || !['free','Coins','Rubies'].includes(entry.currency) ||
        (entry.price===0)!==(entry.currency==='free')) throw Error('Invalid shop entry');
    }
  }
  return c;
}
// Old games predate per-round accounting. Preserve the rates they originally used.
function prior(rounds,wins){return rounds*10+wins*15;}
module.exports={catalog,prior};
