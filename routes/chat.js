const router = require('express').Router({mergeParams:true});
const Game = require('../models/game');
const User = require('../models/user');
const Report = require('../models/report');
const {catalog} = require('../services/catalog');

router.use((req,res,next)=>req.profile?next():res.status(401).json({error:'Create an account to play live matches and with friends.'}));

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function buildBlockedRegex(words){
  const list=(words||[]).map(w=>typeof w==='string'?w.trim():'').filter(Boolean);
  if(!list.length) return null;
  const pattern=list.sort((a,b)=>b.length-a.length).map(escapeRegex).join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`,'giu');
}

function clean(text,blocked){
  const normalized=text.normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/[\s\p{Cc}]+/gu,' ').trim();
  return blocked ? normalized.replace(blocked,'****') : normalized;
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

router.use(async(req,res,next)=>{
  const id=req.params.id;
  if(!/^[a-f\d]{24}$/i.test(id))return res.sendStatus(404);
  const room={_id:id,practice:false,'players.userId':req.userId};
  const game=await Game.findOne(room,'players.userId players.displayName status +chat').lean();
  if(!game)return res.sendStatus(404);
  res.set('Cache-Control','no-store');
  if(req.method==='GET')return res.json(game.chat||[]);
  if(req.method!=='POST')return next();
  if(req.profile){
    const acct=await User.findById(req.userId.slice(5),'mutedUntil').lean();
    if(acct?.mutedUntil && acct.mutedUntil>new Date())return res.status(403).json({error:'Chat is temporarily muted on this account.'});
  }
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
  res.json(updated.chat);
});

module.exports=router;
