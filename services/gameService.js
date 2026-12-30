const {getRules} = require('./rules')
const {catalog,prior}=require('./catalog');
const Game = require('../models/game');
const User = require('../models/user');

function normalizeMatchRule(rule) {
  if (!rule || rule === 'first_to_6') return 'first_to_6';
  if (rule === 'cutthroat' || rule === 'teams') return rule;
  throw new Error('Invalid match rule');
}

async function createGame({ mode, ownerUserId, ownerName, maxPlayers, turnSeconds, matchRule }) {
  getRules(mode);
  const { rules: ruleConfig } = await catalog();
  const rule = normalizeMatchRule(matchRule);
  const seats = rule === 'teams' ? 4 : maxPlayers;
  const duration = rule === 'teams' ? ruleConfig.blitzSeconds : (turnSeconds ?? ruleConfig.privateTimers[0]);
  if (mode==='cutthroat' && !ruleConfig.seatOptions.includes(seats)) throw Error('Choose two to four seats');
  if (!Number.isSafeInteger(duration) || duration < 30 || duration > 604800)
    throw Error('Turn duration must be between 30 seconds and 7 days');
  const game = new Game({
    turnSeconds: duration,
    mode,
    matchRule: rule,
    ownerUserId,
    maxPlayers: seats,
    players: [{ userId: ownerUserId, displayName: ownerName, wins: 0 }]
  });

  await game.save();
  return game;
}

async function joinGame({ gameId, userId, displayName }) {
  const preview = await Game.findOne({ _id: gameId, practice: false, quick: { $ne: true }, status: 'waiting' }, 'players.userId').lean();
  if (preview && preview.players?.length && !preview.players.some(p => p.userId === userId)) {
    const seatedIds = preview.players.map(p => p.userId).filter(id => typeof id === 'string' && id !== userId);
    const seatedObjectIds = seatedIds.filter(id => /^acct-[a-f\d]{24}$/i.test(id)).map(id => id.slice(5));
    const blockQueries = [];
    if (/^acct-[a-f\d]{24}$/i.test(userId) && seatedIds.length) {
      blockQueries.push({ _id: userId.slice(5), blockedUsers: { $in: seatedIds } });
    }
    if (seatedObjectIds.length) {
      blockQueries.push({ _id: { $in: seatedObjectIds }, blockedUsers: userId });
    }
    if (blockQueries.length && await User.exists({ $or: blockQueries })) {
      const err = new Error('Cannot join this room');
      err.status = 403;
      throw err;
    }
  }
  // Adding the seat and checking capacity must be one write.
  const joined = await Game.findOneAndUpdate({
    _id:gameId,practice:false,quick:{$ne:true},status:'waiting','players.userId':{$ne:userId},
    $expr:{$lt:[{$size:'$players'},'$maxPlayers']}
  },{$push:{players:{userId,displayName}},$inc:{__v:1}},{new:true,runValidators:true});
  if (joined) return joined;
  const game = await Game.findById(gameId);
  if (!game || game.practice) throw new Error("Game not found");
  if (game.players.some(p => p.userId === userId)) return game;
  if (game.status !== 'waiting') throw new Error('Already started');
  throw Error('Game full');
}

async function startGame(gameId, userId) {
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");

  if (game.ownerUserId !== userId || game.status !== 'waiting') throw new Error('Only the owner can start a waiting game');
  if (game.mode === 'cutthroat' && (game.quick || game.players.length !== game.maxPlayers)) throw new Error('Every seat must be filled');
  const { rules: ruleConfig } = await catalog();
  const rules = getRules(game.mode);
  rules.initMatch(game, ruleConfig);
  rules.initRound(game, ruleConfig);
  resetClock(game);

  await game.save();
  return game;
}

async function practice(userId,name='You',maxPlayers=4,matchRule) {
  const config=await catalog();
  const rule = normalizeMatchRule(matchRule);
  const seats = rule === 'teams' ? 4 : maxPlayers;
  if(!config.rules.seatOptions.includes(seats))throw Error('Invalid practice size');
  const game = new Game({
    mode:'cutthroat', matchRule:rule, practice:true, maxPlayers:seats, ownerUserId:userId,
    players:[name,...config.bots.slice(0,seats-1)].map((displayName,i) => ({
      userId:i ? 'bot-'+i : userId, displayName
    }))
  });
  const rules = getRules(game.mode);
  rules.initMatch(game, config.rules);
  rules.initRound(game, config.rules);
  return game.save();
}

function resetClock(game) {
  if (!game.practice && game.mode==='cutthroat')
    game.turnDeadline=game.status==='in_progress' && game.phase==='playing'
      ? new Date(Date.now()+1000*game.turnSeconds) : undefined;
}

async function playMove({ gameId, userId, tile, end, action, revision, isAccount = true }) {
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");
  if (!game.practice && !isAccount) {
    const err = new Error('Create an account to play live matches and with friends.');
    err.status = 401;
    throw err;
  }

  const rules = getRules(game.mode);

  const turnIndex = game.currentTurnIndex;
  if (!game.practice && game.mode==='cutthroat') {
    if (!game.players.some(p=>p.userId===userId)) throw Error('Not seated');
    if (game.turnDeadline && game.turnDeadline<=new Date()) throw Error('Turn expired');
    if (revision!==game.__v || game.status!=='in_progress') throw Error('Refresh table');
    if (action==='deal' && game.phase==='round_end') {
      const { rules: ruleConfig } = await catalog();
      rules.initRound(game, ruleConfig);
      resetClock(game);
      return game.save();
    }
    if (action && !['play','pass','draw'].includes(action)) throw Error('Invalid live action');
    if (action==='pass' && tile!=null) throw Error('Unexpected tile');
    if (action==='pass') tile=null;
  }
  if (game.practice) {
    if (game.ownerUserId !== userId) throw new Error('Not your table');
    if (revision !== game.__v || game.status !== 'in_progress') throw new Error('Refresh table');
    if (action === 'deal') {
      if (game.phase !== 'round_end') throw new Error('Round in progress');
      const { rules: ruleConfig } = await catalog();
      rules.initRound(game, ruleConfig);
      return game.save();
    }
    if (action === 'bot') {
      if (!turnIndex) throw new Error('Your turn');
      const bot = game.players[turnIndex];
      userId = bot.userId;
      if(game.boneyard.length && !rules.pick(game,bot))action='draw';
      ({tile,end} = rules.pick(game,bot) || {tile:null});
    }
  }
  if(action==='draw'){
    const p=game.players[turnIndex];
    if(game.mode!=='cutthroat'||game.phase!=='playing'||p.userId!==userId||
       !game.boneyard.length||rules.pick(game,p))throw Error('Cannot draw now');
    let drawn=0;
    do{
      const drawnTile=game.boneyard.pop();
      p.hand.push({left:drawnTile.left,right:drawnTile.right,...(drawnTile.skin != null ? { skin: drawnTile.skin } : {})});
      drawn++;
    }while(game.boneyard.length && !rules.pick(game,p));
    game.moves.push({userId,turnIndex,roundNumber:game.roundNumber,drawn});
    game.lastMoveAt=new Date();
    // Drawing keeps the original turn and deadline until a tile is played.
    if(rules.pick(game,p))return game.save();
    tile=null;
  }
  rules.handleMove(game, { userId, tile, end });
  game.moves.push({userId, turnIndex, roundNumber:game.roundNumber,
    tile:tile ? {left:tile[0],right:tile[1]} : null,
    ...(!tile?{openLeft:game.leftEnd,openRight:game.rightEnd}:{}), side:tile ? end : undefined});
  game.lastMoveAt = new Date();

  const roundCheck = rules.checkRoundOver(game);
  if (roundCheck.isOver) {
    if(game.mode==='cutthroat'){
      const config=await catalog();
      game.lastReward=config.roundReward;
      game.lastBonus=config.winBonus;
      for(const p of game.players) {
        p.earnedCoins??=prior(game.roundNumber-1,p.wins);
        p.earnedCoins+=config.roundReward+(roundCheck.winnerUserId===p.userId?config.winBonus:0);
      }
    }
    const matchCheck = rules.checkMatchOver(game);

    if (matchCheck.isOver) {
      game.status = 'completed';
      game.phase = 'round_end';
      game.matchWinnerUserId = matchCheck.winnerUserId;
      game.sixedPlayerIds = matchCheck.sixedPlayerIds || [];
    } else if (game.practice || game.mode==='cutthroat') {
      game.phase = 'round_end';
    } else {
      const { rules: ruleConfig } = await catalog();
      rules.initRound(game, ruleConfig);
    }
  }

  // A blocked hand was already settled above. Stop at the first legal turn.
  if(!game.practice && game.mode==='cutthroat' && !game.boneyard.length && game.phase==='playing'){
    for(let i=0;i<game.players.length;i++){
      const turnIndex=game.currentTurnIndex;
      const player=game.players[turnIndex];
      if(rules.pick(game,player)) break;
      rules.handleMove(game,{userId:player.userId,tile:null});
      game.moves.push({userId:player.userId,turnIndex,roundNumber:game.roundNumber,
        tile:null,openLeft:game.leftEnd,openRight:game.rightEnd});
    }
  }
  resetClock(game);
  await game.save();
  return game;
}

// One waiting document per clock, guarded by a unique sparse index and revision checks.
// The fourth seat and first deal are committed together.
async function quickMatch(userId,displayName,leaveId,turnSeconds,matchRule){
  const { rules: ruleConfig } = await catalog();
  const rule = normalizeMatchRule(matchRule);
  const duration = rule === 'teams' || turnSeconds === ruleConfig.blitzSeconds ? ruleConfig.blitzSeconds : ruleConfig.quickSeconds;
  const queueKey = rule === 'teams'
    ? "cutthroat-4-teams-blitz"
    : (duration === ruleConfig.blitzSeconds ? "cutthroat-4-blitz" : "cutthroat-4")
      + (rule === 'cutthroat' ? '-cutthroat' : '');
  await Game.init();
  for(let attempt=0;attempt<12;attempt++){
    const room=await Game.findOne(leaveId?{_id:leaveId,quick:true,status:'waiting'}:{queueKey});
    try{
      if(leaveId){
        if(!room || room.id!==leaveId || !room.players.some(p=>p.userId===userId))throw Error('Queue changed');
        if(room.players.length===1){
          const result=await Game.deleteOne({_id:room._id,__v:room.__v,queueKey:room.queueKey});
          if(!result.deletedCount)continue;
          return null;
        }
        room.players=room.players.filter(p=>p.userId!==userId);
        room.ownerUserId=room.players[0].userId;
        return await room.save();
      }
      if(!room)return await Game.create({mode:'cutthroat',matchRule:rule,quick:true,queueKey,
        ownerUserId:userId,turnSeconds:duration,players:[{userId,displayName}]});
      if(room.players.some(p=>p.userId===userId))return room;
      room.players.push({userId,displayName});
      if(room.players.length===4){
        room.queueKey=undefined;
        const rules=getRules(room.mode);
        rules.initMatch(room, ruleConfig);
        rules.initRound(room, ruleConfig);
        resetClock(room);
      }
      return await room.save();
    }catch(e){if(e.code!==11000 && e.name!=='VersionError' && e.name!=='DocumentNotFoundError')throw e;}
  }
  throw Error('Queue busy. Retry.');
}

async function leaveGame(gameId, userId) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const game = await Game.findOne({ _id: gameId, practice: { $ne: true }, quick: { $ne: true }, status: 'waiting' });
    if (!game || !game.players.some(p => p.userId === userId)) throw Error('Room cannot be left');
    try {
      if (game.players.length === 1) {
        const result = await Game.deleteOne({ _id: game._id, __v: game.__v, status: 'waiting' });
        if (!result.deletedCount) continue;
        return null;
      }
      game.players = game.players.filter(p => p.userId !== userId);
      if (game.ownerUserId === userId) game.ownerUserId = game.players[0].userId;
      return await game.save();
    } catch (e) {
      if (e.name !== 'VersionError' && e.name !== 'DocumentNotFoundError') throw e;
    }
  }
  throw Error('Room busy. Retry.');
}

module.exports = { normalizeMatchRule, quickMatch, leaveGame,
  createGame, joinGame, startGame, playMove, practice
};
