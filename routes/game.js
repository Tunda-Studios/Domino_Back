const router = require('express').Router();
const gameService = require('../services/gameService');
const Game = require('../models/game');
const gameEvents = require("../events/gameEvents");
const notifyTurn  = require('../helpers/notifs');
const { catalog } = require('../services/catalog');
const wardrobe=require('../services/wardrobe');
const { createRateLimiter } = require('../helpers/rateLimit');

const userOrIp = req => req.userId || req.ip;
const practiceLimiter = createRateLimiter({ windowMs: 600000, max: 20, keyFn: userOrIp });
const createGameLimiter = createRateLimiter({ windowMs: 600000, max: 30, keyFn: userOrIp });
const statsLimiter = createRateLimiter({ windowMs: 60000, max: 60, keyFn: userOrIp });
const finishersLimiter = createRateLimiter({ windowMs: 60000, max: 60, keyFn: userOrIp });
const nudgeLimiter = createRateLimiter({ windowMs: 60000, max: 10, keyFn: userOrIp, message: 'Too many nudges. Please wait.' });

const bodyOf = req => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const INTERNAL_ERROR_NAMES = new Set([
  'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError',
  'MongoError', 'MongoServerError', 'MongoNetworkError', 'MongoTimeoutError',
  'MongooseError', 'VersionError', 'DocumentNotFoundError'
]);
function sendGameError(res, err, fallback = 'Request failed') {
  if (!err) return res.status(400).json({ error: fallback });
  if (err.name === 'CastError' || err.name === 'ValidationError') {
    return res.status(400).json({ error: fallback });
  }
  if (INTERNAL_ERROR_NAMES.has(err.name) || typeof err.code === 'number') {
    console.error('Game route error:', err);
    return res.status(500).json({ error: fallback });
  }
  if (err.code === 'GAME_LIMIT_REACHED') {
    return res.status(err.status || 403).json({
      error: err.message || fallback,
      code: err.code,
      activeGames: err.activeGames,
      maxActiveGames: err.maxActiveGames
    });
  }
  return res.status(err.status || 400).json({ error: err.message || fallback });
}

router.use((req,res,next) => {
  if (!req.userId) return res.status(401).json({error:'Missing x-user-id'});
  next();
});

const requireAccount = (req, res, next) => req.profile ? next() : res.status(401).json({ error: 'Create an account to play live matches and with friends.' });

router.use(require('../services/storeBilling').identity);
router.use('/games/:id/chat',require('./chat'));
router.get('/stats',statsLimiter,require('../services/stats'));
router.use('/friends',require('./friends'));
router.use('/finishers',finishersLimiter,require('./finishers'));

// Local guest IDs are bearer credentials. Never publish another player's ID.
function seatId(game,id) {
  if (!id || game.practice || game.mode!=='cutthroat') return id;
  return 'seat-'+game.players.findIndex(p=>p.userId===id);
}
async function view(game,userId,ctx) {
  const raw = typeof game.toObject === 'function' ? game.toObject() : game;
  const state = {
    ...raw,
    matchRule: raw.matchRule || 'first_to_6',
    players: (raw.players || []).map(p => ({ ...p })),
    board: (raw.board || []).map(t => ({ ...t })),
    sixedPlayerIds: [...(raw.sixedPlayerIds || [])],
  };
  state.recap=require('../services/recap').recap(raw,userId);
  if(raw.mode==='cutthroat'){
    let stylesById = ctx?.stylesById;
    let c = ctx?.catalog;
    if(!stylesById || !c){
      const ids=!stylesById ? raw.players.map(p=>p.userId).filter(id=>id && !id.startsWith('bot-')) : [];
      const [styles,fetchedCatalog]=await Promise.all([
        stylesById ? null : (ids.length ? require('./finishers').styles(ids) : []),
        c ? null : catalog()
      ]);
      if(!stylesById) stylesById=new Map(styles.map(s=>[s._id,s]));
      if(!c) c=fetchedCatalog;
    }
    for(const p of state.players){
      const style=p.userId && !p.userId.startsWith('bot-') ? stylesById.get(p.userId) : null;
      const theme=style?.seatThemes?.[0];
      const effect=style?.equipped;
      const placement=style?.equippedPlacement;
      p.theme=c.themes[theme]?.enabled?theme:0;
      p.effect=c.effects[effect]?.enabled?effect:0;
      p.placement=c.placements[placement]?.enabled?placement:0;
      p.word=c.words[style?.equippedWord]?.enabled && style.words?.includes(style.equippedWord)?style.equippedWord:0;
      p.character=wardrobe.normalize(style?.character||[]);
    }
  }
  state.viewerIndex=state.players.findIndex(p=>p.userId===userId);
  state.serverNow=Date.now();
  state.nudge=raw.practice ? null : gameService.nudgeState(raw, userId, state.serverNow);
  if (state.turnDeadline && state.turnDeadline<=new Date(state.serverNow)) state.status='expired';
  state.stockCount=(raw.boneyard || []).length;
  delete state.queueKey;
  delete state.boneyard;
  {
    const lastRawMove = raw.moves?.length ? raw.moves.at(-1) : undefined;
    const lastMove = lastRawMove ? { ...lastRawMove } : undefined;
    const blockedReveal = state.phase === 'round_end' && state.players.length > 0 && state.players.every(p => Array.isArray(p.hand) && p.hand.length > 0);
    for (const p of state.players) {
      delete p.seenMoves;
      p.count = (p.hand || []).length;
      if (p.userId !== userId && !blockedReveal) delete p.hand;
    }
    if (!raw.practice && raw.mode==='cutthroat') {
      const seatIndex=new Map(raw.players.map((p,i)=>[p.userId,i]));
      const id=value=>value ? 'seat-'+(seatIndex.has(value) ? seatIndex.get(value) : -1) : value;
      for (const p of state.players) p.userId=id(p.userId);
      for (const tile of state.board) tile.playedBy=id(tile.playedBy);
      for (const key of ['ownerUserId','matchWinnerUserId','lastRoundWinnerUserId']) state[key]=id(state[key]);
      state.sixedPlayerIds=state.sixedPlayerIds.map(id);
      if (lastMove) lastMove.userId=id(lastMove.userId);
      if (state.nudge) {
        state.nudge.fromUserId=id(state.nudge.fromUserId);
        state.nudge.targetUserId=id(state.nudge.targetUserId);
      }
    }
    state.lastMove = lastMove;
    delete state.moves;
  }
  return state;
}

function notifyTurnIfReady(game, actorUserId) {
  if (!game || game.practice || game.status !== 'in_progress' || game.phase !== 'playing') return;
  const next = game.players?.[game.currentTurnIndex];
  if (next && next.userId !== actorUserId) notifyTurn(next.userId, game);
}

router.post('/quick',requireAccount,async(req,res)=>{
  try{
    const body=bodyOf(req);
    const game=await gameService.quickMatch(req.userId,req.profile?.displayName||body.displayName||'Guest',null,body.turnSeconds,body.matchRule);
    notifyTurnIfReady(game,req.userId);
    gameEvents.emit('update',game);
    res.json(await view(game,req.userId));
  }catch(e){
    sendGameError(res,e,'Could not join quick match');
  }
});
router.post('/games/:id/cancel-quick',requireAccount,async(req,res)=>{
  try{
    const room=await gameService.quickMatch(req.userId,null,req.params.id);
    if(room)gameEvents.emit('update',room);
    res.sendStatus(204);
  }catch{res.status(409).json({error:'Refresh room'});}
});

router.post('/games/:id/leave',requireAccount,async(req,res)=>{
  try{
    const room=await gameService.leaveGame(req.params.id,req.userId);
    if(room)gameEvents.emit('update',room);
    res.sendStatus(204);
  }catch{res.status(409).json({error:'Refresh room'});}
});

router.post('/practice', practiceLimiter, async (req,res) => {
  try {
    const body = bodyOf(req);
    const game = await gameService.practice(req.userId,req.profile?.displayName,body.maxPlayers??4,body.matchRule);
    res.json(await view(game,req.userId));
  } catch (e) {
    sendGameError(res, e, 'Could not start practice game');
  }
});

router.post('/games', requireAccount, createGameLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    const game = await gameService.createGame({
      mode: body.mode || "cutthroat",
      matchRule: body.matchRule,
      turnSeconds: body.turnSeconds,
      ownerUserId: req.userId,
      ownerName: req.profile?.displayName || body.displayName,
      maxPlayers: body.maxPlayers || 4
    });

    gameEvents.emit("update", game);

    res.json(await view(game,req.userId));
  } catch (e) {
    sendGameError(res, e, 'Could not create game');
  }
});

// LIST games -> GET /api/games
router.get('/games', async (req, res) => {
  try {
    const games = await Game.find({ 'players.userId': req.userId })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
    const cutthroatGames = games.filter(g => g.mode === 'cutthroat');
    let ctx;
    if (cutthroatGames.length) {
      const ids = [...new Set(
        cutthroatGames.flatMap(g => (g.players || []).map(p => p.userId))
          .filter(id => id && !id.startsWith('bot-'))
      )];
      const [styles, c] = await Promise.all([
        ids.length ? require('./finishers').styles(ids) : [],
        catalog()
      ]);
      ctx = { stylesById: new Map(styles.map(s => [s._id, s])), catalog: c };
    }
    res.json({ games:await Promise.all(games.map(g=>view(g,req.userId,ctx))) });
  } catch (e) {
    sendGameError(res, e, 'Could not load games');
  }
});

// GET one -> GET /api/games/:id
router.get('/games/:id', async (req, res) => {
  const game = await Game.findOne({_id:req.params.id,'players.userId':req.userId}).lean();
  if (!game || (game.practice && game.ownerUserId!==req.userId)) return res.sendStatus(404);
  res.json(await view(game,req.userId));
});

router.post('/games/:id/join', requireAccount, async (req, res) => {
  try {
    const body = bodyOf(req);
    const game = await gameService.joinGame({
      gameId: req.params.id,
      userId: req.userId,
      displayName: req.profile?.displayName || body.displayName
    });

    gameEvents.emit("update", game);
    
    res.json(await view(game,req.userId));
  } catch (e) {
    sendGameError(res, e, 'Could not join game');
  }
});

router.post('/games/:id/start', requireAccount, async (req, res) => {
  try {
    const game = await gameService.startGame(req.params.id,req.userId);
    notifyTurnIfReady(game, req.userId);

     //  Broadcast
    gameEvents.emit("update", game);

    res.json(await view(game,req.userId));
  } catch (e) {
    sendGameError(res, e, 'Could not start game');
  }
});

router.post('/games/:id/move', async (req, res) => {
  try {
    const {tile,end,action,revision} = bodyOf(req);
    const game = await gameService.playMove({
      gameId:req.params.id,userId:req.userId,tile,end,action,revision,isAccount:Boolean(req.profile)
    });
    notifyTurnIfReady(game, req.userId);
    gameEvents.emit('update',game);
    res.json(await view(game,req.userId));
  }
  catch (e) {
    sendGameError(res, e, 'Could not apply move');
  }
});

router.post('/games/:id/nudge', requireAccount, nudgeLimiter, async (req, res) => {
  try {
    const game = await gameService.nudgeGame(req.params.id, req.userId);
    res.json(await view(game, req.userId));
  } catch (e) {
    if (e && e.status === 429) {
      return res.status(429).json({
        error: e.message,
        retryAfter: e.retryAfter || 0,
        alreadyNudged: Boolean(e.alreadyNudged)
      });
    }
    sendGameError(res, e, 'Could not send nudge');
  }
});

// GET /api/games/inbox
router.get('/games-inbox', async (req, res) => {
  try {
    const userId = req.userId;

    const games = await Game.find({ 'players.userId': userId })
      .select('mode matchRule status phase turnDeadline roundNumber maxPlayers turnSeconds quick practice lastMoveAt updatedAt lastRoundWinnerUserId currentTurnIndex players.userId players.displayName')
      .sort({ lastMoveAt: -1 })
      .limit(100)
      .lean();

    // Map to a light-weight inbox DTO
    const result = games.map(g => {
      const currentPlayer = g.players[g.currentTurnIndex];
      const expired=g.turnDeadline && g.turnDeadline<=new Date();
      const myTurn = !expired && g.status==='in_progress' && g.phase==='playing' && currentPlayer && currentPlayer.userId === userId;

      const opponentNames = g.players
        .filter(p => p.userId !== userId)
        .map(p => p.displayName || p.userId);

      return {
        _id: g._id,
        mode: g.mode,
        matchRule: g.matchRule || 'first_to_6',
        status: expired?'expired':g.status, turnDeadline:g.turnDeadline,
        myTurn,
        roundNumber: g.roundNumber || 0,
        playersCount: g.players.length,
        maxPlayers: g.maxPlayers || 4,
        turnSeconds: g.turnSeconds || 86400,
        quick: Boolean(g.quick),
        practice: Boolean(g.practice),
        opponentNames,
        lastMoveAt: g.lastMoveAt || g.updatedAt,
        lastRoundWinnerUserId: seatId(g,g.lastRoundWinnerUserId) || null
      };
    });

    res.json({ games: result, maxActiveGames: gameService.MAX_FREE_ACTIVE_GAMES });
  } catch (e) {
    sendGameError(res, e, 'Could not load inbox');
  }
});

// Acknowledging a snapshot must not change the turn, game revision or inbox order.
router.post('/games/:id/seen',requireAccount,async(req,res)=>{
  const through=bodyOf(req).through;
  if(!Number.isSafeInteger(through)||through<1) return res.sendStatus(400);
  const result=await Game.updateOne({_id:req.params.id,practice:false,mode:'cutthroat',
    'players.userId':req.userId,$expr:{$gte:[{$size:'$moves'},through]}},
    {$max:{'players.$.seenMoves':through}},{timestamps:false});
  res.sendStatus(result.matchedCount?204:404);
});

router.get('/games/:id/history', async (req, res) => {
  const game = await Game.findOne({_id:req.params.id,'players.userId':req.userId}, { moves: 1, 'players.userId': 1, practice: 1, mode: 1 }).lean();
  if (!game) return res.status(404).json({ error: "Game not found" });
  res.json({ moves: game.moves.map(m=>({...m,userId:seatId(game,m.userId)})) });
});



router.use((err,req,res,next) => {
  res.status(err.name==='CastError' ? 400 : 500).json({error:'Could not load game'});
});
module.exports = router;
