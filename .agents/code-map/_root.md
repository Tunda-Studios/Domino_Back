# Repository root

- `server.js` handles HTTP startup, `/health`, security headers, WebSocket subscriptions (indexed per-room in a `Map<gameId, Set<ws>>`) and targeted update broadcasts.
- `config.js` loads `PORT` and `MONGO_CONN_URL` from environment variables.
- `catalog.seed.json` defines the default `domino_settings` (`_id: "shop"`) document: rewards, bots, themes, 5 effects with subtitles, 12-slot wardrobe schema/pricing (including Watch and Chain), rubyPacks, gameplay `rules`, and chat `moderation`.
- `launch-connected.cjs` launches local Windows builds after probing `/health`.
- `models/game.js` stores seats, board, turn deadline, moves and round results.
- `models/user.js` stores profiles, cloud `preferences`, `pushTokens`, moderation fields (`mutedUntil`/`bannedUntil`) and authentication fields.
- `models/walletTransaction.js` records immutable Coin and Ruby credits and debits (daily claims, rewarded ads, shop purchases, wardrobe outfits, and store redemptions).
- `models/report.js` stores player/chat moderation reports with chat snapshots.
- `.github/workflows/deploy.yml` builds and deploys the Node 24 backend package to Azure App Service (`Dominos-ca`, Canada Central) and verifies `/health` at `AZURE_WEBAPP_URL`.
