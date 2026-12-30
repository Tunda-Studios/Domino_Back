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
const storeBilling = require('./services/storeBilling');

const VALID_USER_ID = /^[A-Za-z0-9._-]{1,128}$/;
function isValidUserId(id) {
  return typeof id === 'string' && VALID_USER_ID.test(id);
}

app.disable('x-powered-by');
if (process.env.WEBSITE_SITE_NAME || process.env.TRUST_PROXY) {
  app.set('trust proxy', 1);
}
app.use((req, res, next) => {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  };
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  res.set(headers);
  next();
});
app.use(express.json({ limit: '16kb' }));

app.use((req, res, next) => {
  const rawUserId = req.header('x-user-id');
  if (rawUserId !== undefined && rawUserId !== '') {
    if (!isValidUserId(rawUserId)) {
      return res.status(400).json({ error: 'Invalid x-user-id' });
    }
    req.userId = rawUserId;
  }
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
  res.status(ready ? 200 : 503).json({ ok: ready });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload too large' });
  }
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err)) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  console.error('Unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error' });
});

//create http server + websockets
const server = http.createServer(app);

//create websocket server
const wss = new WebSocket.Server({ server, maxPayload: 1024 });

console.log("WebSocket server created");

//handle websocket connections
// A notification contains only a revision. Clients fetch their own filtered view.
const MAX_WS_PER_IP = 20;
const MAX_WS_PER_USER = 5;
const rooms = new Map();
const ipSockets = new Map();
const userSockets = new Map();

function trackSet(map, key, ws) {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(ws);
}

function untrackSet(map, key, ws) {
  if (!key) return;
  const set = map.get(key);
  if (!set) return;
  set.delete(ws);
  if (!set.size) map.delete(key);
}

function cleanupSocket(ws) {
  untrackSet(rooms, ws.gameId, ws);
  untrackSet(ipSockets, ws.clientIp, ws);
  untrackSet(userSockets, ws.userId, ws);
  ws.gameId = null;
  ws.clientIp = null;
  ws.userId = null;
}

function closeUserSockets(userId) {
  const set = userSockets.get(userId);
  if (!set) return;
  for (const ws of [...set]) {
    cleanupSocket(ws);
    try { ws.close(1008); } catch { ws.terminate(); }
  }
}

function getWsClientIp(req) {
  if (app.get('trust proxy')) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const parts = xff.split(',').map(s => s.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

wss.on('connection', async (ws,req) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error',()=>{
    cleanupSocket(ws);
    ws.terminate();
  });
  ws.on('close',()=>cleanupSocket(ws));

  const clientIp = getWsClientIp(req);
  if ((ipSockets.get(clientIp)?.size || 0) >= MAX_WS_PER_IP) {
    return ws.close(1008);
  }
  ws.clientIp = clientIp;
  trackSet(ipSockets, clientIp, ws);

  try {
    const params = new URLSearchParams(req.url.split('?').slice(1).join('?'));
    const id = params.get('gameId'), userId = params.get('userId');
    if (!isValidUserId(userId) || !mongoose.isObjectIdOrHexString(id)) return ws.close(1008);
    if (userId.startsWith('acct-')) {
      const session = await auth.resolve(req.headers.authorization);
      if (!session?.user || 'acct-' + session.user._id !== userId) return ws.close(1008);
    } else if (userId.startsWith('mobile-') && req.headers.authorization) {
      const bearer = req.headers.authorization;
      if (!/^Bearer [a-f0-9]{64}$/.test(bearer) || 'mobile-' + storeBilling.hash(bearer.slice(7)) !== userId) {
        return ws.close(1008);
      }
    }
    if ((userSockets.get(userId)?.size || 0) >= MAX_WS_PER_USER) return ws.close(1008);
    const game = await Game.findOne({_id:id,'players.userId':userId}, {__v:1,practice:1,ownerUserId:1}).lean();
    if (!game || (game.practice && game.ownerUserId!==userId)) return ws.close(1008);
    if (ws.readyState!==WebSocket.OPEN) return;
    if ((userSockets.get(userId)?.size || 0) >= MAX_WS_PER_USER) return ws.close(1008);
    ws.gameId = id;
    ws.userId = userId;
    trackSet(userSockets, userId, ws);
    trackSet(rooms, id, ws);
    ws.send(JSON.stringify({type:'init',gameId:id,revision:game.__v}));
  } catch { ws.close(1011); }
});

const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      cleanupSocket(ws);
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 30000);
if (typeof heartbeatInterval.unref === 'function') heartbeatInterval.unref();
wss.on('close', () => clearInterval(heartbeatInterval));

gameEvents.on('revokeUser', closeUserSockets);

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
server.listen(port, config.HOST, () => {
  console.log(` HTTP + WS running on port ${port}`);
});
