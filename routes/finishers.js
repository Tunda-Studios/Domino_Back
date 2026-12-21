const router = require('express').Router();
const mongoose = require('mongoose');
const Game = require('../models/game');
const billing = require('../services/storeBilling');

// Store purchases separately from the immutable outcome of each completed round.
const inventory = new mongoose.Schema({
  _id: String,
  themes: {type:[Number],default:[]},
  owned: {type:[Number], default:[0]},
  equipped: {type:Number, default:0},
  spent: {type:Number, default:0}, // legacy spending came entirely from gameplay
  rubies: {type:Number, default:0},
  receipts: {type:[String],default:undefined}
});
inventory.index({receipts:1},{unique:true,sparse:true});
const Inventory = mongoose.model('FinisherInventory',inventory);
const prices = [0, 30, 60];
const themePrices = [0,0,0,0,0,40,60];
const roundReward = 10, winBonus = 15;

// Count a round once, whether the player waits on its result or deals again.
// No balance supplied by the client and no reward for starting or resuming a game.
async function earnings(userId) {
  const [totals] = await Game.aggregate([
    {$match:{'players.userId':userId,mode:'cutthroat'}},
    {$unwind:'$players'},
    {$match:{'players.userId':userId}},
    {$group:{_id:null,
      rounds:{$sum:{$subtract:['$roundNumber',{$cond:[{$eq:['$phase','round_end']},0,1]}]}},
      wins:{$sum:'$players.wins'}
    }}
  ]);
  return totals ? totals.rounds*roundReward + totals.wins*winBonus : 0;
}

function snapshot(item,earned,account) {
  return {prices,themePrices,themes:[0,1,2,3,4,...(item?.themes||[])], currencies:['free','Coins','Rubies'],roundReward,winBonus,
    coins:earned-(item?.spent||0), rubies:item?.rubies||0,
    pack:billing.pack, account, stores:account?['google','apple'].filter(billing.configured):[],
    owned:item?.owned||[0],equipped:item?.equipped||0};
}

router.get('/',async(req,res)=>{
  const [earned,item] = await Promise.all([earnings(req.userId),Inventory.findById(req.userId)]);
  res.json(snapshot(item,earned,req.storeAccount));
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
  const {id,action}=req.body;
  const theme=action==='buyTheme';
  if (!Number.isInteger(id) || (theme ? id<5 || id>=themePrices.length :
    id<0 || id>=prices.length || !['buy','equip'].includes(action)))
    return res.status(400).json({error:'Invalid finisher request'});
  const earned = await earnings(req.userId);
  const _id = req.userId;
  await Inventory.updateOne({_id},{$setOnInsert:{owned:[0],equipped:0,spent:0}},{upsert:true});
  // Both ownership and the spending cap are checked in the same write.
  let item;
  if (action==='equip') {
    item=await Inventory.findOneAndUpdate({_id,owned:id},{$set:{equipped:id}},{new:true});
  } else {
    const price=theme ? themePrices[id] : prices[id];
    const premium=theme ? id===6 : id===2;
    const field=theme ? 'themes' : 'owned';
    const balance=premium ? {rubies:{$gte:price}} : {spent:{$lte:earned-price}};
    const charge=premium ? {rubies:-price} : {spent:price};
    const update={$addToSet:{[field]:id},$inc:charge};
    if (!theme) update.$set={equipped:id};
    item=await Inventory.findOneAndUpdate({_id,[field]:{$ne:id},...balance},update,{new:true});
  }
  if (!item) return res.status(409).json({error:'Check your balance and owned effects'});
  res.json(snapshot(item,earned,req.storeAccount));
});

module.exports = router;
