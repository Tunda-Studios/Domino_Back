const test=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const crypto=require('node:crypto');
const express=require('express');
const seed=require('../catalog.seed.json');
const {catalog,prior}=require('../services/catalog');
const {playMove}=require('../services/gameService');
const shop=require('../routes/finishers');

function legacy(){
  const old=structuredClone(seed);
  delete old.coinEconomyVersion;
  old._id='shop';
  old.roundReward=10;
  old.winBonus=15;
  old.wardrobe.prices=[10,15,15,10];
  old.wardrobe.features=old.wardrobe.features.slice(0,10);
  old.wardrobe.choices=old.wardrobe.choices.slice(0,10);
  old.wardrobe.defaultLook=old.wardrobe.defaultLook.slice(0,10);
  const prices={Jade:40,Mango:35,Coral:50,Mahogany:65,Obsidian:90,
    Voltage:30,'Gold Spark':20,'Voltage Arc':35};
  for(const entry of [...old.placements,...old.effects,...old.themes]){
    if(Object.hasOwn(prices,entry.name)) entry.price=prices[entry.name];
  }
  for(const id of [3,4]){
    old.effects[id].price=0;
    old.effects[id].currency='free';
  }
  return old;
}

test('new defaults and fixed historical formula',()=>{
  assert.equal(prior(3,1),45);
  assert.deepEqual([seed.roundReward,seed.winBonus],[5,20]);
  assert.equal(seed.dailyCoins.reduce((a,b)=>a+b),85);
  assert.deepEqual(seed.wardrobe.prices,[75,100,100,75,150,200]);
  const prices=list=>list.filter(e=>e.currency==='Coins').map(e=>e.price);
  assert.deepEqual(prices(seed.themes),[350,200,500,750,1100]);
  assert.deepEqual(prices(seed.effects),[500,60,1500,2000]);
  assert.deepEqual([seed.effects[3].name,seed.effects[3].price,seed.effects[3].currency],['Super Slam',1500,'Coins']);
  assert.deepEqual([seed.effects[4].name,seed.effects[4].price,seed.effects[4].currency],['Raise the Roof',2000,'Coins']);
  assert.deepEqual(prices(seed.placements),[250,400]);
});

test('local catalog upgrade, historical earnings and account purchases',
  {skip:!process.env.DOMINO_TEST_MONGO_PORT},async t=>{
  const port=process.env.DOMINO_TEST_MONGO_PORT;
  assert.match(port,/^\d{1,5}$/);
  const name='domino_test_'+crypto.randomBytes(8).toString('hex');
  await mongoose.connect('mongodb://127.0.0.1:'+port+'/'+name,{serverSelectionTimeoutMS:3000});
  t.after(async()=>{await mongoose.connection.dropDatabase();await mongoose.disconnect();});
  const config=mongoose.connection.collection('domino_settings');
  const Inventory=mongoose.model('FinisherInventory'), Game=mongoose.model('Game');
  const account='acct-test';
  await Inventory.create({_id:account,themes:[5],spent:40,dailyTotal:800,rubies:60});
  await config.insertOne(legacy());
  const expected={...seed,_id:'shop'};
  for(const c of await Promise.all([catalog(),catalog(),catalog()])) assert.deepEqual(c,expected);
  await config.updateOne({_id:'shop'},{$set:{'themes.5.price':40}});
  assert.equal((await catalog()).themes[5].price,40);
  const custom=legacy();
  custom.coinEconomyVersion=1;
  custom.roundReward=12;
  custom.themes[5].price=23;
  custom.effects[1].currency='Rubies';
  custom.placements[1].name='Custom';
  custom.wardrobe.prices[0]=19;
  await config.replaceOne({_id:'shop'},custom);
  const after=await catalog();
  assert.deepEqual([after.roundReward,after.winBonus],[12,15]);
  assert.equal(after.themes[5].price,23);
  assert.deepEqual(after.effects[1],custom.effects[1]);
  assert.deepEqual(after.placements[1],custom.placements[1]);
  assert.deepEqual(after.wardrobe.prices,[19,100,100,75,150,200]);
  assert.equal(after.coinEconomyVersion,3);
  assert.deepEqual([after.effects[3].price,after.effects[3].currency],[1500,'Coins']);
  assert.deepEqual([after.effects[4].price,after.effects[4].currency],[2000,'Coins']);
  const liveV2=structuredClone(seed);
  liveV2._id='shop';
  liveV2.coinEconomyVersion=2;
  liveV2.effects[3]={...liveV2.effects[3],price:999,currency:'Coins'};
  liveV2.effects[4]={...liveV2.effects[4],price:0,currency:'free'};
  await config.replaceOne({_id:'shop'},liveV2);
  const afterV2=await catalog();
  assert.equal(afterV2.coinEconomyVersion,3);
  assert.deepEqual([afterV2.effects[3].price,afterV2.effects[3].currency],[999,'Coins']);
  assert.deepEqual([afterV2.effects[4].price,afterV2.effects[4].currency],[2000,'Coins']);
  await config.deleteOne({_id:'shop'});
  assert.equal((await catalog()).coinEconomyVersion,3);

  const app=express();
  app.use(express.json(),(req,res,next)=>{req.userId=account;req.profile={id:account};next();},shop);
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await require('node:events').once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const read=async()=> (await fetch(url)).json();
  const buy=(action,id,price,currency='Coins')=>fetch(url,{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id,quote:{price,currency}})});
  const game=await Game.create({ownerUserId:account,mode:'cutthroat',status:'in_progress',
    roundNumber:4,maxPlayers:2,players:[
      {userId:account,displayName:'A',wins:1,hand:[{left:6,right:6}]},
      {userId:'other',displayName:'B',wins:2,hand:[{left:4,right:5}]}]});
  assert.equal((await read()).coins,805); // 800 + 3*10 + 15 - 40
  const move={gameId:game.id,userId:account,revision:0,action:'play',tile:[6,6],end:'right'};
  const result=await playMove(move);
  assert.deepEqual(result.players.map(p=>p.earnedCoins),[70,65]);
  await assert.rejects(playMove(move));
  assert.equal((await read()).coins,830);
  await config.updateOne({_id:'shop'},{$set:{roundReward:99,winBonus:88}});
  assert.equal((await read()).coins,830);
  assert.equal((await buy('buyTheme',5,350)).status,409); // already owned
  assert.equal((await buy('buyTheme',7,35)).status,409); // stale quote
  assert.equal((await buy('buyTheme',10,1100)).status,409); // insufficient funds
  const attempts=await Promise.all([buy('buyTheme',7,200),buy('buyTheme',7,200)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  assert.equal((await buy('buy',1,500)).status,200);
  assert.equal((await buy('buy',2,60,'Rubies')).status,200);
  const wallet=await read();
  assert.equal(wallet.coins,130);
  assert.equal(wallet.rubies,0);
  assert.ok(wallet.themes.includes(5) && wallet.themes.includes(7));
  assert.equal(await mongoose.model('WalletTransaction').countDocuments({type:'buy_theme'}),1);
});
