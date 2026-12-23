const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const mongoose = require('mongoose');
const {GoogleAuth} = require('google-auth-library');
const {Environment,SignedDataVerifier} = require('@apple/app-store-server-library');
const WalletTransaction = require('../models/walletTransaction');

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

// Require a signed-in account for store billing so paid Rubies are always recoverable
// across devices and reinstalls. Keep legacy mobile- install header validation intact.
function identity(req,res,next) {
  const user=req.userId;
  if (!req.profile) {
    if (user?.startsWith('mobile-')) {
      const bearer=req.get('authorization')||'';
      if (!/^Bearer [a-f0-9]{64}$/.test(bearer) || 'mobile-'+hash(bearer.slice(7))!==user)
        return res.sendStatus(401);
    }
    return next();
  }
  const s=hash('store:'+user);
  req.storeAccount=[s.slice(0,8),s.slice(8,12),'4'+s.slice(13,16),'a'+s.slice(17,20),s.slice(20,32)].join('-');
  next();
}

function getAppleVerifier() {
  if (!apple) {
    const roots=env.APPLE_ROOT_CERTS.split(';').map(path=>readFileSync(path.trim()));
    apple=new SignedDataVerifier(roots,true,live?Environment.PRODUCTION:Environment.SANDBOX,
      env.APPLE_BUNDLE_ID,live?Number(env.APPLE_APP_ID):undefined);
  }
  return apple;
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
  const data=await getAppleVerifier().verifyAndDecodeTransaction(proof);
  checkApple(data,account,targetPack);
  return hash('apple:'+data.transactionId);
}

async function verifyAppleNotification(signedPayload) {
  if (!configured('apple') || typeof signedPayload!=='string' || !signedPayload.length)
    throw new Error('Apple notifications not configured');
  const verifier=getAppleVerifier();
  const payload=await verifier.verifyAndDecodeNotification(signedPayload);
  const signedTx=payload?.data?.signedTransactionInfo;
  const tx=signedTx ? await verifier.verifyAndDecodeTransaction(signedTx) : null;
  return { notificationType: payload?.notificationType, transactionId: tx?.transactionId, productId: tx?.productId };
}

// Idempotently reconcile a store refund or revocation against the ledger and Ruby balance.
async function reconcileRefund({store, receiptHash, status='refunded', meta={}}) {
  if (!receiptHash || !['refunded','revoked'].includes(status)) return { matched: false };
  const original=await WalletTransaction.findOneAndUpdate(
    { receiptHash, type: 'store_redeem', status: 'completed' },
    { $set: { status } },
    { new: false }
  ).lean();
  if (!original) return { matched: false };
  const amount=Math.max(0, Number(original.amount)||0);
  const inventories=mongoose.connection.collection('finisherinventories');
  const inv=await inventories.findOneAndUpdate(
    { _id: original.userId },
    [{ $set: { rubies: { $max: [0, { $subtract: [{ $ifNull: ['$rubies', 0] }, amount] }] } } }],
    { returnDocument: 'after' }
  );
  const balanceAfter=inv?.rubies ?? inv?.value?.rubies ?? 0;
  await WalletTransaction.create({
    userId: original.userId,
    type: 'store_refund',
    currency: 'Rubies',
    amount: -amount,
    balanceAfter,
    itemId: original.itemId,
    itemName: original.itemName,
    store: store || original.store,
    status,
    meta: { ...meta, originalTxId: String(original._id) }
  });
  return { matched: true, userId: original.userId, deducted: amount, balanceAfter };
}

module.exports={pack,hash,identity,configured,verify,verifyAppleNotification,reconcileRefund,checkApple,checkGoogle};
