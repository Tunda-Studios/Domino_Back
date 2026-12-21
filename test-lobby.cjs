const assert=require('node:assert/strict');
const db=require('mongoose');
const database='domino_test_'+require('node:crypto').randomBytes(8).toString('hex');
process.env.DOMINO_TEST_DB=database;
process.env.PORT='3028';
process.env.HOST='127.0.0.1';
require('./server');
const Game=require('./models/game');
const rules=require('./services/rules/cutthroatRules');
const root='http://127.0.0.1:3028/api/';
async function api(i,path,data,expected=200){
 const r=await fetch(root+path,{method:data?'POST':'GET',headers:{'x-user-id':'test'+i,'content-type':'application/json'},
  body:data?JSON.stringify({displayName:'Test '+i,...data}):undefined});
 const body=await r.text();
 assert.equal(r.status,expected,path+' '+body.slice(0,90));
 if(expected===200)return JSON.parse(body);
}
async function test(){
 await db.connection.asPromise();
 assert.equal(db.connection.name,database);
 const one=await api(0,'quick',{});
 const blitz=await api(4,'quick',{turnSeconds:60});
 assert.notEqual(one._id,blitz._id);
 assert.equal(one.turnSeconds,300);
 await api(4,'games/'+blitz._id+'/cancel-quick',{},204);
 const seats=await Promise.all([4,5,6,7].map(i=>api(i,'quick',{turnSeconds:60})));
 const pathBlitz='games/'+seats[0]._id;
 const startBlitz=await api(4,pathBlitz);
 assert.equal(startBlitz.players.length,4);
 assert.equal(startBlitz.turnSeconds,60);
 const remaining=Date.parse(startBlitz.turnDeadline)-startBlitz.serverNow;
 assert(remaining>50000 && remaining<=60000);
 const opener=await Game.findById(startBlitz._id);
 const active=Number(opener.players[opener.currentTurnIndex].userId.slice(4));
 const moveBlitz={action:'play',tile:[6,6],end:'left',revision:startBlitz.__v};
 const after=await api(active,pathBlitz+'/move',moveBlitz);
 assert(Date.parse(after.turnDeadline)>Date.parse(startBlitz.turnDeadline));
 await Game.updateOne({_id:opener.id},{turnDeadline:new Date(Date.now()-1000)});
 assert.equal((await api(4,pathBlitz)).status,'expired');
 const next=Number(opener.players[after.currentTurnIndex].userId.slice(4));
 await api(next,pathBlitz+'/move',{action:'pass',revision:after.__v},400);
 assert.equal((await api(8,'games',{maxPlayers:2,turnSeconds:60})).turnSeconds,60);
 console.log('PASS separate Blitz queue, cancellation, clock reset, expiry and private Blitz');
 assert.equal((await api(0,'quick',{})).players.length,1);
 await api(1,'games/'+one._id+'/join',{},400);
 await api(1,'games/'+one._id+'/cancel-quick',{},409);
 await api(0,'games/'+one._id+'/cancel-quick',{},204);
 const queued=await Promise.all([0,1,2,3].map(i=>api(i,'quick',{})));
 assert.equal(new Set(queued.map(g=>g._id)).size,1);
 const full=await api(0,'games/'+queued[0]._id);
 assert.equal(full.status,'in_progress');
 assert.equal(full.players.length,4);
 assert.equal(full.stockCount,0);
 assert.equal(full.openingLeft,6);
 assert.equal(full.players.filter(p=>p.hand).length,1);
 assert(!full.practice);
 console.log('PASS quick queue, cancellation, concurrent auto-start, private hands');
 for(const n of [2,3]){
  const room=await api(0,'games',{maxPlayers:n});
  const path='games/'+room._id;
  for(let i=1;i<n;i++)await api(i,path+'/join',{});
  await api(n,path+'/join',{},400);
  const start=await api(0,path+'/start',{});
  assert.equal(start.stockCount,28-n*7);
  assert(!start.boneyard);
  const g=await Game.findById(room._id);
  g.board=[{left:6,right:6,playedBy:'test1'}];g.leftEnd=g.rightEnd=6;g.currentTurnIndex=0;
  g.players[0].hand=[{left:1,right:1}];
  g.boneyard=[{left:0,right:1},{left:3,right:6},{left:0,right:0}];
  await g.save();
  const move=path+'/move';
  await api(1,move,{action:'draw',revision:g.__v},400);
  await api(0,move,{action:'pass',revision:g.__v},400);
  const drew=await api(0,move,{action:'draw',revision:g.__v});
  assert.equal(drew.stockCount,1);
  assert.equal(drew.lastMove.drawn,2);
  assert.equal(drew.currentTurnIndex,0);
  assert.equal(drew.players[0].count,3);
  const opponent=await api(1,path);
  assert(!opponent.players[0].hand && !opponent.boneyard);
  assert(!opponent.recap.moves[0].tile && !opponent.recap.moves[0].skip);
  await api(0,move,{action:'draw',revision:drew.__v},400);
  await api(0,move,{action:'play',tile:[3,6],end:'left',revision:drew.__v});
  console.log('PASS',n,'players, stock, forced drawing and privacy');
 }
 const solo=await api(0,'practice',{maxPlayers:2});
 assert(solo.practice && solo.players.length===2 && solo.stockCount===14);
 for(const n of [1,2,3]){
  let state=n===1?solo:await api(0,'games',{maxPlayers:n});
  const path='games/'+state._id;
  if(n>1){
   for(let i=1;i<n;i++)await api(i,path+'/join',{});
   state=await api(0,path+'/start',{});
  }
  for(let turn=0;turn<70 && state.phase==='playing';turn++){
   const g=await Game.findById(state._id);
   const i=g.currentTurnIndex;
   const play=rules.pick(g,g.players[i]);
   const action=n===1 && i?'bot':play?'play':g.boneyard.length?'draw':'pass';
   state=await api(n===1?0:i,path+'/move',{action,...(action==='play'?play:{}),revision:g.__v});
  }
  assert.equal(state.phase,'round_end');
  const next=await api(0,path+'/move',{action:'deal',revision:state.__v});
  assert.equal(next.stockCount,n===3?7:14);
  console.log('PASS complete round and redeal',n);
 }
 for(const n of [2,3]){
  for(let trial=0;trial<25;trial++){
   const g=new Game({ownerUserId:'test0',players:Array.from({length:n},(_,i)=>({userId:'test'+i,displayName:'p'+i}))});
   rules.initMatch(g);rules.initRound(g);
   const values=g.players.flatMap(p=>p.hand.map(t=>t.left===t.right?100+t.left:7*(t.left+t.right)+t.right));
   assert.equal(g.openingLeft===g.openingRight?100+g.openingLeft:7*(g.openingLeft+g.openingRight)+g.openingRight,Math.max(...values));
  }
 }
 console.log('PASS solo and highest dealt opener');
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
 if(db.connection.name===database && db.connection.readyState===1) await db.connection.collection('games').deleteMany({});
 process.exit(process.exitCode||0);
});
