const router = require('express').Router({mergeParams:true});
const mongoose = require('mongoose');
const Game = require('../models/game');
const User = require('../models/user');
const Report = require('../models/report');
const {catalog} = require('../services/catalog');
const {createRateLimiter} = require('../helpers/rateLimit');

const chatPostLimiter = createRateLimiter({windowMs:60000,max:20,keyFn:req=>req.userId||req.ip});

router.use((req,res,next)=>req.profile?next():res.status(401).json({error:'Create an account to play live matches and with friends.'}));

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const UNSET = Symbol();
let cachedBlockedWords = UNSET;
let cachedBlockedRegex = null;

function buildBlockedRegex(words){
  if(words===cachedBlockedWords) return cachedBlockedRegex;
  const list=(words||[]).map(w=>typeof w==='string'?w.trim():'').filter(Boolean);
  cachedBlockedWords=words;
  if(!list.length){
    cachedBlockedRegex=null;
    return null;
  }
  const pattern=list.sort((a,b)=>b.length-a.length).map(escapeRegex).join('|');
  cachedBlockedRegex=new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`,'giu');
  return cachedBlockedRegex;
}

function clean(text,blocked){
  const normalized=text.normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/[\s\p{Cc}]+/gu,' ').trim();
  return blocked ? normalized.replace(blocked,'****') : normalized;
}

function filterBlocked(game,messages,blockedSet){
  if(!blockedSet || !blockedSet.size) return messages;
  return messages.filter(m=>{
    const uid=game.players[m.seat]?.userId;
    return !uid || !blockedSet.has(uid);
  });
}

router.post('/report',async(req,res)=>{
  const id=req.params.id;
  if(!/^[a-f\d]{24}$/i.test(id))return res.sendStatus(404);
  const room={_id:id,practice:false,'players.userId':req.userId};
  const game=await Game.findOne(room,'players.userId +chat').lean();
  if(!game)return res.sendStatus(404);
  const {moderation}=await catalog();
  const blocked=buildBlockedRegex(moderation.blockedWords);
  const rawReason=typeof req.body?.reason==='string'?clean(req.body.reason,blocked):'';
  const reason=rawReason || 'Inappropriate chat or behavior';
  if(reason.length>moderation.maxReportReasonLength)return res.status(400).json({error:'Report reason is too long.'});
  const targetSeat=Number.isInteger(req.body?.seat)&&req.body.seat>=0&&req.body.seat<game.players.length?req.body.seat:undefined;
  const recent=await Report.countDocuments({reporterId:req.userId,gameId:game._id,createdAt:{$gt:new Date(Date.now()-moderation.reportWindowMs)}});
  if(recent>=moderation.reportRateLimit)return res.status(429).json({error:'Report already submitted for this room.'});
  await Report.create({
    reporterId:req.userId,
    gameId:game._id,
    targetSeat,
    targetUserId:targetSeat!==undefined?game.players[targetSeat].userId:undefined,
    reason,
    chatSnapshot:moderation.reportSnapshotSize?(game.chat||[]).slice(-moderation.reportSnapshotSize):[]
  });
  res.status(201).json({reported:true});
});

router.post('/block',async(req,res)=>{
  const id=req.params.id;
  if(!/^[a-f\d]{24}$/i.test(id))return res.sendStatus(404);
  const room={_id:id,practice:false,'players.userId':req.userId};
  const game=await Game.findOne(room,'players.userId players.displayName +chat').lean();
  if(!game)return res.sendStatus(404);
  let targetSeat=-1;
  if(Number.isInteger(req.body?.seat)&&req.body.seat>=0&&req.body.seat<game.players.length){
    targetSeat=req.body.seat;
  }else{
    const history=game.chat||[];
    for(let i=history.length-1;i>=0;i--){
      const s=history[i].seat;
      if(s>=0&&s<game.players.length&&game.players[s]?.userId&&game.players[s].userId!==req.userId){
        targetSeat=s;
        break;
      }
    }
    if(targetSeat<0){
      targetSeat=game.players.findIndex(p=>p.userId&&p.userId!==req.userId);
    }
  }
  const targetUserId=targetSeat>=0?game.players[targetSeat]?.userId:null;
  if(!targetUserId||targetUserId===req.userId){
    return res.status(400).json({error:'No other player to block.'});
  }
  const [updated]=await Promise.all([
    User.findByIdAndUpdate(
      req.userId.slice(5),
      {$addToSet:{blockedUsers:targetUserId}},
      {new:true,projection:{blockedUsers:1}}
    ).lean(),
    mongoose.connection.collection('friendships').deleteOne({
      _id:[req.userId,targetUserId].sort().join(':')
    })
  ]);
  res.set('Cache-Control','no-store');
  res.json({
    blocked:true,
    blockedUserId:targetUserId,
    blockedName:game.players[targetSeat].displayName,
    messages:filterBlocked(game,game.chat||[],new Set(updated?.blockedUsers||[]))
  });
});

router.post('/', chatPostLimiter);

router.use(async(req,res,next)=>{
  const id=req.params.id;
  if(!/^[a-f\d]{24}$/i.test(id))return res.sendStatus(404);
  const room={_id:id,practice:false,'players.userId':req.userId};
  if(req.method!=='GET'&&req.method!=='POST'){
    const game=await Game.findOne(room,'players.userId players.displayName status +chat').lean();
    if(!game)return res.sendStatus(404);
    res.set('Cache-Control','no-store');
    return next();
  }
  const [game,acct]=await Promise.all([
    Game.findOne(room,'players.userId players.displayName status +chat').lean(),
    User.findById(req.userId.slice(5),'blockedUsers mutedUntil').lean()
  ]);
  if(!game)return res.sendStatus(404);
  res.set('Cache-Control','no-store');
  const blockedSet=new Set(acct?.blockedUsers||[]);
  if(req.method==='GET')return res.json(filterBlocked(game,game.chat||[],blockedSet));
  if(acct?.mutedUntil && acct.mutedUntil>new Date())return res.status(403).json({error:'Chat is temporarily muted on this account.'});
  const {moderation}=await catalog();
  const blocked=buildBlockedRegex(moderation.blockedWords);
  const maxLen=moderation.maxMessageLength;
  const raw=req.body?.text;
  const text=typeof raw==='string' && raw.length<=maxLen && clean(raw,blocked);
  if(!text || text.length>maxLen)return res.status(400).json({error:`Use 1 to ${maxLen} characters.`});
  const seat=game.players.findIndex(p=>p.userId===req.userId);
  const message={seat,name:clean(game.players[seat].displayName,blocked),text};
  // Append atomically without advancing the game's optimistic move revision.
  const updated=await Game.findOneAndUpdate({...room,[`players.${seat}.userId`]:req.userId},
    {$push:{chat:{$each:[message],$slice:-moderation.maxHistory}}},
    {new:true,timestamps:false,projection:{chat:1}}).lean();
  if(!updated)return res.sendStatus(404);
  res.json(filterBlocked(game,updated.chat||[],blockedSet));
});

module.exports=router;
