const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {GoogleAuth} = require('google-auth-library');
const {Environment,SignedDataVerifier} = require('@apple/app-store-server-library');

const pack = {id:'domino_rubies_60', amount:60};
const hash = value => createHash('sha256').update(value).digest('hex');
const env = process.env;
const live = env.DOMINO_STORE_MODE==='production';
const enabled = live || env.DOMINO_STORE_MODE==='sandbox';
const google = new GoogleAuth({scopes:['https://www.googleapis.com/auth/androidpublisher']});
let apple;

function configured(store) {
  if (!enabled) return false;
  if (store==='google') return Boolean(env.GOOGLE_PLAY_PACKAGE && env.GOOGLE_APPLICATION_CREDENTIALS);
  if (store==='apple') return Boolean(env.APPLE_BUNDLE_ID && env.APPLE_ROOT_CERTS &&
    (!live || Number.isSafeInteger(Number(env.APPLE_APP_ID)) && Number(env.APPLE_APP_ID)>0));
  return false;
}

// Require proof of possession for store-enabled installation IDs. The public ID
// alone (which also appears on the board) cannot authorize a wallet operation.
function identity(req,res,next) {
  const user=req.userId;
  if (!req.profile && !user?.startsWith('mobile-')) return next();
  const bearer=req.get('authorization')||'';
  if (!req.profile && (!/^Bearer [a-f0-9]{64}$/.test(bearer) || 'mobile-'+hash(bearer.slice(7))!==user))
    return res.sendStatus(401);
  const s=hash('store:'+user);
  req.storeAccount=[s.slice(0,8),s.slice(8,12),'4'+s.slice(13,16),'a'+s.slice(17,20),s.slice(20,32)].join('-');
  next();
}

function checkGoogle(data,account) {
  if (data.purchaseState!==0 || data.consumptionState!==0 || (data.quantity??1)!==1 ||
      data.obfuscatedExternalAccountId!==account || (live ? data.purchaseType!=null : data.purchaseType!==0))
    throw new Error('Invalid Google purchase');
}
function checkApple(data,account,targetPack=pack) {
  if (!data.transactionId || data.type!=='Consumable' || data.productId!==targetPack.id ||
      data.bundleId!==env.APPLE_BUNDLE_ID || data.revocationDate!=null || data.quantity!==1 ||
      data.appAccountToken?.toLowerCase()!==account || data.environment!==(live?Environment.PRODUCTION:Environment.SANDBOX))
    throw new Error('Invalid Apple transaction');
}

async function verify(store,proof,account,targetPack=pack) {
  if (!configured(store) || !account || !targetPack?.id || typeof proof!=='string' || !proof.length || proof.length>32000)
    throw new Error('Invalid request');
  if (store==='google') {
    const client=await google.getClient();
    const segments=[env.GOOGLE_PLAY_PACKAGE,'purchases','products',targetPack.id,'tokens',proof].map(encodeURIComponent);
    const {data}=await client.request({
      url:'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+segments.join('/'),
      timeout:10000
    });
    checkGoogle(data,account);
    return hash('google:'+proof);
  }
  if (!apple) {
    const roots=env.APPLE_ROOT_CERTS.split(';').map(path=>readFileSync(path.trim()));
    apple=new SignedDataVerifier(roots,true,live?Environment.PRODUCTION:Environment.SANDBOX,
      env.APPLE_BUNDLE_ID,live?Number(env.APPLE_APP_ID):undefined);
  }
  const data=await apple.verifyAndDecodeTransaction(proof);
  checkApple(data,account,targetPack);
  return hash('apple:'+data.transactionId);
}

module.exports={pack,identity,configured,verify,checkApple,checkGoogle};
