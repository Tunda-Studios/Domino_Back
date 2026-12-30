const test=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const crypto=require('node:crypto');
const express=require('express');
const {catalog,invalidateCatalog,prior}=require('../services/catalog');
const wardrobe=require('../services/wardrobe');
const {playMove}=require('../services/gameService');
const shop=require('../routes/finishers');

function makeShopDoc(){
  const themes=Array.from({length:14},(_,i)=>({
    name:i===0?'Classic':`Theme ${i}`,
    enabled:true,
    price:i===0?0:(i===5?350:i===7?200:i===10?1100:100),
    currency:i===0?'free':'Coins',
  }));
  const countryThemes=Array.from({length:254},(_,i)=>({
    name:`Country ${i}`,
    flag:`C${String(i).padStart(3,'0')}`,
    enabled:true,
    price:500,
    currency:'Coins',
  }));
  const effects=[
    {name:'None',subtitle:'Standard finish',enabled:true,price:0,currency:'free'},
    {name:'Voltage',subtitle:'Electric burst',enabled:true,price:500,currency:'Coins'},
    {name:'Inferno',subtitle:'Fiery slam',enabled:true,price:60,currency:'Rubies'},
    {name:'Super Slam',subtitle:'Heavy drop',enabled:true,price:1500,currency:'Coins'},
    {name:'Raise the Roof',subtitle:'Celebration',enabled:true,price:2000,currency:'Coins'},
  ];
  const placements=[
    {name:'Classic',subtitle:'Standard drop',enabled:true,price:0,currency:'free'},
    {name:'Gold Spark',subtitle:'Golden flash',enabled:true,price:250,currency:'Coins'},
    {name:'Voltage Arc',subtitle:'Electric arc',enabled:true,price:400,currency:'Coins'},
    {name:'Nova',subtitle:'Ruby burst',enabled:true,price:40,currency:'Rubies'},
  ];
  const words=[
    {name:'Classic',enabled:true,price:0,currency:'free'},
    {name:'Boom',enabled:true,price:150,currency:'Coins'},
    {name:'Domino!',enabled:true,price:20,currency:'Rubies'},
  ];
  const nations=['Classic','Jamaica','Trinidad','Barbados'];
  const features=[
    'Complexion','Hairstyle','Hair Colour','Eyes','Facial Hair','Glasses',
    'Hat','Shirt','Pants','Shoes','Watch','Chain','Bangles',
  ];
  const choices=[
    ['Light','Tan','Deep'],
    ['Short','Braids'],
    ['Black','Brown'],
    ['Brown','Hazel'],
    ['None','Beard'],
    ['None','Shades'],
    ...Array.from({length:4},()=>nations.slice()),
    ['None','Gold','Silver'],
    ['None','Cuban','Rope'],
    ['None','Gold','Beaded'],
  ];
  return {
    _id:'shop',
    coinEconomyVersion:3,
    dailyCoins:[5,10,10,10,15,15,20],
    roundReward:5,
    winBonus:20,
    bots:['Bot A','Bot B','Bot C'],
    themes,
    countryThemes,
    effects,
    placements,
    words,
    wardrobe:{
      currency:'Coins',
      characterTypes:['Male','Female'],
      prices:[75,100,100,75,150,200,125],
      features,
      nations,
      choices,
      defaultLook:Array(13).fill(0),
    },
    rubyPacks:[
      {id:'domino_rubies_60',enabled:true,amount:60},
    ],
    rules:{
      targetWins:6,
      handSize:7,
      maxPip:6,
      quickSeconds:30,
      blitzSeconds:10,
      privateTimers:[60,300,36000],
      seatOptions:[2,3,4],
      leaderboardLimit:20,
    },
    moderation:{
      blockedWords:['badword'],
      maxMessageLength:200,
      maxHistory:50,
      maxReportReasonLength:500,
      reportSnapshotSize:20,
      reportRateLimit:5,
      reportWindowMs:60000,
    },
  };
}

function stubShopDoc(t,doc){
  const Settings=mongoose.model('DominoSettings');
  const origFindById=Settings.findById;
  Settings.findById=(id)=>({
    lean:async()=>id==='shop' ? (doc ? structuredClone(doc) : null) : null,
  });
  invalidateCatalog();
  t.after(()=>{
    Settings.findById=origFindById;
    invalidateCatalog();
  });
}

test('fixed historical reward formula',()=>{
  assert.equal(prior(3,1),45);
  assert.equal(prior(0,0),0);
});

test('catalog rejects missing domino_settings shop document',async t=>{
  stubShopDoc(t,null);
  await assert.rejects(catalog(),/Missing domino_settings shop document/);
});

test('catalog rejects invalid shop documents',async t=>{
  const missingCountries=makeShopDoc();
  delete missingCountries.countryThemes;
  stubShopDoc(t,missingCountries);
  await assert.rejects(catalog(),/Invalid or missing country tile catalog/);

  const dupFlags=makeShopDoc();
  dupFlags.countryThemes[1].flag=dupFlags.countryThemes[0].flag;
  stubShopDoc(t,dupFlags);
  await assert.rejects(catalog(),/Invalid or missing country tile catalog/);

  const badWardrobe=makeShopDoc();
  delete badWardrobe.wardrobe.characterTypes;
  stubShopDoc(t,badWardrobe);
  await assert.rejects(catalog(),/Invalid wardrobe configuration/);

  const badRules=makeShopDoc();
  badRules.rules.targetWins=0;
  stubShopDoc(t,badRules);
  await assert.rejects(catalog(),/Invalid rules configuration/);

  const badModeration=makeShopDoc();
  badModeration.moderation.reportWindowMs=100;
  stubShopDoc(t,badModeration);
  await assert.rejects(catalog(),/Invalid moderation configuration/);
});

test('catalog loads valid 14+254=268 shop document from DB without seed files',async t=>{
  const doc=makeShopDoc();
  stubShopDoc(t,doc);
  const loaded=await catalog();
  assert.equal(loaded.themes.length,268);
  assert.equal(loaded.countryThemes,undefined);
  assert.equal(loaded.themes[14].flag,'C000');
  assert.equal(loaded.themes[267].flag,'C253');
  assert.equal(loaded.effects.length,5);
  assert.equal(loaded.placements.length,4);
  assert.equal(loaded.words.length,3);
  assert.deepEqual(loaded.wardrobe.characterTypes,['Male','Female']);
  assert.equal(loaded.wardrobe.features.length,13);
  assert.equal(loaded.wardrobe.prices.length,7);
  assert.equal(loaded.dailyCoins.length,7);
  assert.equal(loaded.bots.length,3);
  assert.equal(loaded.rubyPacks.length,1);
});

test('wardrobe.quote and normalize enforce DB wardrobe config',()=>{
  const cfg=makeShopDoc().wardrobe;
  assert.equal(wardrobe.quote(Array(13).fill(0),[],null),null);
  assert.equal(wardrobe.quote(Array(13).fill(0),[],{...cfg,characterTypes:null}),null);

  // Hat=1 (id 1, price 75), Shirt=3 (id 1103, price 100), Watch=1 (id 101, price 150), Bangles=2 (id 134, price 125)
  const look=[0,0,0,0,0,0, 1,3,0,0, 1,0,2, 1];
  const full=wardrobe.quote(look,[],cfg);
  assert.deepEqual(full,{items:[1,1103,101,134],cost:450,currency:'Coins'});

  const partial=wardrobe.quote(look,[1,101],cfg);
  assert.deepEqual(partial,{items:[1103,134],cost:225,currency:'Coins'});

  // Invalid character type (slot 13) rejected
  assert.equal(wardrobe.quote([...Array(13).fill(0),2],[],cfg),null);

  // Legacy 10-slot look normalized to 13 slots + preserved slot 13
  const prev=[0,0,0,0,0,0, 0,0,0,0, 2,1,2, 1];
  assert.deepEqual(wardrobe.normalize(Array(10).fill(0),prev),[0,0,0,0,0,0,0,0,0,0,2,1,2,1]);
});

test('local catalog reads, historical earnings and account purchases',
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
  await config.insertOne(makeShopDoc());
  const loaded=await catalog();
  assert.equal(loaded.themes.length,268);
  await config.updateOne({_id:'shop'},{$set:{'themes.5.price':40}});
  assert.equal((await catalog()).themes[5].price,40);
  await config.updateOne({_id:'shop'},{$set:{'themes.5.price':350}});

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
