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
  const wallet=()=>api('finishers');
  assert.equal((await wallet()).coins,0);
  await api('finishers',{action:'buy',id:1},409);
  await api('finishers',{action:'equip',id:2},409);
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
    while(g.roundNumber<7 || g.phase!=='round_end') {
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
      if(g.phase==='round_end') {
        const cash=await wallet();
        assert.equal(cash.rubies,0);
        assert.equal(cash.coins,g.roundNumber*10+g.players[0].wins*15);
        assert.equal((await wallet()).coins,cash.coins);
        console.log('Round',g.roundNumber,'balance',cash.coins);
      }
    }
    const before=await wallet();
    await api('finishers',{action:'buy',id:2,currency:'Coins',rubies:60},409);
    await api('finishers/redeem',{store:'google',proof:'test'},403);
    assert.equal((await wallet()).rubies,0);
    const spend=()=>fetch(base+'/api/finishers',{method:'POST',headers:{'x-user-id':user,'content-type':'application/json'},body:JSON.stringify({action:'buy',id:1})}).then(r=>r.status);
    assert.deepEqual((await Promise.all([spend(),spend()])).sort(),[200,409]);
    let inventory=await wallet();
    assert.equal(inventory.coins,before.coins-30);
    assert.equal(inventory.equipped,1);
    await api('finishers',{action:'equip',id:0});
    inventory=await api('finishers',{action:'equip',id:1});
    assert.equal(inventory.coins,before.coins-30);
    assert.equal(inventory.equipped,1);
    await api('finishers',{action:'buyTheme',id:6,currency:'Coins'},409);
    await api('finishers',{action:'buyTheme',id:7},400);
    await api('finishers',{action:'buyTheme',id:5});
    await api('finishers',{action:'buyTheme',id:5},409);
    inventory=await wallet();
    assert.deepEqual(inventory.themes,[0,1,2,3,4,5]);
    assert.equal(inventory.coins,before.coins-70);
    assert.equal(inventory.rubies,0);
    assert.equal(inventory.equipped,1);
    console.log("PASS", inventory);
  } finally {socket.close();}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
