const {randomBytes,createHash}=require('node:crypto');
const mongoose=require('mongoose');
const Wallet=require('../models/walletTransaction');
const ssv=require('./admobSSV');

const amount=15, limit=5, dayMs=86400000;
const inventory=()=>mongoose.model('FinisherInventory');
const today=()=>Math.floor(Date.now()/dayMs);

function state(item,ticket,day){
  const tickets=item?.rewardDay===day ? item.rewardTickets||[] : [];
  const match=tickets.find(t=>t.ticket===ticket);
  const credited=Boolean(match?.receipt);
  return {amount,remaining:limit-tickets.filter(t=>t.receipt).length,credited,
    expired:Boolean(ticket && !credited && (!match || match.expires<=Date.now()))};
}

async function status(req,res){
  if(!req.profile) return res.sendStatus(401);
  res.set('Cache-Control','no-store');
  const item=await inventory().findById(req.userId,'rewardTickets rewardDay').lean();
  res.json(state(item,req.query.ticket,today()));
}

async function issue(req,res){
  if(!req.profile) return res.sendStatus(401);
  if(!ssv.units().length) return res.status(503).json({error:'Rewarded ads unavailable.'});
  res.set('Cache-Control','no-store');
  const Inventory=inventory(), _id=req.userId, day=today(), now=Date.now();
  await Inventory.init();
  await Inventory.updateOne({_id},{$setOnInsert:{rewardDay:day}},{upsert:true});
  await Inventory.updateOne({_id,$or:[{rewardDay:{$exists:false}},{rewardDay:{$lt:day}}]},
    {$set:{rewardDay:day},$unset:{rewardTickets:1}});
  await Inventory.updateOne({_id,rewardDay:day},
    {$pull:{rewardTickets:{expires:{$lte:now},receipt:{$exists:false}}}});
  // Keep one outstanding challenge per account, even for simultaneous requests.
  const pending={receipt:{$exists:false}};
  const ticket=randomBytes(24).toString('hex');
  const expires=Math.min(now+15*60000,(day+1)*dayMs);
  const item=await Inventory.findOneAndUpdate({_id,rewardDay:day,
    [`rewardTickets.${limit-1}`]:{$exists:false},rewardTickets:{$not:{$elemMatch:pending}}},
    {$push:{rewardTickets:{ticket,expires}}},{new:true}).lean() || await Inventory.findById(_id).lean();
  const result=state(item,null,day);
  if(!result.remaining) return res.status(429).json({...result,error:'Daily ad limit reached.'});
  const active=item?.rewardTickets?.find(t=>!t.receipt && t.expires>Date.now());
  if(!active || item.rewardDay!==day) return res.sendStatus(409);
  res.json({...result,ticket:active.ticket});
}

async function callback(req,res){
  if(!ssv.units().length) return res.sendStatus(503);
  const reward=await ssv.verifyQuery(req.originalUrl.slice(req.originalUrl.indexOf('?')+1));
  if(!reward) return res.sendStatus(400);
  if(reward.probe) return res.sendStatus(200);
  const {ticket,transaction}=reward;
  const receipt=createHash('sha256').update('admob:'+transaction).digest('hex');
  const Inventory=inventory();
  await Inventory.init();
  // Consuming a slot and changing the spendable balance are one atomic write.
  // The existing unique receipts index also blocks cross-account replays.
  try {
    const item=await Inventory.findOneAndUpdate({rewardDay:today(),receipts:{$ne:receipt},
      rewardTickets:{$elemMatch:{ticket,expires:{$gt:Date.now()},receipt:{$exists:false}}}},
      {$set:{'rewardTickets.$[slot].receipt':receipt},$addToSet:{receipts:receipt},$inc:{dailyTotal:amount}},
      {new:true,arrayFilters:[{'slot.ticket':ticket}]}) ||
      await Inventory.findOne({rewardTickets:{$elemMatch:{ticket,receipt}}});
    // An exact retry can repair a failed ledger write without crediting twice.
    if(item) await Wallet.updateOne({receiptHash:receipt},{$setOnInsert:{
      userId:item._id,type:'rewarded_ad',currency:'Coins',amount,itemName:'Rewarded ad'
    }},{upsert:true});
  } catch(error){
    if(error.code!==11000) throw error;
  }
  res.sendStatus(200);
}

module.exports={issue,status,callback};
