const router = require('express').Router();
const mongoose = require('mongoose');
const wardrobe=require('../services/wardrobe');
const Game = require('../models/game');
const billing = require('../services/storeBilling');

// Store purchases separately from the immutable outcome of each completed round.
const inventory = new mongoose.Schema({
  _id: String,
  dailyTotal:{type:Number,default:0},
  claimDay:Number, claimIndex:Number, claimAmount:Number,
  character:{type:[Number],default:undefined},
  clothing:{type:[Number],default:[]},
  seatThemes:{type:[Number],default:undefined},
  themes: {type:[Number],default:[]},
  owned: {type:[Number], default:[0]},
  equipped: {type:Number, default:0},
  spent: {type:Number, default:0}, // legacy spending came entirely from gameplay
  rubies: {type:Number, default:0},
  receipts: {type:[String],default:undefined}
});
inventory.index({receipts:1},{unique:true,sparse:true});
const Inventory = mongoose.model('FinisherInventory',inventory);
const {catalog,prior}=require('../services/catalog');
const free=list=>list.flatMap((entry,i)=>entry.currency==='free'?[i]:[]);
const union=(a,b)=>[...new Set([...a,...(b||[])])];
async function earnings(userId) {
  const [total]=await Game.aggregate([
    {$match:{'players.userId':userId,mode:'cutthroat',roundNumber:{$gt:0}}},
    {$unwind:'$players'},{$match:{'players.userId':userId}},
    {$group:{_id:null,coins:{$sum:{$ifNull:['$players.earnedCoins',{$add:[
      {$multiply:[prior(1,0),{$subtract:['$roundNumber',{$cond:[{$eq:['$phase','round_end']},0,1]}]}]},
      {$multiply:[prior(0,1),'$players.wins']}
    ]}]}}}}
  ]);
  return total?.coins||0;
}
const dayNumber=()=>Math.floor(Date.now()/86400000);
function daily(item,c,today=dayNumber()){
  const claimed=item?.claimDay>=today;
  const index=claimed ? item.claimIndex :
    item?.claimDay===today-1 ? (item.claimIndex+1)%c.dailyCoins.length : 0;
  return {index,claimed,amount:claimed?item.claimAmount:c.dailyCoins[index],
    resetAt:(today+1)*86400000,serverTime:Date.now()};
}

// Preserve fixed array lengths for clients that predate the bonus packs.
function effectCatalog(req,c) {
  const names=['Super Slam','Raise the Roof'];
  const count=req.query.packs==='5'?2:req.query.packs==='4'?1:0;
  const bonus=names.slice(0,count).map(name=>({name,enabled:true,price:0,currency:'free'}));
  return {...c,effects:[...c.effects,...bonus]};
}
function snapshot(item,earned,account,c) {
  const themes=union(free(c.themes),item?.themes);
  const owned=union(free(c.effects),item?.owned);
  return {character:item?.character||[],clothing:item?.clothing||[],clothingPrices:wardrobe.prices,
    catalog:c,prices:c.effects.map(e=>e.price),themePrices:c.themes.map(e=>e.price),
    themes,owned,seatThemes:item?.seatThemes,roundReward:c.roundReward,winBonus:c.winBonus,
    daily:daily(item,c),coins:earned+(item?.dailyTotal||0)-(item?.spent||0), rubies:item?.rubies||0,
    pack:billing.pack,account,stores:account?['google','apple'].filter(billing.configured):[],
    equipped:c.effects[item?.equipped]?item.equipped:0};
}
router.get('/',async(req,res)=>{
  const [earned,item,base]=await Promise.all([earnings(req.userId),Inventory.findById(req.userId),catalog()]);
  const c=effectCatalog(req,base);
  res.json(snapshot(item,earned,req.storeAccount,c));
});

router.post('/redeem',async(req,res)=>{
  const {store,proof}=req.body;
  if (!req.storeAccount || !billing.configured(store)) return res.sendStatus(403);
  let receipt;
  try { receipt=await billing.verify(store,proof,req.storeAccount); }
  catch { return res.status(422).json({error:'Store verification failed'}); }
  const _id=req.userId;
  await Inventory.init();
  await Inventory.updateOne({_id},{$setOnInsert:{owned:[0],equipped:0,spent:0,rubies:0}},{upsert:true});
  // A retry after a dropped response acknowledges the original credit.
  await Inventory.updateOne({_id,receipts:{$ne:receipt}},
    {$addToSet:{receipts:receipt},$inc:{rubies:billing.pack.amount}});
  res.json({verified:true});
});

router.post('/',async(req,res)=>{
  const {id,action,seatThemes}=req.body;
  const c=effectCatalog(req,await catalog());
  const theme=action==='buyTheme';
  const entry=(theme?c.themes:c.effects)[id];
  if((action==='daily'||action==='character') && !req.profile) return res.sendStatus(401);
  if(action!=='character' && action!=='daily' && action!=='themes' && (!['buyTheme','buy','equip'].includes(action) ||
     !Number.isInteger(id) || !entry?.enabled || (action!=='equip' && !entry.price)))
    return res.status(400).json({error:'Item unavailable'});
  const _id=req.userId;
  const earned=await earnings(_id);
  const current=await Inventory.findOneAndUpdate({_id},{$setOnInsert:{owned:[0],equipped:0,spent:0}},
    {upsert:true,new:true});
  let item;
  if(action==='character'){
    const {character,quote}=req.body;
    const order=wardrobe.quote(character,current.clothing);
    if(!order)return res.status(400).json({error:'Invalid character'});
    if(quote?.price!==order.cost || quote.currency!=='Coins')
      return res.status(409).json({error:'Outfit changed. Refresh your wardrobe.'});
    const filter={_id},update={$set:{character}};
    if(order.cost){
      filter.clothing={$nin:order.items};
      filter.spent={$lte:earned+(current.dailyTotal||0)-order.cost};
      update.$inc={spent:order.cost};
      update.$addToSet={clothing:{$each:order.items}};
    }
    item=await Inventory.findOneAndUpdate(filter,update,{new:true});
  } else if(action==='daily'){
    const today=dayNumber();
    const {claimed,index,amount}=daily(current,c,today);
    // Compare the previously read day so overlapping requests credit once.
    item=claimed?current:await Inventory.findOneAndUpdate(
      {_id,claimDay:current.claimDay??null},
      {$set:{claimDay:today,claimIndex:index,claimAmount:amount},$inc:{dailyTotal:amount}},{new:true});
    if(!item) item=await Inventory.findById(_id);
  } else if(action==='themes'){
    const owned=union(free(c.themes),current.themes);
    if(!Array.isArray(seatThemes)||seatThemes.length!==4||
       !seatThemes.every(i=>owned.includes(i)&&c.themes[i]?.enabled))
      return res.status(400).json({error:'Choose owned themes'});
    item=await Inventory.findByIdAndUpdate(_id,{$set:{seatThemes}},{new:true});
  } else if(action==='equip'){
    if(union(free(c.effects),current.owned).includes(id))
      item=await Inventory.findByIdAndUpdate(_id,{$set:{equipped:id}},{new:true});
  } else {
    const {price,currency}=entry;
    if((req.profile || req.body.quote) && (req.body.quote?.price!==price || req.body.quote?.currency!==currency))
      return res.status(409).json({error:'Price changed. Refresh the shop.'});
    const premium=currency==='Rubies';
    const field=theme?'themes':'owned';
    const balance=premium?{rubies:{$gte:price}}:{spent:{$lte:earned+(current.dailyTotal||0)-price}};
    const charge=premium?{rubies:-price}:{spent:price};
    const update={$addToSet:{[field]:id},$inc:charge};
    if(!theme) update.$set={equipped:id};
    item=await Inventory.findOneAndUpdate({_id,[field]:{$ne:id},...balance},update,{new:true});
  }
  if(!item) return res.status(409).json({error:'Check your balance and owned effects'});
  res.json(snapshot(item,earned,req.storeAccount,c));
});
router.styles=async ids=>Inventory.find({_id:{$in:ids}},'seatThemes equipped character').lean();
module.exports=router;
