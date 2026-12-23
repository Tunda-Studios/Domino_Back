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
const { type } = require('os');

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

if (process.env.NODE_ENV !== 'production') {
  app.get("/test-db", async (req, res) => {
    try {
      const status = mongoose.connection.readyState === 1 ? "connected" : "disconnected";
      res.json({ mongoStatus: status });
    } catch (err) {
      res.json({ mongoStatus: "error", error: err.message });
    }
  });

  app.get('/debug/mongo', (req, res) => {
    const conn = mongoose.connection;
    res.json({
      host: conn.host,
      port: conn.port,
      dbName: conn.name
    });
  });
}

//create http server + websockets
const server = http.createServer(app);

//create websocket server
const wss = new WebSocket.Server({ server });

console.log("WebSocket server created");

//handle websocket connections
// A notification contains only a revision. Clients fetch their own filtered view.
wss.on('connection', async (ws,req) => {
  ws.on('error',()=>ws.terminate());
  try {
    const params = new URL(req.url,'http://localhost').searchParams;
    const id = params.get('gameId'), userId = params.get('userId');
    if (!userId || !mongoose.isObjectIdOrHexString(id)) return ws.close(1008);
    if(userId.startsWith('acct-')){
      const session=await auth.resolve(req.headers.authorization);
      if(!session?.user || 'acct-'+session.user._id!==userId) return ws.close(1008);
    }
    const game = await Game.findOne({_id:id,'players.userId':userId}, {__v:1,practice:1,ownerUserId:1});
    if (!game || (game.practice && game.ownerUserId!==userId)) return ws.close(1008);
    ws.gameId = id;
    if (ws.readyState===WebSocket.OPEN)
      ws.send(JSON.stringify({type:'init',gameId:id,revision:game.__v}));
  } catch { ws.close(1011); }
});

gameEvents.on('update',game => {
  const gameId = String(game._id);
  const message = JSON.stringify({type:'update',gameId,revision:game.__v});
  for (const client of wss.clients)
    if (client.gameId===gameId && client.readyState===WebSocket.OPEN) client.send(message);
});

// Start the server
server.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(` HTTP + WS running on port ${port}`);
});
