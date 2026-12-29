global.__basedir = __dirname;
const express = require('express');
const app = express();
require("dotenv").config();

const http = require("http"); 
const WebSocket  = require("ws"); 
const gameEvents = require("./events/gameEvents");

// get config
const config = require(__basedir + "/config");
const { PORT: port } = config;
require(__basedir + "/helpers/mongoose");

//connect to the database
const mongoose = require('mongoose');

const gameRouter = require('./routes/game');
const Game = require('./models/game'); // Added import for Game model

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
  next();
});
app.use(express.json({ limit: '16kb' }));

app.use((req, res, next) => {
  req.userId = req.header('x-user-id');
  next();
});
const auth=require('./routes/auth');
app.use('/',require('./routes/legal'));
app.use('/api/webhooks',require('./routes/webhooks'));
app.use('/api/auth',auth.router);
app.use('/api',auth.identify,gameRouter);

app.get("/", (req, res) => {
  res.send("Node.js server is running!");
});

app.get('/health', (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ ok: ready, mongoStatus: ready ? 'connected' : 'disconnected' });
});

//create http server + websockets
const server = http.createServer(app);

//create websocket server
const wss = new WebSocket.Server({ server });

console.log("WebSocket server created");

//handle websocket connections
// A notification contains only a revision. Clients fetch their own filtered view.
const rooms = new Map();
function leaveRoom(ws) {
  const id = ws.gameId;
  if (!id) return;
  const set = rooms.get(id);
  if (!set) return;
  set.delete(ws);
  if (!set.size) rooms.delete(id);
}

wss.on('connection', async (ws,req) => {
  ws.on('error',()=>{
    leaveRoom(ws);
    ws.terminate();
  });
  ws.on('close',()=>leaveRoom(ws));
  try {
    const params = new URL(req.url,'http://localhost').searchParams;
    const id = params.get('gameId'), userId = params.get('userId');
    if (!userId || !mongoose.isObjectIdOrHexString(id)) return ws.close(1008);
    if(userId.startsWith('acct-')){
      const session=await auth.resolve(req.headers.authorization);
      if(!session?.user || 'acct-'+session.user._id!==userId) return ws.close(1008);
    }
    const game = await Game.findOne({_id:id,'players.userId':userId}, {__v:1,practice:1,ownerUserId:1}).lean();
    if (!game || (game.practice && game.ownerUserId!==userId)) return ws.close(1008);
    if (ws.readyState!==WebSocket.OPEN) return;
    ws.gameId = id;
    let set = rooms.get(id);
    if (!set) {
      set = new Set();
      rooms.set(id, set);
    }
    set.add(ws);
    ws.send(JSON.stringify({type:'init',gameId:id,revision:game.__v}));
  } catch { ws.close(1011); }
});

gameEvents.on('update',(game,rev) => {
  const gameId = String(typeof game==='object' && game ? game._id : game);
  const clients = rooms.get(gameId);
  if (!clients || !clients.size) return;
  const revision = typeof game==='object' && game ? game.__v : rev;
  const payload = {type:'update',gameId,revision};
  if (typeof game==='object' && game?.style) payload.style = true;
  const message = JSON.stringify(payload);
  for (const client of clients)
    if (client.readyState===WebSocket.OPEN) client.send(message);
});

// Start the server
server.listen(port, process.env.HOST || (process.env.WEBSITE_SITE_NAME ? '0.0.0.0' : '127.0.0.1'), () => {
  console.log(` HTTP + WS running on port ${port}`);
});
