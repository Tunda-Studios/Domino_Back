// Run explicitly with the local server running. Creates one synthetic practice match.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const WebSocket = require('ws');
const {once} = require('node:events');
const base = 'http://127.0.0.1:' + require('./config').PORT;
const user = 'test-'+randomUUID();
async function api(path, body, expected=200, who=user) {
  const result = await fetch(base+'/api/'+path,{
    method: body ? 'POST' : 'GET',
    headers:{'content-type':'application/json','x-user-id':who},
    body:JSON.stringify(body),signal:AbortSignal.timeout(15000)
  });
  const text=await result.text();
  assert.equal(result.status,expected,expected===200 ? text.slice(0,130) : path);
  if (expected===200) return JSON.parse(text);
}

async function test() {
  let g=await api('practice',{});
  const path='games/'+g._id;
  await api(path,undefined,404,'stranger');
  const socket=new WebSocket(base.replace('http:','ws:')+'/?gameId='+g._id+'&userId='+user);
  const next=async()=>JSON.parse((await once(socket,'message',{signal:AbortSignal.timeout(10000)}))[0]);
  try {
    assert.equal((await next()).type,'init');
    await api(path+'/move',{tile:null,revision:g.__v},400);
    await api(path+'/move',{action:'bot',revision:-1},400);
    let moves=0,passes=0;
    while(g.status!=='completed') {
      assert.ok(g.__v<2500);
      assert.equal(g.players.length,4);
      assert.equal(g.players.reduce((n,p)=>n+p.count,g.board.length),28);
      assert.ok(g.players.slice(1).every(p=>!p.hand));
      const body={revision:g.__v};
      if(g.phase==='round_end') body.action='deal';
      else if(g.currentTurnIndex) body.action='bot';
      else {
        const fits=(t,value)=>t.left===value||t.right===value;
        const t=g.players[0].hand.find(t=>g.board.length ? fits(t,g.leftEnd)||fits(t,g.rightEnd)
          : g.lastRoundWinnerUserId || t.left===6 && t.right===6);
        body.tile=t?[t.left,t.right]:null;
        if(!t) passes++;
        body.end=t&&fits(t,g.leftEnd)?'left':'right';
      }
      const [state,event]=await Promise.all([api(path+'/move',body),next()]);
      assert.equal(event.type,'update');
      assert.equal(event.gameId,g._id);
      assert.equal(event.revision,g.__v+1);
      assert.equal(state.__v,event.revision);
      if(!moves) await api(path+'/move',body,400);
      if(body.action!=='deal') moves++;
      for(let i=1;i<state.board.length;i++)
        assert.equal(state.board[i-1].right,state.board[i].left);
      assert.ok(state.board.every(t=>state.players.some(p=>p.userId===t.playedBy)));
      g=state;
      if(g.phase==='round_end') console.log('Round',g.roundNumber,'score',g.players.map(p=>p.wins));
    }
    assert.equal((await api(path+'/history')).moves.length,moves);
    assert.equal((await api(path)).matchWinnerUserId,g.matchWinnerUserId);
    assert.equal(Math.max(...g.players.map(p=>p.wins)),6);
    console.log('PASS',moves,'moves,',passes,'human passes,',g.__v,'WS updates');
  } finally {socket.close();}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
