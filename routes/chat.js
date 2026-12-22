const router = require('express').Router({mergeParams:true});
const Game = require('../models/game');

const blocked = /(?<![\p{L}\p{N}])(?:ass(?:holes?)?|bastards?|bitch(?:es|ing)?|bullshit|cock[s]?|cunts?|damn(?:ed)?|dicks?|douchebags?|fag(?:got)?s?|(?:mother)?fuck(?:s|ed|ing|ers?)?|nigg(?:as?|ers?)|piss(?:ed|ing)?|pussy|shit(?:ty|s|ting|head[s]?)?|sluts?|twats?|whores?)(?![\p{L}\p{N}])/giu;

function clean(text){
  return text.normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/[\s\p{Cc}]+/gu,' ').trim().replace(blocked,'****');
}

router.use(async(req,res,next)=>{
  const id=req.params.id;
  if(!/^[a-f\d]{24}$/i.test(id))return res.sendStatus(404);
  const room={_id:id,practice:false,'players.userId':req.userId};
  const game=await Game.findOne(room,'players.userId players.displayName status +chat').lean();
  if(!game)return res.sendStatus(404);
  res.set('Cache-Control','no-store');
  if(req.method==='GET')return res.json(game.chat||[]);
  if(req.method!=='POST')return next();
  const raw=req.body?.text;
  const text=typeof raw==='string' && raw.length<=160 && clean(raw);
  if(!text || text.length>160)return res.status(400).json({error:'Use 1 to 160 characters.'});
  const seat=game.players.findIndex(p=>p.userId===req.userId);
  const message={seat,name:clean(game.players[seat].displayName),text};
  // Append atomically without advancing the game's optimistic move revision.
  const updated=await Game.findOneAndUpdate({...room,[`players.${seat}.userId`]:req.userId},
    {$push:{chat:{$each:[message],$slice:-50}}},
    {new:true,timestamps:false,projection:{chat:1}}).lean();
  if(!updated)return res.sendStatus(404);
  res.json(updated.chat);
});

module.exports=router;
