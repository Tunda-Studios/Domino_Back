const express = require('express');
const bcrypt = require('bcryptjs');
const validator = require('validator');
const User = require('../models/user');
const auth = require('./auth');
const { createRateLimiter } = require('../helpers/rateLimit');

const router = express.Router();
router.get('/app-ads.txt',(req,res)=>{
  const publisher=process.env.ADMOB_PUBLISHER_ID?.trim();
  if(!/^pub-\d{16}$/.test(publisher)) return res.sendStatus(404);
  res.type('text/plain').send(`google.com, ${publisher}, DIRECT, f08c47fec0942fa0\n`);
});

const limit = createRateLimiter({
  windowMs: 600000,
  max: 20,
  onLimit: (req, res) => res.status(429).send(layout('Too many requests', '<p>Please wait a few minutes and try again.</p>')),
});

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function supportEmail() {
  return escapeHtml(process.env.SUPPORT_EMAIL || process.env.EMAIL_USER || 'support@tundastudios.com');
}

function layout(title, body) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dominos Cut-Throat | ${title}</title>
<style>
*{box-sizing:border-box}
body{background:#082429;color:#f9f4e8;font:16px/1.6 system-ui,sans-serif;margin:0;padding:4vh 16px}
main{background:#103b3d;max-width:720px;margin:auto;padding:32px;border:1px solid #ffce6f;border-radius:16px}
strong,h1,h2{color:#ffce6f}
h1{margin:6px 0 18px;font-size:1.8em}
h2{margin:24px 0 8px;font-size:1.15em}
a{color:#a5d1c4}
nav{display:flex;gap:16px;flex-wrap:wrap;margin-top:28px;padding-top:16px;border-top:1px solid #1e595b;font-size:.92em}
label{display:block;margin-top:14px;color:#a5d1c4;font-weight:600}
input,button{width:100%;padding:12px;margin-top:6px;border-radius:8px;border:0;font:inherit}
button{background:#a71d4b;color:#fff;font-weight:700;cursor:pointer;margin-top:20px}
.note{background:#082429;padding:12px 14px;border-radius:8px;border-left:4px solid #ffce6f;margin:14px 0}
</style>
<main>
<strong>Tunda Studios &nbsp;/&nbsp; Dominos Cut-Throat</strong>
<h1>${title}</h1>
${body}
<nav>
  <a href="/privacy">Privacy Policy</a>
  <a href="/terms">Terms of Service</a>
  <a href="/delete-account">Delete Account</a>
  <a href="/support">Support</a>
</nav>
</main></html>`;
}

router.use((req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
  });
  next();
});

router.get('/privacy', (req, res) => {
  res.type('html').send(layout('Privacy Policy', `
<p>Effective date: December 2026</p>
<p>Tunda Studios operates <strong>Dominos Cut-Throat</strong>. This policy explains what data we collect, how we use it, and how you can delete it.</p>
<h2>1. Data We Collect</h2>
<ul>
  <li><strong>Account data:</strong> email address, display name, hashed password, verification status, and optional friend code.</li>
  <li><strong>Gameplay &amp; profile data:</strong> match history, win/loss stats, leaderboard rankings, custom avatar appearance, owned cosmetics, Coin balances, and saved gameplay preferences.</li>
  <li><strong>Live room chat &amp; safety reports:</strong> recent messages in multiplayer rooms (capped at the last 50 messages per room) and abuse reports submitted by players.</li>
  <li><strong>No payment processing or third-party ads:</strong> all cosmetics in v1.0 are unlocked with Coins earned through gameplay and daily sign-in. We do not process in-app purchases, collect payment card details, or serve third-party ads in v1.0.</li>
  <li><strong>Push tokens (optional):</strong> device notification tokens if you enable turn alerts on mobile.</li>
</ul>
<h2>2. How We Use Your Data</h2>
<p>We use this data to operate multiplayer matches, sync your collection and stats across devices, deliver verification and password-reset emails, and enforce fair play and chat safety. We do not sell your personal data.</p>
<h2>3. Data Deletion</h2>
<p>You can permanently delete your account and associated personal data at any time inside the app (<strong>Profile &rarr; Delete account</strong>) or online at <a href="/delete-account">/delete-account</a>.</p>
<h2>4. Contact</h2>
<p>Questions about privacy? Email <a href="mailto:${supportEmail()}">${supportEmail()}</a>.</p>`));
});

router.get('/terms', (req, res) => {
  res.type('html').send(layout('Terms of Service', `
<p>By creating an account or playing <strong>Dominos Cut-Throat</strong>, you agree to these terms:</p>
<h2>1. Fair Play &amp; Conduct</h2>
<p>Respect other players in live rooms and chat. Harassment, hate speech, cheating, exploiting bugs, or automating moves may result in chat muting or account suspension.</p>
<h2>2. Virtual Currencies &amp; Items</h2>
<p>All cosmetics &mdash; including themes, outfits, finishers, and placements &mdash; are unlocked with <strong>Coins</strong> earned through gameplay and daily sign-in. Coins and virtual items are licensed items with no cash value and cannot be exchanged for money or transferred between accounts.</p>
<h2>3. Free to Play (No In-App Purchases or Ads)</h2>
<p><strong>Dominos Cut-Throat</strong> v1.0 does not offer in-app purchases, process real-money payments, or display third-party ads. Every unlockable cosmetic can be earned through gameplay and daily sign-in.</p>
<h2>4. Account Termination</h2>
<p>You may delete your account at any time in-app or at <a href="/delete-account">/delete-account</a>. We may suspend accounts that violate these terms.</p>
<h2>5. Contact</h2>
<p>For support, contact <a href="mailto:${supportEmail()}">${supportEmail()}</a>.</p>`));
});

router.get('/support', (req, res) => {
  res.type('html').send(layout('Support', `
<p>Need help with your Dominos Cut-Throat account or a match?</p>
<div class="note">Email us at <a href="mailto:${supportEmail()}">${supportEmail()}</a> and include your display name and approximate date/time of the issue.</div>
<p>To reset a forgotten password, use <strong>Forgot password?</strong> on the sign-in screen in the app. To permanently delete your account, visit <a href="/delete-account">Delete Account</a>.</p>`));
});

function deleteForm(message = '', isError = false) {
  const note = message ? `<div class="note"${isError ? ' style="border-left-color:#e85d75"' : ''}>${message}</div>` : '';
  return layout('Delete Account', `
<p>Permanently delete your <strong>Dominos Cut-Throat</strong> account, login sessions, friends list, custom avatar, cosmetics inventory, and wallet transaction history.</p>
<div class="note">This action is immediate and cannot be undone.</div>
${note}
<form method="post" action="/delete-account">
  <label>Account email<input type="email" name="email" required autocomplete="email"></label>
  <label>Password<input type="password" name="password" required autocomplete="current-password"></label>
  <button type="submit">Permanently Delete My Account</button>
</form>`);
}

router.get('/delete-account', (req, res) => {
  res.type('html').send(deleteForm());
});

router.post('/delete-account', limit, express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!validator.isEmail(email) || !password || Buffer.byteLength(password) > 72) {
    return res.status(400).type('html').send(deleteForm('Enter a valid email address and password.', true));
  }
  const user = await User.findOne({ email }).select('+password');
  const passwordValid = user ? await user.comparePassword(password) : (await bcrypt.compare(password, auth.DUMMY_HASH), false);
  if (!user || !passwordValid) {
    return res.status(401).type('html').send(deleteForm('Invalid email or password.', true));
  }
  await auth.deleteUserAccount(user._id);
  res.status(200).type('html').send(layout('Account Deleted', `
<div class="note">Your Dominos Cut-Throat account and associated personal data have been permanently deleted.</div>
<p>Thank you for playing.</p>`));
});

module.exports = router;
