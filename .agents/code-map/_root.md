# Repository root

- `server.js` handles HTTP startup, `trust proxy` (under `WEBSITE_SITE_NAME`/`TRUST_PROXY`), `/health` (`{ ok }`), security headers (`nosniff`, `DENY`, `no-referrer`, default `CSP`, `HSTS` over HTTPS), `x-user-id` validation, top-level Express JSON/payload/error handling, and hardened WebSocket subscriptions (`maxPayload: 1024`, per-IP/per-user caps, 30s heartbeat, `revokeUser` socket termination, indexed per-room in `Map<gameId, Set<ws>>`) with targeted update broadcasts.
- `helpers/rateLimit.js` exports `createRateLimiter` and `checkRateLimit` for bounded-memory sliding/fixed-window rate limiting with expiry eviction and `maxEntries` capping.
- `config.js` loads the listener and MongoDB settings. `helpers/endpoints.js` resolves `HOST`, `PORT`, local loopback overrides (`DOMINO_LOCAL_HOST`, launcher-only `DOMINO_LOCAL_PORT`) and the public account-link origin (`DOMINO_PUBLIC_URL` or Azure's `WEBSITE_HOSTNAME`).
- `catalog.seed.json` defines the default `domino_settings` (`_id: "shop"`) document: rewards, bots, themes, 5 effects with subtitles, 13-slot wardrobe schema/pricing (including Watch, Chain and Bangles), rubyPacks, gameplay `rules`, and chat `moderation`.
- `launch-connected.cjs` launches local Windows builds after probing `/health`.
- `models/game.js` stores seats, board, turn deadline, moves and round results.
- `models/user.js` stores profiles, cloud `preferences`, `pushTokens`, moderation fields (`mutedUntil`/`bannedUntil`) and authentication fields.
- `models/walletTransaction.js` records immutable Coin and Ruby credits and debits (daily claims, rewarded ads, shop purchases, wardrobe outfits, and store redemptions).
- `models/report.js` stores player/chat moderation reports with chat snapshots.
- `.github/workflows/deploy.yml` builds and deploys the Node 24 backend package to Azure App Service (`Dominos-ca`, Canada Central) and verifies `/health` at `AZURE_WEBAPP_URL`.
