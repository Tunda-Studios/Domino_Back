const {getRules} = require('./rules')
const {catalog,prior}=require('./catalog');
const Game = require('../models/game');
const User = require('../models/user');
const gameEvents = require('../events/gameEvents');

const MAX_FREE_ACTIVE_GAMES = 5;

// Subscription tier (disabled for v1.0 — uncomment when subscriptions launch):
// const MAX_SUBSCRIBER_ACTIVE_GAMES = 25;
// async function isSubscriber(userId) {
//   if (!userId?.startsWith('acct-')) return false;
//   const user = await User.findById(userId.slice(5), 'subscription').lean();
//   return Boolean(user?.subscription?.active && (!user.subscription.expiresAt || user.subscription.expiresAt > new Date()));
// }

async function enforceActiveGameLimit(userId) {
  const now = new Date();
  const activeCount = await Game.countDocuments({
    'players.userId': userId,
    status: { $in: ['waiting', 'in_progress'] },
    $or: [{ turnDeadline: null }, { turnDeadline: { $gt: now } }]
  });
  const limit = MAX_FREE_ACTIVE_GAMES;
  // Subscription override (disabled for v1.0):
  // const limit = (await isSubscriber(userId)) ? MAX_SUBSCRIBER_ACTIVE_GAMES : MAX_FREE_ACTIVE_GAMES;
  if (activeCount >= limit) {
    const err = new Error(`You can have up to ${limit} active games at once. Finish or leave a table in My tables first.`);
    err.status = 403;
    err.code = 'GAME_LIMIT_REACHED';
    err.activeGames = activeCount;
    err.maxActiveGames = limit;
    throw err;
  }
}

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
  await enforceActiveGameLimit(ownerUserId);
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
  if (preview && !preview.players?.some(p => p.userId === userId)) {
    if (preview.players?.length) {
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
    await enforceActiveGameLimit(userId);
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
  await enforceActiveGameLimit(userId);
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
      if(room && room.players.some(p=>p.userId===userId))return room;
      await enforceActiveGameLimit(userId);
      if(!room)return await Game.create({mode:'cutthroat',matchRule:rule,quick:true,queueKey,
        ownerUserId:userId,turnSeconds:duration,players:[{userId,displayName}]});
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

const NUDGE_GRACE_SECONDS = 15;

function nudgeState(game, userId, nowMs = Date.now()) {
  if (!game || game.practice) return null;
  if (game.status !== 'in_progress' || game.phase !== 'playing') return null;

  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const moveCount = (game.moves || []).length;
  const players = game.players || [];
  const callerSeat = players.findIndex(p => p.userId === userId);
  const target = players[game.currentTurnIndex];
  const n = game.nudge || {};
  const sameTurn = n.moveCount === moveCount;
  const byUsers = sameTurn && Array.isArray(n.byUsers) ? n.byUsers : [];
  const alreadyNudged = Boolean(sameTurn && callerSeat >= 0 && byUsers.includes(userId));

  let canNudge = false;
  let retryAfter = 0;

  if (callerSeat >= 0 && target && target.userId !== userId && !alreadyNudged) {
    const turnStartMs = new Date(game.lastMoveAt || game.updatedAt || game.createdAt).getTime();
    const sinceTurnMs = Number.isFinite(turnStartMs) ? now - turnStartMs : NUDGE_GRACE_SECONDS * 1000;
    const graceWait = sinceTurnMs < NUDGE_GRACE_SECONDS * 1000
      ? Math.ceil((NUDGE_GRACE_SECONDS * 1000 - sinceTurnMs) / 1000)
      : 0;

    const cooldownSec = (game.turnSeconds || 86400) <= 60 ? 20 : 60;
    let cooldownWait = 0;
    if (sameTurn && n.at) {
      const elapsedMs = now - new Date(n.at).getTime();
      if (elapsedMs < cooldownSec * 1000) {
        cooldownWait = Math.ceil((cooldownSec * 1000 - elapsedMs) / 1000);
      }
    }

    retryAfter = Math.max(graceWait, cooldownWait);
    canNudge = retryAfter === 0;
  }

  return {
    seq: n.seq || 0,
    fromUserId: n.fromUserId || null,
    fromName: n.fromName || null,
    targetUserId: n.targetUserId || null,
    targetName: n.targetName || null,
    at: n.at || null,
    canNudge,
    alreadyNudged,
    retryAfter
  };
}

async function nudgeGame(gameId, userId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const game = await Game.findById(gameId);
    if (!game) {
      const err = new Error('Game not found');
      err.status = 404;
      throw err;
    }
    if (game.practice) {
      const err = new Error('Nudge is only available in PvP games');
      err.status = 400;
      throw err;
    }
    if (game.status !== 'in_progress' || game.phase !== 'playing') {
      const err = new Error('Game is not awaiting a turn');
      err.status = 409;
      throw err;
    }
    const callerSeat = (game.players || []).findIndex(p => p.userId === userId);
    if (callerSeat < 0) {
      const err = new Error('Not seated');
      err.status = 403;
      throw err;
    }
    const caller = game.players[callerSeat];
    const target = game.players[game.currentTurnIndex];
    if (!target || target.userId === userId) {
      const err = new Error('It is already your turn');
      err.status = 400;
      throw err;
    }

    const moveCount = (game.moves || []).length;
    const now = Date.now();
    const turnStartMs = new Date(game.lastMoveAt || game.updatedAt || game.createdAt).getTime();
    const sinceTurnMs = Number.isFinite(turnStartMs) ? now - turnStartMs : NUDGE_GRACE_SECONDS * 1000;
    if (sinceTurnMs < NUDGE_GRACE_SECONDS * 1000) {
      const err = new Error('Give them a moment before nudging');
      err.status = 429;
      err.retryAfter = Math.ceil((NUDGE_GRACE_SECONDS * 1000 - sinceTurnMs) / 1000);
      throw err;
    }

    const sameTurn = Boolean(game.nudge && game.nudge.moveCount === moveCount);
    const prevByUsers = sameTurn && Array.isArray(game.nudge.byUsers) ? game.nudge.byUsers : [];
    if (sameTurn && prevByUsers.includes(userId)) {
      const err = new Error('You already nudged on this turn');
      err.status = 429;
      err.retryAfter = 0;
      err.alreadyNudged = true;
      throw err;
    }

    const cooldownSec = (game.turnSeconds || 86400) <= 60 ? 20 : 60;
    if (sameTurn && game.nudge.at) {
      const elapsedMs = now - new Date(game.nudge.at).getTime();
      if (elapsedMs < cooldownSec * 1000) {
        const err = new Error('Recently nudged — please wait');
        err.status = 429;
        err.retryAfter = Math.ceil((cooldownSec * 1000 - elapsedMs) / 1000);
        throw err;
      }
    }

    game.nudge = {
      seq: (game.nudge && game.nudge.seq ? game.nudge.seq : 0) + 1,
      fromUserId: userId,
      fromName: caller.displayName,
      targetUserId: target.userId,
      targetName: target.displayName,
      moveCount,
      at: new Date(now),
      byUsers: sameTurn ? [...prevByUsers, userId] : [userId]
    };

    try {
      await game.save();
    } catch (e) {
      if (e.name === 'VersionError' && attempt < 3) continue;
      throw e;
    }
    gameEvents.emit('update', game);
    return game;
  }
  const err = new Error('Room busy. Retry.');
  err.status = 409;
  throw err;
}

module.exports = { MAX_FREE_ACTIVE_GAMES, enforceActiveGameLimit,
  normalizeMatchRule, quickMatch, leaveGame,
  createGame, joinGame, startGame, playMove, practice,
  nudgeGame, nudgeState
};
