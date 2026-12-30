const router = require('express').Router();
const mongoose = require('mongoose');
const wardrobe=require('../services/wardrobe');
const Game = require('../models/game');
const gameEvents = require('../events/gameEvents');
const WalletTransaction = require('../models/walletTransaction');
const billing = require('../services/storeBilling');

// Store purchases separately from the immutable outcome of each completed round.
const inventory = new mongoose.Schema({
  _id: String,
  dailyTotal:{type:Number,default:0},
  rewardDay:Number,
  rewardTickets:{type:[new mongoose.Schema({
    ticket:String, expires:Number, receipt:String
  },{_id:false})],default:undefined},
  claimDay:Number, claimIndex:Number, claimAmount:Number,
  character:{type:[Number],default:undefined},
  clothing:{type:[Number],default:[]},
  seatThemes:{type:[Number],default:undefined},
  themes: {type:[Number],default:[]},
  owned: {type:[Number], default:[0]},
  equipped: {type:Number, default:0},
  placements: {type:[Number],default:[]},
  equippedPlacement: {type:Number, default:0},
  words: {type:[Number],default:[]},
  equippedWord: {type:Number,default:0},
  spent: {type:Number, default:0}, // legacy spending came entirely from gameplay
  rubies: {type:Number, default:0},
  receipts: {type:[String],default:undefined}
});
inventory.index({receipts:1},{unique:true,sparse:true});
inventory.index({'rewardTickets.ticket':1},{unique:true,sparse:true});
const Inventory = mongoose.model('FinisherInventory',inventory);
const rewarded = require('../services/rewardedAds');
router.get('/rewarded',rewarded.status);
router.post('/rewarded',rewarded.issue);
const {catalog,prior}=require('../services/catalog');
const free=list=>list.flatMap((entry,i)=>entry.currency==='free'?[i]:[]);
const union=(a,b)=>[...new Set([...a,...(b||[])])];
const coinBalance=(item,earned)=>earned+(item?.dailyTotal||0)-(item?.spent||0);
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
async function recordTransaction(entry){
  try {
    await WalletTransaction.create(entry);
  } catch(err){
    if(err?.code!==11000) console.error('Wallet transaction log failed:', err.message);
  }
}

// Preserve fixed array lengths for legacy clients that explicitly request ?packs=N.
function effectCatalog(req,c) {
  if(req.query.packs===undefined || req.query.packs==='') return c;
  const n=Number(req.query.packs);
  if(!Number.isInteger(n) || n<=0) return c;
  return {...c,effects:c.effects.slice(0,Math.min(n,c.effects.length))};
}
const COSMETIC_ACTIONS=new Set(['equip','buy','equipPlacement','buyPlacement','equipWord','buyWord','themes','buyTheme','character']);
const STYLE_CACHE_TTL_MS=60000;
const STYLE_CACHE_MAX=2000;
const styleCache=new Map();
let styleRevision=0;
function invalidateStyle(userId){
  if(userId){
    styleRevision++;
    styleCache.delete(userId);
  }
}
function notifyCosmeticChange(userId){
  invalidateStyle(userId);
  Game.find({status:{$in:['waiting','in_progress']},'players.userId':userId})
    .select('_id __v')
    .lean()
    .then(games=>{
      for(const g of games) gameEvents.emit('update',{_id:g._id,__v:g.__v,style:true});
    })
    .catch(err=>console.error('Cosmetic WS notify failed:',err.message));
}
function activePacks(c){
  const list=(c.rubyPacks||[]).filter(p=>p.enabled).map(({id,amount})=>({id,amount}));
  return list.length?list:[billing.pack];
}
function snapshot(item,earned,account,c) {
  const themes=union(free(c.themes),item?.themes);
  const owned=union(free(c.effects),item?.owned);
  const ownedPlacements=union(free(c.placements),item?.placements);
  const ownedWords=union(free(c.words),item?.words);
  // IAP disabled for v1.0: const packs=activePacks(c);
  const clothingPrices=c.wardrobe?.prices||wardrobe.prices;
  const clothingCurrency=c.wardrobe?.currency||'Coins';
  return {characterTypes:wardrobe.characterTypes,character:wardrobe.normalize(item?.character||[]),clothing:item?.clothing||[],clothingPrices,clothingCurrency,
    catalog:c,prices:c.effects.map(e=>e.price),themePrices:c.themes.map(e=>e.price),
    placementPrices:c.placements.map(p=>p.price),
    ownedWords,equippedWord:c.words[item?.equippedWord]?.enabled && ownedWords.includes(item.equippedWord)?item.equippedWord:0,
    themes,owned,ownedPlacements,seatThemes:item?.seatThemes,roundReward:c.roundReward,winBonus:c.winBonus,
    daily:daily(item,c),coins:coinBalance(item,earned), rubies:item?.rubies||0,
    // IAP disabled for v1.0: pack:packs[0],packs,account,stores:account?['google','apple'].filter(billing.configured):[],
    pack:null,packs:[],account,stores:[],
    equipped:c.effects[item?.equipped]?.enabled?item.equipped:0,
    equippedPlacement:c.placements[item?.equippedPlacement]?.enabled?item.equippedPlacement:0};
}
router.get('/',async(req,res)=>{
  const [earned,item,base]=await Promise.all([earnings(req.userId),Inventory.findById(req.userId).lean(),catalog()]);
  const c=effectCatalog(req,base);
  res.json(snapshot(item,earned,req.storeAccount,c));
});

router.get('/transactions',async(req,res)=>{
  const transactions=await WalletTransaction.find({userId:req.userId})
    .select('-receiptHash -__v')
    .sort({createdAt:-1,_id:-1})
    .limit(50)
    .lean();
  res.set('Cache-Control','no-store').json({transactions});
});

router.post('/redeem',async(req,res)=>{
  // IAP disabled for v1.0
  return res.status(403).json({error:'In-app purchases are currently disabled.'});
  /*
  const {store,proof,productId}=req.body;
  if (!req.storeAccount || !billing.configured(store)) return res.sendStatus(403);
  const packs=activePacks(await catalog());
  const chosen=productId?packs.find(p=>p.id===productId):packs[0];
  if (!chosen) return res.status(400).json({error:'Ruby pack unavailable'});
  let receipt;
  try { receipt=await billing.verify(store,proof,req.storeAccount,chosen); }
  catch { return res.status(422).json({error:'Store verification failed'}); }
  const _id=req.userId;
  await Inventory.init();
  await Inventory.updateOne({_id},{$setOnInsert:{owned:[0],equipped:0,spent:0,rubies:0}},{upsert:true});
  // A retry after a dropped response acknowledges the original credit.
  const updated=await Inventory.findOneAndUpdate({_id,receipts:{$ne:receipt}},
    {$addToSet:{receipts:receipt},$inc:{rubies:chosen.amount}},{new:true});
  if(updated){
    await recordTransaction({
      userId:_id,type:'store_redeem',currency:'Rubies',amount:chosen.amount,
      balanceAfter:updated.rubies,itemId:chosen.id,itemName:chosen.id,
      store,receiptHash:receipt,meta:{productId:chosen.id}
    });
  }
  res.json({verified:true});
  */
});

router.post('/',async(req,res)=>{
  const {id,action,seatThemes}=req.body;
  const c=effectCatalog(req,await catalog());
  const theme=action==='buyTheme';
  const placement=action==='buyPlacement'||action==='equipPlacement';
  const word=action==='buyWord'||action==='equipWord';
  const entry=(theme?c.themes:placement?c.placements:word?c.words:c.effects)[id];
  if((action==='daily'||action==='character') && !req.profile) return res.sendStatus(401);
  const equipAction=action==='equip'||action==='equipPlacement'||action==='equipWord';
  if(action!=='character' && action!=='daily' && action!=='themes' && (!['buyTheme','buy','equip','buyPlacement','equipPlacement','buyWord','equipWord'].includes(action) ||
     !Number.isInteger(id) || !entry?.enabled || (!equipAction && !entry.price)))
    return res.status(400).json({error:'Item unavailable'});
  const _id=req.userId;
  const [earned,current]=await Promise.all([
    earnings(_id),
    Inventory.findOneAndUpdate({_id},{$setOnInsert:{owned:[0],equipped:0,spent:0}},
      {upsert:true,new:true}).lean()
  ]);
  let item;
  if(action==='character'){
    const {quote}=req.body;
    const character=wardrobe.normalize(req.body.character,current.character);
    const order=wardrobe.quote(character,current.clothing,c.wardrobe);
    if(!order)return res.status(400).json({error:'Invalid character'});
    if(quote?.price!==order.cost || quote.currency!==order.currency)
      return res.status(409).json({error:'Outfit changed. Refresh your wardrobe.'});
    const filter={_id},update={$set:{character}};
    if(order.cost){
      const premium=order.currency==='Rubies';
      filter.clothing={$nin:order.items};
      if(premium){
        filter.rubies={$gte:order.cost};
        update.$inc={rubies:-order.cost};
      } else {
        filter.spent={$lte:earned+(current.dailyTotal||0)-order.cost};
        update.$inc={spent:order.cost};
      }
      update.$addToSet={clothing:{$each:order.items}};
    }
    item=await Inventory.findOneAndUpdate(filter,update,{new:true}).lean();
    if(item && order.cost){
      await recordTransaction({
        userId:_id,type:'buy_clothing',currency:order.currency,amount:-order.cost,
        balanceAfter:order.currency==='Rubies'?item.rubies:coinBalance(item,earned),
        itemId:order.items.join(','),itemName:'Wardrobe outfit',meta:{items:order.items}
      });
    }
  } else if(action==='daily'){
    const today=dayNumber();
    const {claimed,index,amount}=daily(current,c,today);
    // Compare the previously read day so overlapping requests credit once.
    const credited=claimed?null:await Inventory.findOneAndUpdate(
      {_id,claimDay:current.claimDay??null},
      {$set:{claimDay:today,claimIndex:index,claimAmount:amount},$inc:{dailyTotal:amount}},{new:true}).lean();
    if(credited){
      item=credited;
      await recordTransaction({
        userId:_id,type:'daily_claim',currency:'Coins',amount,
        balanceAfter:coinBalance(credited,earned),itemId:'day-'+index,
        itemName:'Daily sign-in day '+(index+1),meta:{dayIndex:index,claimDay:today}
      });
    } else {
      item=claimed?current:await Inventory.findById(_id).lean();
    }
  } else if(action==='themes'){
    const owned=union(free(c.themes),current.themes);
    if(!Array.isArray(seatThemes)||seatThemes.length!==4||
       !seatThemes.every(i=>owned.includes(i)&&c.themes[i]?.enabled))
      return res.status(400).json({error:'Choose owned themes'});
    item=await Inventory.findByIdAndUpdate(_id,{$set:{seatThemes}},{new:true}).lean();
  } else if(action==='equip'){
    if(union(free(c.effects),current.owned).includes(id))
      item=await Inventory.findByIdAndUpdate(_id,{$set:{equipped:id}},{new:true}).lean();
  } else if(action==='equipWord'){
    item=await Inventory.findOneAndUpdate({_id,...(id?{words:id}:{})},{$set:{equippedWord:id}},{new:true}).lean();
  } else if(action==='equipPlacement'){
    if(union(free(c.placements),current.placements).includes(id))
      item=await Inventory.findByIdAndUpdate(_id,{$set:{equippedPlacement:id}},{new:true}).lean();
  } else {
    const {price,currency}=entry;
    if((req.profile || req.body.quote) && (req.body.quote?.price!==price || req.body.quote?.currency!==currency))
      return res.status(409).json({error:'Price changed. Refresh the shop.'});
    const premium=currency==='Rubies';
    const field=theme?'themes':placement?'placements':word?'words':'owned';
    const balance=premium?{rubies:{$gte:price}}:{spent:{$lte:earned+(current.dailyTotal||0)-price}};
    const charge=premium?{rubies:-price}:{spent:price};
    const update={$addToSet:{[field]:id},$inc:charge};
    if(word) update.$set={equippedWord:id};
    else if(placement) update.$set={equippedPlacement:id};
    else if(!theme) update.$set={equipped:id};
    item=await Inventory.findOneAndUpdate({_id,[field]:{$ne:id},...balance},update,{new:true}).lean();
    if(item){
      await recordTransaction({
        userId:_id,type:theme?'buy_theme':placement?'buy_placement':word?'buy_word':'buy_effect',currency,amount:-price,
        balanceAfter:premium?item.rubies:coinBalance(item,earned),
        itemId:String(id),itemName:entry.name
      });
    }
  }
  if(!item) return res.status(409).json({
    error:word?'Check your balance and owned words':placement?'Check your balance and owned placements':'Check your balance and owned effects'
  });
  if(COSMETIC_ACTIONS.has(action)) notifyCosmeticChange(req.userId);
  res.json(snapshot(item,earned,req.storeAccount,c));
});
router.invalidateStyle=invalidateStyle;
router.styles=async ids=>{
  const unique=[...new Set((ids||[]).filter(Boolean))];
  if(!unique.length) return [];
  const now=Date.now();
  const results=[];
  const missing=[];
  for(const id of unique){
    const entry=styleCache.get(id);
    if(entry && now<entry.expiresAt){
      if(entry.value) results.push(entry.value);
    } else {
      if(entry) styleCache.delete(id);
      missing.push(id);
    }
  }
  if(missing.length){
    const revision=styleRevision;
    const docs=await Inventory.find({_id:{$in:missing}},'seatThemes equipped equippedPlacement equippedWord words character').lean();
    const byId=new Map(docs.map(d=>[d._id,d]));
    const fillTime=Date.now();
    if(styleCache.size+missing.length>STYLE_CACHE_MAX){
      for(const [k,v] of styleCache) if(v.expiresAt<=fillTime) styleCache.delete(k);
      while(styleCache.size+missing.length>STYLE_CACHE_MAX && styleCache.size){
        styleCache.delete(styleCache.keys().next().value);
      }
    }
    const expiresAt=fillTime+STYLE_CACHE_TTL_MS;
    for(const id of missing){
      const doc=byId.get(id)||null;
      // Never repopulate the cache with a read started before an equip.
      if(revision===styleRevision) styleCache.set(id,{value:doc,expiresAt});
      if(doc) results.push(doc);
    }
  }
  return results;
};
module.exports=router;
