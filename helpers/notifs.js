const crypto = require('crypto');
const http2 = require('http2');
const { GoogleAuth } = require('google-auth-library');
const User = require('../models/user');

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const PUSH_TITLE = 'Dominos Cut-Throat';
const PUSH_BODY = "It's your turn!";
const PUSH_TIMEOUT_MS = 5000;
const APNS_JWT_TTL_MS = 50 * 60 * 1000;
const DEFAULT_APNS_BUNDLE_ID = 'com.tundastudios.dominoscutthroat';

let fcmAuthCache = { raw: null, auth: null, projectId: null };
let apnsJwtCache = { cacheKey: null, token: null, issuedAtMs: 0 };

function resetCaches() {
  fcmAuthCache = { raw: null, auth: null, projectId: null };
  apnsJwtCache = { cacheKey: null, token: null, issuedAtMs: 0 };
}

function parseServiceAccount(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const jsonText = trimmed.startsWith('{')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf8').trim();
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object' || !parsed.project_id) {
    throw new Error('Invalid FCM service account configuration');
  }
  return parsed;
}

function parsePemKey(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('-----BEGIN')) {
    trimmed = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  }
  if (trimmed.includes('\\n')) {
    trimmed = trimmed.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');
  }
  trimmed = trimmed.trim();
  const match = trimmed.match(/^(-----BEGIN [A-Z0-9 ]+-----)([\s\S]+?)(-----END [A-Z0-9 ]+-----)$/);
  if (match) {
    const [, header, body, footer] = match;
    const cleanBody = body.replace(/\s+/g, '');
    const wrapped = (cleanBody.match(/.{1,64}/g) || []).join('\n');
    return `${header}\n${wrapped}\n${footer}\n`;
  }
  return trimmed;
}

function hasFcmConfig(env = process.env) {
  return Boolean(env.FCM_SERVICE_ACCOUNT_JSON && env.FCM_SERVICE_ACCOUNT_JSON.trim());
}

function hasApnsConfig(env = process.env) {
  return Boolean(
    env.APNS_KEY_ID && env.APNS_KEY_ID.trim() &&
    env.APNS_TEAM_ID && env.APNS_TEAM_ID.trim() &&
    env.APNS_PRIVATE_KEY && env.APNS_PRIVATE_KEY.trim()
  );
}

function hasWebhookConfig(env = process.env) {
  return Boolean(env.DOMINO_PUSH_WEBHOOK_URL && env.DOMINO_PUSH_WEBHOOK_URL.trim());
}

function getFcmAuth(env = process.env) {
  const raw = env.FCM_SERVICE_ACCOUNT_JSON;
  if (!raw || !raw.trim()) return null;
  if (fcmAuthCache.raw === raw && fcmAuthCache.auth) return fcmAuthCache;
  const credentials = parseServiceAccount(raw);
  const auth = new GoogleAuth({
    credentials,
    scopes: [FCM_SCOPE],
  });
  fcmAuthCache = { raw, auth, projectId: credentials.project_id };
  return fcmAuthCache;
}

function buildApnsJwt(keyId, teamId, privateKey, nowSec = Math.floor(Date.now() / 1000)) {
  const pem = parsePemKey(privateKey);
  if (!keyId || !teamId || !pem) {
    throw new Error('Missing APNs credentials');
  }
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iss: teamId, iat: nowSec })).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .sign('sha256', Buffer.from(signingInput), { key: pem, dsaEncoding: 'ieee-p1363' })
    .toString('base64url');
  return `${signingInput}.${signature}`;
}

function getApnsJwt(env = process.env, nowMs = Date.now()) {
  const keyId = env.APNS_KEY_ID.trim();
  const teamId = env.APNS_TEAM_ID.trim();
  const rawKey = env.APNS_PRIVATE_KEY;
  const cacheKey = `${keyId}:${teamId}:${rawKey.length}:${rawKey.slice(0, 16)}:${rawKey.slice(-16)}`;
  if (
    apnsJwtCache.cacheKey === cacheKey &&
    apnsJwtCache.token &&
    nowMs - apnsJwtCache.issuedAtMs < APNS_JWT_TTL_MS
  ) {
    return apnsJwtCache.token;
  }
  const token = buildApnsJwt(keyId, teamId, rawKey, Math.floor(nowMs / 1000));
  apnsJwtCache = { cacheKey, token, issuedAtMs: nowMs };
  return token;
}

function isFcmBadToken(status, bodyText) {
  if (status === 404) return true;
  if (status === 400 && typeof bodyText === 'string') {
    return bodyText.includes('UNREGISTERED') || bodyText.includes('INVALID_ARGUMENT');
  }
  return false;
}

function isApnsBadToken(status, bodyText) {
  if (status === 410) return true;
  if (status === 400 && typeof bodyText === 'string') {
    try {
      const parsed = JSON.parse(bodyText);
      if (parsed && parsed.reason === 'BadDeviceToken') return true;
    } catch {}
    return bodyText.includes('BadDeviceToken');
  }
  return false;
}

async function sendFcm(tokens, game, opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetch || fetch;
  const badTokens = [];
  let sent = 0;
  let failed = 0;

  if (!tokens?.length || !hasFcmConfig(env)) {
    return { sent, failed, badTokens };
  }

  let authEntry;
  try {
    authEntry = opts.authEntry || getFcmAuth(env);
  } catch (err) {
    console.error('FCM configuration error:', err.message);
    return { sent, failed: tokens.length, badTokens };
  }

  let accessToken;
  try {
    const rawToken = await authEntry.auth.getAccessToken();
    accessToken = typeof rawToken === 'string' ? rawToken : rawToken?.token;
    if (!accessToken) throw new Error('Empty FCM OAuth2 access token');
  } catch (err) {
    console.error('FCM auth token error:', err.message);
    return { sent, failed: tokens.length, badTokens };
  }

  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(authEntry.projectId)}/messages:send`;
  const gameId = String(game._id);

  await Promise.all(
    tokens.map(async (deviceToken) => {
      try {
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${accessToken}`,
          },
          signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
          body: JSON.stringify({
            message: {
              token: deviceToken,
              notification: { title: PUSH_TITLE, body: PUSH_BODY },
              data: { type: 'turn', gameId },
              android: {
                priority: 'HIGH',
                notification: { channel_id: 'domino_turns', sound: 'default' },
              },
            },
          }),
        });
        if (res.ok) {
          sent += 1;
          return;
        }
        failed += 1;
        const bodyText = await res.text().catch(() => '');
        if (isFcmBadToken(res.status, bodyText)) {
          badTokens.push(deviceToken);
        } else {
          console.error(`FCM dispatch failed with HTTP ${res.status}`);
        }
      } catch (err) {
        failed += 1;
        console.error('FCM dispatch error:', err.message);
      }
    })
  );

  return { sent, failed, badTokens };
}

function sendApnsSingle(client, { deviceToken, jwt, topic, payload }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let req;
    try {
      req = client.request({
        ':method': 'POST',
        ':path': `/3/device/${encodeURIComponent(deviceToken)}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      });
    } catch (err) {
      return done({ ok: false, badToken: false, error: err.message });
    }

    let status = 0;
    let body = '';

    req.setEncoding('utf8');
    req.setTimeout(PUSH_TIMEOUT_MS, () => {
      try { req.close(http2.constants.NGHTTP2_CANCEL); } catch {}
      done({ ok: false, badToken: false, error: 'APNs request timed out' });
    });

    req.on('response', (headers) => {
      status = Number(headers[':status'] || 0);
    });
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      if (status >= 200 && status < 300) {
        done({ ok: true, badToken: false, status });
      } else {
        done({
          ok: false,
          badToken: isApnsBadToken(status, body),
          status,
          error: `APNs HTTP ${status}`,
        });
      }
    });
    req.on('error', (err) => {
      done({ ok: false, badToken: false, error: err.message });
    });

    req.end(payload);
  });
}

async function sendApns(tokens, game, opts = {}) {
  const env = opts.env || process.env;
  const http2Impl = opts.http2 || http2;
  const badTokens = [];
  let sent = 0;
  let failed = 0;

  if (!tokens?.length || !hasApnsConfig(env)) {
    return { sent, failed, badTokens };
  }

  let jwt;
  try {
    jwt = opts.jwt || getApnsJwt(env);
  } catch (err) {
    console.error('APNs JWT error:', err.message);
    return { sent, failed: tokens.length, badTokens };
  }

  const host = env.APNS_SANDBOX === 'true' ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
  const origin = opts.origin || `https://${host}`;
  const topic = env.APNS_BUNDLE_ID || env.APPLE_BUNDLE_ID || DEFAULT_APNS_BUNDLE_ID;
  const payload = JSON.stringify({
    aps: {
      alert: { title: PUSH_TITLE, body: PUSH_BODY },
      sound: 'default',
    },
    type: 'turn',
    gameId: String(game._id),
  });

  let client;
  try {
    client = http2Impl.connect(origin);
    client.on('error', (err) => {
      console.error('APNs connection error:', err.message);
    });

    const results = await Promise.all(
      tokens.map((deviceToken) =>
        sendApnsSingle(client, { deviceToken, jwt, topic, payload })
      )
    );

    for (let i = 0; i < results.length; i += 1) {
      const r = results[i];
      if (r.ok) {
        sent += 1;
      } else {
        failed += 1;
        if (r.badToken) {
          badTokens.push(tokens[i]);
        } else if (r.error) {
          console.error('APNs dispatch failed:', r.error);
        }
      }
    }
  } catch (err) {
    failed = tokens.length - sent;
    console.error('APNs dispatch error:', err.message);
  } finally {
    if (client) {
      try { client.close(); } catch {}
    }
  }

  return { sent, failed, badTokens };
}

async function sendWebhook(pushTokens, game, opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetch || fetch;
  if (!pushTokens?.length || !hasWebhookConfig(env)) return;

  try {
    await fetchImpl(env.DOMINO_PUSH_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(env.DOMINO_PUSH_WEBHOOK_SECRET
          ? { authorization: `Bearer ${env.DOMINO_PUSH_WEBHOOK_SECRET}` }
          : {}),
      },
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      body: JSON.stringify({
        type: 'turn',
        gameId: String(game._id),
        mode: game.mode,
        tokens: pushTokens.map((t) => ({ token: t.token, platform: t.platform })),
      }),
    });
  } catch (err) {
    console.error('Turn push webhook dispatch failed:', err.message);
  }
}

async function notifyTurn(userId, game) {
  if (typeof userId !== 'string' || !userId.startsWith('acct-') || !game || game.practice) {
    return;
  }

  console.log(
    `TURN ALERT → User ${userId} | Game ${game._id} | Mode: ${game.mode}`
  );

  const useFcm = hasFcmConfig();
  const useApns = hasApnsConfig();
  const useWebhook = hasWebhookConfig();
  if (!useFcm && !useApns && !useWebhook) return;

  const accountId = userId.slice(5);
  try {
    const user = await User.findById(accountId).select('+pushTokens').lean();
    const pushTokens = user?.pushTokens;
    if (!pushTokens?.length) return;

    const androidTokens = pushTokens
      .filter((t) => t && t.platform === 'android' && typeof t.token === 'string' && t.token)
      .map((t) => t.token);
    const iosTokens = pushTokens
      .filter((t) => t && t.platform === 'ios' && typeof t.token === 'string' && t.token)
      .map((t) => t.token);

    const tasks = [];
    if (useFcm && androidTokens.length) tasks.push(sendFcm(androidTokens, game));
    if (useApns && iosTokens.length) tasks.push(sendApns(iosTokens, game));
    if (useWebhook) tasks.push(sendWebhook(pushTokens, game));

    const results = await Promise.allSettled(tasks);
    const badTokenSet = new Set();
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value?.badTokens?.length) {
        for (const t of r.value.badTokens) badTokenSet.add(t);
      }
    }

    if (badTokenSet.size > 0) {
      try {
        await User.updateOne(
          { _id: accountId },
          { $pull: { pushTokens: { token: { $in: [...badTokenSet] } } } }
        );
      } catch (err) {
        console.error('Failed to prune invalid push tokens:', err.message);
      }
    }
  } catch (err) {
    console.error('Turn push dispatch failed:', err.message);
  }
}

notifyTurn.sendFcm = sendFcm;
notifyTurn.sendApns = sendApns;
notifyTurn.sendWebhook = sendWebhook;
notifyTurn._buildApnsJwt = buildApnsJwt;
notifyTurn._parseServiceAccount = parseServiceAccount;
notifyTurn._parsePemKey = parsePemKey;
notifyTurn._resetCaches = resetCaches;

module.exports = notifyTurn;
