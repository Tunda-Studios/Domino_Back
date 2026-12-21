const {getRules} = require('./rules')
const {catalog,prior}=require('./catalog');
const Game = require('../models/game');

async function createGame({ mode, ownerUserId, ownerName, maxPlayers, turnSeconds=86400 }) {
  if (mode==='cutthroat' && maxPlayers!==4) throw Error('Four seats required');
  if (![300,3600,86400].includes(turnSeconds)) throw Error('Invalid turn duration');
  const game = new Game({
    turnSeconds,
    mode,
    ownerUserId,
    maxPlayers,
    players: [{ userId: ownerUserId, displayName: ownerName, wins: 0 }]
  });

  await game.save();
  return game;
}

async function joinGame({ gameId, userId, displayName }) {
  // Adding the seat and checking capacity must be one write.
  const joined = await Game.findOneAndUpdate({
    _id:gameId,status:'waiting','players.userId':{$ne:userId},
    $expr:{$lt:[{$size:'$players'},'$maxPlayers']}
  },{$push:{players:{userId,displayName}},$inc:{__v:1}},{new:true,runValidators:true});
  if (joined) return joined;
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");
  if (!game.practice && game.players.some(p => p.userId === userId)) return game;
  if (game.status !== 'waiting') throw new Error('Already started');
  throw Error('Game full');
}

async function startGame(gameId, userId) {
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");

  if (game.ownerUserId !== userId || game.status !== 'waiting') throw new Error('Only the owner can start a waiting game');
  if (game.mode === 'cutthroat' && game.players.length !== 4) throw new Error('Four players required');
  const rules = getRules(game.mode);
  rules.initMatch(game);
  rules.initRound(game);
  resetClock(game);

  await game.save();
  return game;
}

async function practice(userId,name='You') {
  const config=await catalog();
  const game = new Game({
    mode:'cutthroat', practice:true, ownerUserId:userId,
    players:[name,...config.bots].map((displayName,i) => ({
      userId:i ? 'bot-'+i : userId, displayName
    }))
  });
  const rules = getRules(game.mode);
  rules.initMatch(game);
  rules.initRound(game);
  return game.save();
}

function resetClock(game) {
  if (!game.practice && game.mode==='cutthroat')
    game.turnDeadline=game.status==='in_progress' && game.phase==='playing'
      ? new Date(Date.now()+1000*game.turnSeconds) : undefined;
}

async function playMove({ gameId, userId, tile, end, action, revision }) {
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");

  const rules = getRules(game.mode);

  const turnIndex = game.currentTurnIndex;
  if (!game.practice && game.mode==='cutthroat') {
    if (!game.players.some(p=>p.userId===userId)) throw Error('Not seated');
    if (game.turnDeadline && game.turnDeadline<=new Date()) throw Error('Turn expired');
    if (revision!==game.__v || game.status!=='in_progress') throw Error('Refresh table');
    if (action==='deal' && game.phase==='round_end') {
      rules.initRound(game);
      resetClock(game);
      return game.save();
    }
    if (action && !['play','pass'].includes(action)) throw Error('Invalid live action');
    if (action==='pass' && tile!=null) throw Error('Unexpected tile');
    if (action==='pass') tile=null;
  }
  if (game.practice) {
    if (game.ownerUserId !== userId) throw new Error('Not your table');
    if (revision !== game.__v || game.status !== 'in_progress') throw new Error('Refresh table');
    if (action === 'deal') {
      if (game.phase !== 'round_end') throw new Error('Round in progress');
      rules.initRound(game);
      return game.save();
    }
    if (action === 'bot') {
      if (!turnIndex) throw new Error('Your turn');
      const bot = game.players[turnIndex];
      userId = bot.userId;
      ({tile,end} = rules.pick(game,bot) || {tile:null});
    }
  }
  rules.handleMove(game, { userId, tile, end });
  game.moves.push({userId, turnIndex, roundNumber:game.roundNumber,
    tile:tile ? {left:tile[0],right:tile[1]} : null, side:tile ? end : undefined});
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
      rules.initRound(game);
    }
  }

  // A blocked hand was already settled above. Stop at the first legal turn.
  if(!game.practice && game.mode==='cutthroat' && game.phase==='playing'){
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

module.exports = {
  createGame, joinGame, startGame, playMove, practice
};
