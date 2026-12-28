// Run with node --test .agents/test-rewarded.cjs against disposable local MongoDB.
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const mongoose=require('mongoose');
const express=require('express');
const {publicKey,privateKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const unit='ca-app-pub-1234567890123456/1234567890';
const tx=()=>crypto.randomBytes(16).toString('hex');
function signed(ticket,id=tx(),ad='1234567890'){
  const raw='ad_unit='+ad+'&custom_data='+ticket+'&reward_amount=999&reward_item=Test%20Coins&transaction_id='+id;
  return raw+'&signature='+crypto.sign('sha256',Buffer.from(raw),privateKey).toString('base64url')+'&key_id=42';
}
function mockKeys(t){
  const request=global.fetch;
  t.mock.method(global,'fetch',async url=>{
    assert.equal(url,'https://www.gstatic.com/admob/reward/verifier-keys.json');
    return Response.json({keys:[{keyId:42,pem:publicKey.export({type:'spki',format:'pem'})}]});
  });
  return request;
}

test('only configured live units and intact signed queries pass',async t=>{
  mockKeys(t);
  const ssv=require('../services/admobSSV');
  const ticket=crypto.randomBytes(24).toString('hex'),id=tx(),q=signed(ticket,id);
  process.env.ADMOB_REWARDED_AD_UNITS='ca-app-pub-3940256099942544/5224354917';
  assert.equal(await ssv.verifyQuery(signed(ticket,id,'5224354917')),null);
  process.env.ADMOB_REWARDED_AD_UNITS=unit;
  assert.deepEqual(await ssv.verifyQuery(q),{ticket,transaction:id});
  for(const altered of [q.replace('%20','+'),q+'&extra=1',q.replace('key_id=42','key_id=41'),
    signed(ticket,id,'1111111111'),signed(ticket+'&custom_data='+ticket),signed('bad'), '']){
    assert.equal(await ssv.verifyQuery(altered),null);
  }
});

test('authenticated tickets, atomic credit, cap, rollover and publisher file',
  {skip:!process.env.DOMINO_TEST_MONGO_PORT},async t=>{
  const port=process.env.DOMINO_TEST_MONGO_PORT;
  assert.match(port,/^\d{1,5}$/);
  const dbName='domino_test_'+crypto.randomBytes(8).toString('hex');
  await mongoose.connect('mongodb://127.0.0.1:'+port+'/'+dbName,{serverSelectionTimeoutMS:3000});
  t.after(async()=>{await mongoose.connection.dropDatabase();await mongoose.disconnect();});
  const request=mockKeys(t);
  const app=express();
  app.use((req,res,next)=>{
    if(req.get('test-user')) req.profile={id:req.userId=req.get('test-user')};
    next();
  });
  app.use('/api/finishers',require('../routes/finishers'));
  app.use('/api/webhooks',require('../routes/webhooks'));
  app.use(require('../routes/legal'));
  const inventory=mongoose.model('FinisherInventory'),ledger=mongoose.model('WalletTransaction');
  await Promise.all([inventory.init(),ledger.init()]);
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await require('node:events').once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const account='acct-'+tx();
  const read=(path,method='GET',user=account)=>request(base+path,{method,headers:{'test-user':user}});
  const route='/api/finishers/rewarded';
  const issue=async()=> (await read(route,'POST')).json();
  const notify=q=>read('/api/webhooks/admob?'+q);
  delete process.env.ADMOB_PUBLISHER_ID;
  assert.equal((await read('/app-ads.txt')).status,404);
  process.env.ADMOB_PUBLISHER_ID='pub-1234567890123456';
  assert.equal(await (await read('/app-ads.txt')).text(),'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n');
  assert.equal((await read(route,'POST','')).status,401);
  delete process.env.ADMOB_REWARDED_AD_UNITS;
  assert.equal((await read(route,'POST')).status,503);
  process.env.ADMOB_REWARDED_AD_UNITS=unit;
  const probe=signed('domino-ssv-test','test-transaction','test-unit');
  assert.equal((await notify(probe)).status,200);
  assert.equal((await notify(probe.replace('999','1'))).status,400);
  assert.equal(await inventory.countDocuments(),0);
  assert.equal(await ledger.countDocuments(),0);
  const first=await Promise.all([issue(),issue(),issue()]);
  assert.equal(new Set(first.map(r=>r.ticket)).size,1);
  const firstId=tx();
  for(let i=0;i<5;i++){
    const {ticket,remaining}=await issue();
    assert.equal(remaining,5-i);
    const query=signed(ticket,i===0?firstId:tx());
    assert.equal((await notify(query.replace('999','1'))).status,400);
    if(i===1) await notify(signed(ticket,firstId));
    assert.equal((await inventory.findById(account)).dailyTotal,15*i);
    const responses=await Promise.all([notify(query),notify(query),notify(query)]);
    assert.ok(responses.every(r=>r.status===200));
    await notify(signed(ticket));
    assert.equal((await inventory.findById(account)).dailyTotal,15*(i+1));
    assert.equal((await (await read(route+'?ticket='+ticket)).json()).credited,true);
    assert.equal((await (await read(route+'?ticket='+ticket,'GET','acct-other')).json()).credited,false);
  }
  assert.equal(await ledger.countDocuments({type:'rewarded_ad',amount:15}),5);
  assert.equal((await read(route,'POST')).status,429);
  await inventory.updateOne({_id:account},{$inc:{rewardDay:-1}});
  const reset=await issue();
  assert.equal(reset.remaining,5);
  await inventory.updateOne({_id:account},{$set:{'rewardTickets.0.expires':0}});
  await notify(signed(reset.ticket));
  assert.equal((await inventory.findById(account)).dailyTotal,75);
  assert.notEqual((await issue()).ticket,reset.ticket);
});
