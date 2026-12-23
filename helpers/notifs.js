const User = require('../models/user');

async function notifyTurn(userId, game) {
  console.log(
    `TURN ALERT → User ${userId} | Game ${game._id} | Mode: ${game.mode}`
  );
  if (!userId?.startsWith('acct-') || !process.env.DOMINO_PUSH_WEBHOOK_URL) return;
  try {
    const user = await User.findById(userId.slice(5)).select('+pushTokens').lean();
    if (!user?.pushTokens?.length) return;
    await fetch(process.env.DOMINO_PUSH_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(process.env.DOMINO_PUSH_WEBHOOK_SECRET ? { authorization: 'Bearer ' + process.env.DOMINO_PUSH_WEBHOOK_SECRET } : {})
      },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        type: 'turn',
        gameId: String(game._id),
        mode: game.mode,
        tokens: user.pushTokens.map(t => ({ token: t.token, platform: t.platform }))
      })
    });
  } catch (err) {
    console.error('Turn push dispatch failed:', err.message);
  }
}

module.exports = notifyTurn;