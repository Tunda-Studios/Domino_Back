const {getRules} = require('./rules')
const Game = require('../models/game');

async function createGame({ mode, ownerUserId, ownerName, maxPlayers }) {
  const game = new Game({
    mode,
    ownerUserId,
    maxPlayers,
    players: [{ userId: ownerUserId, displayName: ownerName, wins: 0 }]
  });

  await game.save();
  return game;
}

async function joinGame({ gameId, userId, displayName }) {
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");
  if (game.status !== 'waiting') throw new Error('Already started');
  if (game.players.some(p => p.userId === userId)) return game;
  if (game.players.length >= game.maxPlayers) throw new Error("Game full");

  game.players.push({ userId, displayName, wins: 0 });
  await game.save();
  return game;
}

async function startGame(gameId, userId) {
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");

  if (game.ownerUserId !== userId || game.status !== 'waiting') throw new Error('Only the owner can start a waiting game');
  if (game.mode === 'cutthroat' && game.players.length !== 4) throw new Error('Four players required');
  const rules = getRules(game.mode);
  rules.initMatch(game);
  rules.initRound(game);

  await game.save();
  return game;
}

async function practice(userId) {
  const game = new Game({
    mode:'cutthroat', practice:true, ownerUserId:userId,
    players:['You','Maya','Leo','Jules'].map((displayName,i) => ({
      userId:i ? 'bot-'+i : userId, displayName
    }))
  });
  const rules = getRules(game.mode);
  rules.initMatch(game);
  rules.initRound(game);
  return game.save();
}

async function playMove({ gameId, userId, tile, end, action, revision }) {
  const game = await Game.findById(gameId);
  if (!game) throw new Error("Game not found");

  const rules = getRules(game.mode);

  const turnIndex = game.currentTurnIndex;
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
    const matchCheck = rules.checkMatchOver(game);

    if (matchCheck.isOver) {
      game.status = 'completed';
      game.phase = 'round_end';
      game.matchWinnerUserId = matchCheck.winnerUserId;
      game.sixedPlayerIds = matchCheck.sixedPlayerIds || [];
    } else if (game.practice) {
      game.phase = 'round_end';
    } else {
      rules.initRound(game);
    }
  }

  await game.save();
  return game;
}

module.exports = {
  createGame, joinGame, startGame, playMove, practice
};
