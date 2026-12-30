const crypto = require('node:crypto');
const router = require('express').Router();
const billing = require('../services/storeBilling');
router.get('/admob',require('../services/rewardedAds').callback);

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Apple App Store Server Notifications V2 (handles REFUND and REVOKE)
router.post('/apple', async (req, res) => {
  if (!billing.configured('apple')) return res.sendStatus(403);
  const signedPayload = req.body?.signedPayload;
  if (typeof signedPayload !== 'string' || !signedPayload.length) return res.sendStatus(400);
  try {
    const info = await billing.verifyAppleNotification(signedPayload);
    if ((info.notificationType === 'REFUND' || info.notificationType === 'REVOKE') && info.transactionId) {
      await billing.reconcileRefund({
        store: 'apple',
        receiptHash: billing.hash('apple:' + info.transactionId),
        status: info.notificationType === 'REVOKE' ? 'revoked' : 'refunded',
        meta: { notificationType: info.notificationType, productId: info.productId }
      });
    }
    res.sendStatus(200);
  } catch (err) {
    console.error('Apple webhook verification failed:', err.message);
    res.sendStatus(400);
  }
});

// Google Play Real-Time Developer Notifications (Cloud Pub/Sub push)
router.post('/google', async (req, res) => {
  if (!billing.configured('google')) return res.sendStatus(403);
  const secret = process.env.GOOGLE_RTDN_SECRET;
  if (!secret) return res.sendStatus(403);
  const provided = req.query.secret || req.get('x-rtdn-secret');
  if (!safeEqual(provided, secret)) return res.sendStatus(401);
  const encoded = req.body?.message?.data;
  if (typeof encoded !== 'string' || !encoded.length) return res.sendStatus(400);
  try {
    const event = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    if (process.env.GOOGLE_PLAY_PACKAGE && event.packageName && event.packageName !== process.env.GOOGLE_PLAY_PACKAGE) {
      return res.sendStatus(400);
    }
    const voided = event.voidedPurchaseNotification;
    const oneTime = event.oneTimeProductNotification;
    const token = voided?.purchaseToken || (oneTime?.notificationType === 2 ? oneTime.purchaseToken : null);
    if (token) {
      await billing.reconcileRefund({
        store: 'google',
        receiptHash: billing.hash('google:' + token),
        status: 'refunded',
        meta: { source: voided ? 'voidedPurchase' : 'oneTimeCanceled' }
      });
    }
    res.sendStatus(200);
  } catch (err) {
    console.error('Google RTDN processing failed:', err.message);
    res.sendStatus(400);
  }
});

module.exports = router;
