# Repository root

- `server.js` handles HTTP startup, `/health`, security headers, WebSocket subscriptions and update events (debug routes disabled in production).
- `models/game.js` stores seats, board, turn deadline, moves and round results.
- `models/user.js` stores profiles, cloud `preferences`, `pushTokens`, moderation fields (`mutedUntil`/`bannedUntil`) and authentication fields.
- `models/walletTransaction.js` records immutable Coin and Ruby credits and debits (daily claims, shop purchases, wardrobe outfits, and store redemptions).
- `models/report.js` stores player/chat moderation reports with chat snapshots.
- test-lobby.cjs checks Blitz expiry, isolated Quick Match queues, private tables and draw rules.
- `.github/workflows/deploy.yml` builds and deploys the Node 24 backend package to Azure App Service (`Dominos`) and verifies `/health`.
