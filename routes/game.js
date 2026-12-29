const router = require('express').Router();
const gameService = require('../services/gameService');
const Game = require('../models/game');
const gameEvents = require("../events/gameEvents");
const notifyTurn  = require('../helpers/notifs');
const { catalog } = require('../services/catalog');

router.use((req,res,next) => {
  if (!req.userId) return res.status(401).json({error:'Missing x-user-id'});
  next();
});

const requireAccount = (req, res, next) => req.profile ? next() : res.status(401).json({ error: 'Create an account to play live matches and with friends.' });

router.use(require('../services/storeBilling').identity);
router.use('/games/:id/chat',require('./chat'));
router.get('/stats',require('../services/stats'));
router.use('/friends',require('./friends'));
router.use('/finishers',require('./finishers'));

// Local guest IDs are bearer credentials. Never publish another player's ID.
function seatId(game,id) {
  if (!id || game.practice || game.mode!=='cutthroat') return id;
  return 'seat-'+game.players.findIndex(p=>p.userId===id);
}
async function view(game,userId) {
  const state = game.toObject();
  state.recap=require('../services/recap').recap(game,userId);
  if(game.mode==='cutthroat'){
    const ids=game.players.map(p=>p.userId).filter(id=>id && !id.startsWith('bot-'));
    const [styles,c]=await Promise.all([
      ids.length ? require('./finishers').styles(ids) : [],
      catalog()
    ]);
    for(const p of state.players){
      const style=p.userId && !p.userId.startsWith('bot-') ? styles.find(s=>s._id===p.userId) : null;
      const theme=style?.seatThemes?.[0];
      const effect=style?.equipped;
      const placement=style?.equippedPlacement;
      p.theme=c.themes[theme]?.enabled?theme:0;
      p.effect=c.effects[effect]?.enabled?effect:0;
      p.placement=c.placements[placement]?.enabled?placement:0;
      p.character=style?.character||[];
    }
  }
  state.viewerIndex=state.players.findIndex(p=>p.userId===userId);
  state.serverNow=Date.now();
  if (state.turnDeadline && state.turnDeadline<=new Date(state.serverNow)) state.status='expired';
  state.stockCount=state.boneyard.length;
  delete state.queueKey;
  delete state.boneyard;
  {
    for (const p of state.players) {
      delete p.seenMoves;
      p.count = p.hand.length;
      if (p.userId !== userId) delete p.hand;
    }
    if (!game.practice && game.mode==='cutthroat') {
      const id=value=>seatId(game,value);
      for (const p of state.players) p.userId=id(p.userId);
      for (const tile of state.board) tile.playedBy=id(tile.playedBy);
      for (const key of ['ownerUserId','matchWinnerUserId','lastRoundWinnerUserId']) state[key]=id(state[key]);
      state.sixedPlayerIds=state.sixedPlayerIds.map(id);
      if (state.moves.length) state.moves.at(-1).userId=id(state.moves.at(-1).userId);
    }
    state.lastMove = state.moves.at(-1);
    delete state.moves;
  }
  return state;
}

router.post('/quick',requireAccount,async(req,res)=>{
  const game=await gameService.quickMatch(req.userId,req.profile?.displayName||req.body?.displayName||'Guest',null,req.body?.turnSeconds);
  gameEvents.emit('update',game);
  res.json(await view(game,req.userId));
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

router.post('/practice', async (req,res) => {
  try {
    const game = await gameService.practice(req.userId,req.profile?.displayName,req.body?.maxPlayers??4);
    res.json(await view(game,req.userId));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/games', requireAccount, async (req, res) => {
  try {
    const game = await gameService.createGame({
      mode: req.body.mode || "cutthroat",
      turnSeconds:req.body.turnSeconds,
      ownerUserId: req.userId,
      ownerName: req.profile?.displayName || req.body.displayName,
      maxPlayers: req.body.maxPlayers || 4
    });

    gameEvents.emit("update", game);

    res.json(await view(game,req.userId));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// LIST games -> GET /api/games
router.get('/games', async (req, res) => {
  try {
    const games = await Game.find({ 'players.userId': req.userId })
      .sort({ updatedAt: -1 })
      .limit(50);
    res.json({ games:await Promise.all(games.map(g=>view(g,req.userId))) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// GET one -> GET /api/games/:id
router.get('/games/:id', async (req, res) => {
  const game = await Game.findOne({_id:req.params.id,'players.userId':req.userId});
  if (!game || (game.practice && game.ownerUserId!==req.userId)) return res.sendStatus(404);
  res.json(await view(game,req.userId));
});

router.post('/games/:id/join', requireAccount, async (req, res) => {
  try {
    const game = await gameService.joinGame({
      gameId: req.params.id,
      userId: req.userId,
      displayName: req.profile?.displayName || req.body.displayName
    });

    gameEvents.emit("update", game);
    
    res.json(await view(game,req.userId));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/games/:id/start', requireAccount, async (req, res) => {
  try {
    const game = await gameService.startGame(req.params.id,req.userId);

     //  Broadcast
    gameEvents.emit("update", game);

    res.json(await view(game,req.userId));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/games/:id/move', async (req, res) => {
   try {
    if (!req.profile) {
      const target = await Game.findById(req.params.id, 'practice').lean();
      if (target && !target.practice)
        return res.status(401).json({ error: 'Create an account to play live matches and with friends.' });
    }
    const {tile,end,action,revision} = req.body;
    const game = await gameService.playMove({gameId:req.params.id,userId:req.userId,tile,end,action,revision});
    const next = game.players[game.currentTurnIndex];
    if (game.phase==='playing' && !game.practice && next && next.userId!==req.userId && game.status==='in_progress')
      notifyTurn(next.userId,game);
    gameEvents.emit('update',game);
    res.json(await view(game,req.userId));
  }
  catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// GET /api/games/inbox
router.get('/games-inbox', async (req, res) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: "Missing x-user-id" });
    }

    const games = await Game.find({ 'players.userId': userId })
      .sort({ lastMoveAt: -1 })
      .limit(100);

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

    res.json({ games: result });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Acknowledging a snapshot must not change the turn, game revision or inbox order.
router.post('/games/:id/seen',requireAccount,async(req,res)=>{
  const through=req.body?.through;
  if(!Number.isSafeInteger(through)||through<1) return res.sendStatus(400);
  const result=await Game.updateOne({_id:req.params.id,practice:false,mode:'cutthroat',
    'players.userId':req.userId,$expr:{$gte:[{$size:'$moves'},through]}},
    {$max:{'players.$.seenMoves':through}},{timestamps:false});
  res.sendStatus(result.matchedCount?204:404);
});

router.get('/games/:id/history', async (req, res) => {
  const game = await Game.findOne({_id:req.params.id,'players.userId':req.userId}, { moves: 1,players:1,practice:1,mode:1 });
  if (!game) return res.status(404).json({ error: "Game not found" });
  res.json({ moves: game.moves.map(m=>({...m.toObject(),userId:seatId(game,m.userId)})) });
});



router.use((err,req,res,next) => {
  res.status(err.name==='CastError' ? 400 : 500).json({error:'Could not load game'});
});
module.exports = router;
