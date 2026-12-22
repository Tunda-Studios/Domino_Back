const assert=require('node:assert/strict');
const {once}=require('node:events');
const WS=require('ws');
const {randomUUID}=require('node:crypto');
process.env.PORT='3017';
process.env.HOST='127.0.0.1';
require('./server');
const db=require('mongoose'),Game=require('./models/game');
const users=Array.from({length:5},()=> 'test-'+randomUUID());
const root='http://127.0.0.1:3017';
let path, sockets=[],events=[];
async function api(i,url=path,data,expected=200) {
 const response=await fetch(root+'/api/'+url,{headers:{'x-user-id':users[i],'content-type':'application/json'},
 ...(data?{method:'POST',body:JSON.stringify(data)}:{})});
 const body=await response.text();
 assert.equal(response.status,expected,url+' '+body.slice(0,120));
 if(expected===200) return JSON.parse(body);
}
async function connect(i) {
 const ws=sockets[i]=new WS(root.replace('http','ws')+'/?gameId='+path.slice(6)+'&userId='+users[i]);
 ws.on('message',data=>events[i]=JSON.parse(data).revision);
 await once(ws,'message');
}
async function run(){
 await db.connection.asPromise();
 const lobby=await api(0,'games',{mode:'cutthroat',displayName:'Host',turnSeconds:86400});
 path='games/'+lobby._id;
 await api(0,path+'/start',{},400);
 const join=i=>api(i,path+'/join',{displayName:'P'+i});
 await Promise.all([1,2,3,1].map(join));
 await api(4,path+'/join',{displayName:'extra'},400);
 await api(4,path,null,404);
 await api(1,path+'/start',{},400);
 await Promise.all([0,1,2,3].map(connect));
 let game=await api(0,path+'/start',{});
 assert.equal(game.players.length,4);
 assert.equal(game.practice,false);
 assert(Math.abs(Date.parse(game.turnDeadline)-Date.now()-86400000)<30000);
 const chat=path+'/chat';
 await api(4,chat,null,404);
 await api(4,chat,{text:'outsider'},404);
 await api(0,chat,{text:'   '},400);
 await api(0,chat,{text:'a'.repeat(161)},400);
 const seats=[0,1,2,3];
 const replies=await Promise.all(seats.map(i=>api(i,chat,{text:i+' SHIT! Fuck, class pass.',seat:99,name:'fake'})));
 assert(replies.every(r=>r.length>0));
 const history=await api(0,chat);
 assert.equal(history.length,4);
 for(const i of seats){
   assert.deepEqual(await api(i,chat),history);
   const m=history.find(m=>m.text===i+' ****! ****, class pass.');
   assert.equal(m.name,i?'P'+i:'Host');
   assert.equal(game.players[m.seat].displayName,m.name);
   assert(!m.userId);
 }
 const after=await api(0);
 assert.equal(after.__v,game.__v);
 assert(!after.chat);
 assert.deepEqual((await Game.findById(game._id).select('+chat').lean()).chat.map(m=>m.text),history.map(m=>m.text));
 console.log('PASS four concurrent senders, 16 deliveries, filtered storage, membership, revision');

 const order=game.players.map(p=>p.displayName==='Host'?0:Number(p.displayName[1]));
 const move=path+'/move';
 const active=order[game.currentTurnIndex];
 await api((active+1)%4,move,{revision:game.__v,tile:[6,6],end:'left'},400);
 await api(active,move,{action:'bot',revision:game.__v},400);
 sockets[active].terminate();
 await once(sockets[active],'close');
 await connect(active);
 assert.equal(events[active],game.__v);
 assert.equal((await join(active)).__v,game.__v);
 assert(!users.some(id=>JSON.stringify(game).includes(id)));
 console.log('PASS concurrent joins, access, one day, out of turn, disconnect/reconnect');
 let actions=0;
 while(game.status!=='completed' && ++actions<800) {
   const i=order[game.currentTurnIndex];
   const state=await api(i);
   assert.equal(state.__v,game.__v);
   const hand=state.players[state.viewerIndex].hand;
   assert.equal(state.players.filter(p=>p.hand).length,1);
   const data={revision:state.__v,action:'pass'};
   if(state.phase==='round_end') data.action='deal';
   else for(const t of hand) {
     const pair=[t.left,t.right];
     const end=!state.board.length?(state.lastRoundWinnerUserId||pair.every(x=>x===6)?'left':null):
       pair.includes(state.leftEnd)?'left':pair.includes(state.rightEnd)?'right':null;
     if(end){Object.assign(data,{action:'play',tile:pair,end});break;}
   }
   game=await api(i,move,data);
   if(actions===1){
     await api(i,move,data,400);
     await new Promise(resolve=>setTimeout(resolve,100));
     assert(events.every(v=>v===game.__v));
     assert.equal(events.length,4);
   }
 }
 assert.equal(game.status,'completed');
 for(let i=0;i<4;i++){
   const s=await api(i);
   assert.equal(s.__v,game.__v);
   assert.equal(s.matchWinnerUserId,game.matchWinnerUserId);
   assert.equal(s.players.filter(p=>p.hand).length,1);
 }
 console.log('PASS full match',actions,'actions',game.roundNumber,'rounds, all seats agree');
 const second=await api(0,'games',{mode:'cutthroat',displayName:'Host',turnSeconds:300});
 path='games/'+second._id;
 await Promise.all([1,2,3].map(join));
 const timed=await api(0,path+'/start',{});
 await Game.updateOne({_id:second._id,ownerUserId:users[0]},{$set:{turnDeadline:new Date(Date.now()-1000)}});
 assert.equal((await api(0)).status,'expired');
 await api(Number(timed.players[timed.currentTurnIndex].displayName.slice(1))||0,path+'/move',{revision:timed.__v,tile:[6,6],end:'left'},400);
 console.log('PASS simulated expiry');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
 sockets.forEach(ws=>ws.terminate());
 if(db.connection.readyState===1) await Game.deleteMany({ownerUserId:users[0]});
 process.exit(process.exitCode||0);
});
