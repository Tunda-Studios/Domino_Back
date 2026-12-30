const mongoose=require('mongoose');
const defaults=require('../catalog.seed.json');
const countries=require('../countryTiles.seed.json');
// Append only. Flag IDs 14 onward match the Unity CountryPips atlas.
const countryThemes=countries.flags.map(({flag,name})=>Object.freeze({
  flag,name,enabled:true,price:countries.price,currency:countries.currency
}));
const Settings=mongoose.model('DominoSettings',new mongoose.Schema({
  _id:String,coinEconomyVersion:Number,dailyCoins:{type:[Number],default:undefined},roundReward:Number,winBonus:Number,bots:[String],
  themes:[mongoose.Schema.Types.Mixed],effects:[mongoose.Schema.Types.Mixed],
  placements:{type:[mongoose.Schema.Types.Mixed],default:undefined},
  words:{type:[mongoose.Schema.Types.Mixed],default:undefined},
  wardrobe:{type:mongoose.Schema.Types.Mixed,default:undefined},
  rubyPacks:{type:[mongoose.Schema.Types.Mixed],default:undefined},
  rules:{type:mongoose.Schema.Types.Mixed,default:undefined},
  moderation:{type:mongoose.Schema.Types.Mixed,default:undefined}
},{collection:'domino_settings'}));
const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
const nonEmpty=s=>typeof s==='string'&&s.trim().length>0;
async function backfillSection(c,field){
  const def=defaults[field];
  if(c[field]===undefined){
    const updated=await Settings.findOneAndUpdate({_id:'shop',[field]:{$exists:false}},
      {$set:{[field]:def}},{new:true}).lean();
    c[field]=(updated||await Settings.findById('shop').lean())[field];
    return;
  }
  if(c[field] && typeof c[field]==='object' && !Array.isArray(c[field])){
    const filter={_id:'shop'}, set={};
    for(const key of Object.keys(def)){
      if(c[field][key]===undefined){
        filter[`${field}.${key}`]={$exists:false};
        set[`${field}.${key}`]=def[key];
      }
    }
    if(Object.keys(set).length){
      const updated=await Settings.findOneAndUpdate(filter,{$set:set},{new:true}).lean();
      c[field]=(updated||await Settings.findById('shop').lean())[field];
    }
  }
}
async function backfill(c){
  if(c.dailyCoins===undefined){
    const updated=await Settings.findOneAndUpdate({_id:'shop',dailyCoins:{$exists:false}},
      {$set:{dailyCoins:defaults.dailyCoins}},{new:true}).lean();
    c.dailyCoins=(updated||await Settings.findById('shop').lean()).dailyCoins;
  }
  if(Array.isArray(c.themes) && c.themes.length<defaults.themes.length){
    const updated=await Settings.findOneAndUpdate({_id:'shop',[`themes.${c.themes.length}`]:{$exists:false}},
      {$push:{themes:{$each:defaults.themes.slice(c.themes.length)}}},{new:true}).lean();
    c.themes=(updated||await Settings.findById('shop').lean()).themes;
  }
  if(Array.isArray(c.effects) && c.effects.length===3){
    const updated=await Settings.findOneAndUpdate({_id:'shop','effects.3':{$exists:false}},
      {$push:{effects:{$each:defaults.effects.slice(3)}}},{new:true}).lean();
    c.effects=(updated||await Settings.findById('shop').lean()).effects;
  }
  if(Array.isArray(c.effects)){
    const filter={_id:'shop'}, set={};
    for(let i=0;i<Math.min(c.effects.length,defaults.effects.length);i++){
      if(c.effects[i] && c.effects[i].subtitle===undefined && defaults.effects[i].subtitle!==undefined){
        filter[`effects.${i}.subtitle`]={$exists:false};
        set[`effects.${i}.subtitle`]=defaults.effects[i].subtitle;
      }
    }
    if(Object.keys(set).length){
      const updated=await Settings.findOneAndUpdate(filter,{$set:set},{new:true}).lean();
      c.effects=(updated||await Settings.findById('shop').lean()).effects;
    }
  }
  await backfillSection(c,'placements');
  await backfillSection(c,'words');
  // Only published presets can be shown. Preserve an operator's disable flag.
  c.words=defaults.words.map((preset,id)=>({...preset,enabled:id===0 || c.words?.[id]?.enabled!==false}));
  if(Array.isArray(c.placements) && c.placements.length<defaults.placements.length){
    const updated=await Settings.findOneAndUpdate({_id:'shop',[`placements.${c.placements.length}`]:{$exists:false}},
      {$push:{placements:{$each:defaults.placements.slice(c.placements.length)}}},{new:true}).lean();
    c.placements=(updated||await Settings.findById('shop').lean()).placements;
  }
  await backfillSection(c,'wardrobe');
  const oldLength=c.wardrobe?.features?.length;
  if(oldLength===10 || oldLength===12){
    const updated=await Settings.findOneAndUpdate(
      {_id:'shop','wardrobe.features':{$size:oldLength}},
      {$push:{
        'wardrobe.features':{$each:defaults.wardrobe.features.slice(oldLength)},
        'wardrobe.choices':{$each:defaults.wardrobe.choices.slice(oldLength)},
        'wardrobe.defaultLook':{$each:defaults.wardrobe.defaultLook.slice(oldLength)},
        'wardrobe.prices':{$each:defaults.wardrobe.prices.slice(oldLength-6)}
      }},{new:true}).lean();
    c.wardrobe=(updated||await Settings.findById('shop').lean()).wardrobe;
  }
  // Append only to the original stock roster. Keep existing choice IDs.
  const w=c.wardrobe;
  if(w?.nations?.length===3 && w.nations[1]==='Barbados' && w.nations[2]==='Jamaica' &&
      [6,7,8,9].every(i=>w.choices?.[i]?.length===3)){
    const extra=defaults.wardrobe.nations.slice(3);
    const push={'wardrobe.nations':{$each:extra}};
    for(let i=6;i<=9;i++) push['wardrobe.choices.'+i]={$each:extra};
    const updated=await Settings.findOneAndUpdate(
      {_id:'shop','wardrobe.nations':w.nations,'wardrobe.choices':w.choices},
      {$push:push},{new:true}).lean();
    c.wardrobe=(updated||await Settings.findById('shop').lean()).wardrobe;
  }
  if(c.rubyPacks===undefined){
    const updated=await Settings.findOneAndUpdate({_id:'shop',rubyPacks:{$exists:false}},
      {$set:{rubyPacks:defaults.rubyPacks}},{new:true}).lean();
    c.rubyPacks=(updated||await Settings.findById('shop').lean()).rubyPacks;
  }
  await backfillSection(c,'rules');
  if(Array.isArray(c.rules?.privateTimers) && !c.rules.privateTimers.includes(36000)){
    const timers=c.rules.privateTimers;
    const isStandard=timers.length===4 && [86400,3600,300,60].every((v,i)=>timers[i]===v);
    const updated=await Settings.findOneAndUpdate(
      {_id:'shop','rules.privateTimers':isStandard?timers:{$ne:36000}},
      isStandard?{$set:{'rules.privateTimers':defaults.rules.privateTimers}}:{$addToSet:{'rules.privateTimers':36000}},
      {new:true}).lean();
    c.rules=(updated||await Settings.findById('shop').lean()).rules;
  }
  await backfillSection(c,'moderation');
  return c;
}
// Apply Coin economy migrations once per version. Compare the fields we observed
// so an operator edit between the read and write cannot be overwritten.
async function upgradeCoins(c){
  if(c.coinEconomyVersion===undefined || c.coinEconomyVersion===1){
    const filter={_id:'shop',coinEconomyVersion:c.coinEconomyVersion??{$exists:false}};
    const set={coinEconomyVersion:2};
    if(c.roundReward===10 && c.winBonus===15){
      Object.assign(filter,{roundReward:10,winBonus:15});
      Object.assign(set,{roundReward:defaults.roundReward,winBonus:defaults.winBonus});
    }
    const oldPrices={
      themes:{5:40,7:35,8:50,9:65,10:90},
      effects:{1:30},
      placements:{1:20,2:35}
    };
    for(const [kind,prices] of Object.entries(oldPrices)){
      for(const [id,oldPrice] of Object.entries(prices)){
        const current=c[kind]?.[id], target=defaults[kind][id];
        if(current?.currency!=='Coins' || current.price!==oldPrice || current.name!==target.name) continue;
        const path=`${kind}.${id}`;
        filter[path+'.name']=current.name;
        filter[path+'.currency']='Coins';
        filter[path+'.price']=oldPrice;
        set[path+'.price']=target.price;
      }
    }
    if(c.wardrobe?.currency==='Coins' && Array.isArray(c.wardrobe.prices)){
      [10,15,15,10].forEach((oldPrice,i)=>{
        if(c.wardrobe.prices[i]!==oldPrice) return;
        filter['wardrobe.currency']='Coins';
        filter['wardrobe.prices.'+i]=oldPrice;
        set['wardrobe.prices.'+i]=defaults.wardrobe.prices[i];
      });
    }
    c=await Settings.findOneAndUpdate(filter,{$set:set},{new:true}).lean() ||
      await Settings.findById('shop').lean();
  }
  if(c.coinEconomyVersion===2){
    const filter={_id:'shop',coinEconomyVersion:2};
    const set={coinEconomyVersion:3};
    for(const id of [3,4]){
      const current=c.effects?.[id], target=defaults.effects[id];
      if(current?.currency!=='free' || current.price!==0 || current.name!==target.name) continue;
      const path=`effects.${id}`;
      filter[path+'.name']=current.name;
      filter[path+'.currency']='free';
      filter[path+'.price']=0;
      set[path+'.currency']=target.currency;
      set[path+'.price']=target.price;
    }
    c=await Settings.findOneAndUpdate(filter,{$set:set},{new:true}).lean() ||
      await Settings.findById('shop').lean();
  }
  return c;
}
async function loadCatalog(){
  const c=await upgradeCoins(await backfill(await Settings.findById('shop').lean() || await Settings.findOneAndUpdate(
    {_id:'shop'},{$setOnInsert:defaults},{upsert:true,new:true}).lean()));
  if(!Array.isArray(c.dailyCoins)||c.dailyCoins.length!==7||!c.dailyCoins.every(n=>valid(n)&&n>0))
    throw Error('Invalid daily sign-in schedule');
  if(!valid(c.roundReward)||!valid(c.winBonus)||c.bots.length!==3) throw Error('Invalid rewards or practice seats');
  for(const kind of ['themes','effects','placements']){
    const list=c[kind];
    if(!Array.isArray(list)||list.length!==defaults[kind].length || !list[0].enabled || list[0].currency!=='free')
      throw Error('Invalid default artwork');
    for(const entry of list) {
      if(!entry || typeof entry.enabled!=='boolean' || !nonEmpty(entry.name) ||
        ((kind==='effects'||kind==='placements') && !nonEmpty(entry.subtitle)) ||
        !valid(entry.price) || !['free','Coins','Rubies'].includes(entry.currency) ||
        (entry.price===0)!==(entry.currency==='free')) throw Error('Invalid shop entry');
    }
  }
  const w=c.wardrobe;
  if(!w || !['Coins','Rubies'].includes(w.currency) ||
    !Array.isArray(w.prices) || w.prices.length!==7 || !w.prices.every(n=>valid(n)&&n>0) ||
    !Array.isArray(w.features) || w.features.length!==13 || !w.features.every(nonEmpty) ||
    !Array.isArray(w.nations) || w.nations.length<2 || !w.nations.every(nonEmpty) ||
    !Array.isArray(w.choices) || w.choices.length!==13 ||
    !w.choices.every((list,i)=>Array.isArray(list)&&(i<6?list.length>=1:i<10?list.length===w.nations.length:list.length>=2)&&list.every(nonEmpty)) ||
    !Array.isArray(w.defaultLook) || w.defaultLook.length!==13 ||
    !w.defaultLook.every((v,i)=>Number.isInteger(v)&&v>=0&&v<w.choices[i].length))
    throw Error('Invalid wardrobe configuration');
  if(!Array.isArray(c.rubyPacks) || !c.rubyPacks.length) throw Error('Invalid ruby packs');
  const seenPacks=new Set();
  for(const pack of c.rubyPacks){
    if(!pack || !nonEmpty(pack.id) || seenPacks.has(pack.id) ||
      typeof pack.enabled!=='boolean' || !valid(pack.amount) || pack.amount<=0)
      throw Error('Invalid ruby pack entry');
    seenPacks.add(pack.id);
  }
  const r=c.rules;
  if(!r || typeof r!=='object' ||
    !Number.isSafeInteger(r.targetWins) || r.targetWins<1 || r.targetWins>100 ||
    !Number.isSafeInteger(r.handSize) || r.handSize<1 || r.handSize>28 ||
    !Number.isSafeInteger(r.maxPip) || r.maxPip<1 || r.maxPip>12 ||
    !valid(r.quickSeconds) || r.quickSeconds<1 ||
    !valid(r.blitzSeconds) || r.blitzSeconds<1 ||
    !Array.isArray(r.privateTimers) || !r.privateTimers.length ||
    !r.privateTimers.every(n=>valid(n)&&n>0) || new Set(r.privateTimers).size!==r.privateTimers.length ||
    !Array.isArray(r.seatOptions) || !r.seatOptions.length ||
    !r.seatOptions.every(n=>Number.isSafeInteger(n)&&n>=2&&n<=c.bots.length+1) ||
    new Set(r.seatOptions).size!==r.seatOptions.length ||
    ((r.maxPip+1)*(r.maxPip+2))/2 < Math.max(...r.seatOptions)*r.handSize ||
    !Number.isSafeInteger(r.leaderboardLimit) || r.leaderboardLimit<1 || r.leaderboardLimit>100)
    throw Error('Invalid rules configuration');
  const m=c.moderation;
  if(!m || typeof m!=='object' ||
    !Array.isArray(m.blockedWords) || !m.blockedWords.every(nonEmpty) ||
    !Number.isSafeInteger(m.maxMessageLength) || m.maxMessageLength<1 || m.maxMessageLength>2000 ||
    !Number.isSafeInteger(m.maxHistory) || m.maxHistory<1 || m.maxHistory>500 ||
    !Number.isSafeInteger(m.maxReportReasonLength) || m.maxReportReasonLength<1 || m.maxReportReasonLength>2000 ||
    !Number.isSafeInteger(m.reportSnapshotSize) || m.reportSnapshotSize<0 || m.reportSnapshotSize>500 ||
    !Number.isSafeInteger(m.reportRateLimit) || m.reportRateLimit<1 || m.reportRateLimit>100 ||
    !Number.isSafeInteger(m.reportWindowMs) || m.reportWindowMs<1000 || m.reportWindowMs>86400000)
    throw Error('Invalid moderation configuration');
  return c;
}
function getCacheTtlMs(){
  if(process.env.CATALOG_CACHE_TTL_MS!==undefined){
    const parsed=Number(process.env.CATALOG_CACHE_TTL_MS);
    return Number.isFinite(parsed)&&parsed>=0 ? parsed : 0;
  }
  return process.env.DOMINO_TEST_MONGO_PORT ? 0 : 30000;
}
let cachedCatalog=null;
let cachedUntil=0;
let inFlight=null;
function invalidateCatalog(){
  cachedCatalog=null;
  cachedUntil=0;
}
async function catalog(){
  const ttl=getCacheTtlMs();
  const now=Date.now();
  if(ttl>0 && cachedCatalog && now<cachedUntil) return cachedCatalog;
  if(inFlight) return inFlight;
  inFlight=(async()=>{
    const base=await loadCatalog();
    if(base.themes.length!==14 || !valid(countries.price) || countries.price<=0 || countries.currency!=='Coins')
      throw Error('Invalid country tile catalog');
    const c={...base,themes:base.themes.concat(countryThemes)};
    if(ttl>0){
      cachedCatalog=c;
      cachedUntil=Date.now()+ttl;
    }
    return c;
  })().finally(()=>{ inFlight=null; });
  return inFlight;
}
// Old games predate per-round accounting. Preserve the rates they originally used.
function prior(rounds,wins){return rounds*10+wins*15;}
module.exports={catalog,invalidateCatalog,prior};
