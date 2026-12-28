const {createPublicKey,verify}=require('node:crypto');

const keyUrl='https://www.gstatic.com/admob/reward/verifier-keys.json';
let keys=new Map(), fetched=0, refreshing;

function units(){
  return (process.env.ADMOB_REWARDED_AD_UNITS||'').split(',')
    .map(value=>value.trim())
    .filter(value=>/^ca-app-pub-\d{16}\/\d{10}$/.test(value) && !value.startsWith('ca-app-pub-3940256099942544/'))
    .map(value=>value.split('/')[1]);
}

async function refresh(){
  const response=await fetch(keyUrl,{signal:AbortSignal.timeout(5000)});
  if(!response.ok) throw new Error('AdMob key lookup failed');
  const body=await response.json();
  const next=new Map(body.keys.map(k=>[String(k.keyId),createPublicKey(k.pem)]));
  if(!next.size) throw new Error('No AdMob keys');
  keys=next;
  fetched=Date.now();
}

async function verifyQuery(query){
  // The signed bytes are the original query up to, but excluding, &signature=.
  const parts=/^([^#]+)&signature=([A-Za-z0-9_-]+(?:=|%3[Dd]){0,2})&key_id=(\d+)$/.exec(query);
  if(!parts) return null;
  const [,signed,signature,keyId]=parts;
  const fields=new URLSearchParams(signed);
  if(new Set(fields.keys()).size!==fields.size || fields.has('signature') || fields.has('key_id')) return null;
  const ticket=fields.get('custom_data'), transaction=fields.get('transaction_id');
  // AdMob's URL verification tool can supply synthetic unit and transaction IDs.
  // Only this explicit diagnostic marker may bypass the live reward field checks.
  const probe=ticket==='domino-ssv-test';
  if(!probe && (!/^[a-f0-9]{48}$/.test(ticket) || !/^[a-fA-F0-9]{32}$/.test(transaction) ||
    !units().includes(fields.get('ad_unit')))) return null;
  const age=Date.now()-fetched;
  if(age>=6*3600000 || (!keys.has(keyId) && age>=60000)){
    refreshing??=refresh().finally(()=>{refreshing=null;});
    await refreshing;
  }
  const key=keys.get(keyId);
  if(!key || !verify('sha256',Buffer.from(signed),key,Buffer.from(decodeURIComponent(signature),'base64url'))) return null;
  return probe ? {probe:true} : {ticket,transaction};
}

module.exports={units,verifyQuery};
