const mongoose=require('mongoose');
const Settings=mongoose.model('DominoSettings',new mongoose.Schema({
  _id:String,coinEconomyVersion:Number,dailyCoins:{type:[Number],default:undefined},roundReward:Number,winBonus:Number,bots:[String],
  themes:[mongoose.Schema.Types.Mixed],countryThemes:[mongoose.Schema.Types.Mixed],effects:[mongoose.Schema.Types.Mixed],
  placements:{type:[mongoose.Schema.Types.Mixed],default:undefined},
  words:{type:[mongoose.Schema.Types.Mixed],default:undefined},
  wardrobe:{type:mongoose.Schema.Types.Mixed,default:undefined},
  rubyPacks:{type:[mongoose.Schema.Types.Mixed],default:undefined},
  rules:{type:mongoose.Schema.Types.Mixed,default:undefined},
  moderation:{type:mongoose.Schema.Types.Mixed,default:undefined}
},{collection:'domino_settings'}));
const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
const nonEmpty=s=>typeof s==='string'&&s.trim().length>0;

// Index positions are inventory IDs and match the artwork bundled with Unity.
async function loadCatalog(){
  const stored=await Settings.findById('shop').lean();
  if(!stored)throw Error('Missing domino_settings shop document');
  const {countryThemes,...c}=stored;
  if(!Array.isArray(c.themes) || c.themes.length!==14 ||
     !Array.isArray(countryThemes) || countryThemes.length!==254 ||
     countryThemes.some(entry=>!nonEmpty(entry?.flag)) ||
     new Set(countryThemes.map(entry=>entry.flag)).size!==countryThemes.length)
    throw Error('Invalid or missing country tile catalog');
  c.themes=c.themes.concat(countryThemes);
  if(!Array.isArray(c.dailyCoins)||c.dailyCoins.length!==7||!c.dailyCoins.every(n=>valid(n)&&n>0))
    throw Error('Invalid daily sign-in schedule');
  if(!valid(c.roundReward)||!valid(c.winBonus)||!Array.isArray(c.bots)||c.bots.length!==3||!c.bots.every(nonEmpty)) throw Error('Invalid rewards or practice seats');
  for(const [kind,count] of Object.entries({themes:268,effects:5,placements:4,words:3})){
    const list=c[kind];
    if(!Array.isArray(list)||list.length!==count || !list[0]?.enabled || list[0].currency!=='free')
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
    !Array.isArray(w.characterTypes) || w.characterTypes.length!==2 || !w.characterTypes.every(nonEmpty) ||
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
    const c=await loadCatalog();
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
