# routes

- `routes/finishers.js` mounts authenticated `POST /api/finishers/rewarded` (issue ticket) and `GET /api/finishers/rewarded?ticket=...` (poll quota and credit). `routes/webhooks.js` receives signed `GET /api/webhooks/admob` callbacks. `routes/legal.js` serves `GET /app-ads.txt`.

- `routes/game.js` contains `view`, practice, room creation, join, start, move, history and inbox handlers under `/api`. Guest requests (`!req.profile`) may play Solo Practice (`POST /api/practice`, practice `POST /api/games/:id/move`), read their games/history/inbox/stats, and earn/spend Coins on tile sets and finishers in `/api/finishers`; live multiplayer endpoints (`POST /api/quick`, `POST /api/games/:id/cancel-quick`, `POST /api/games`, `POST /api/games/:id/join`, `POST /api/games/:id/start`, `POST /api/games/:id/leave`, `POST /api/games/:id/seen`, and non-practice `POST /api/games/:id/move`) require a verified signed-in account (`requireAccount`).
- `routes/finishers.js` contains inventory, earnings, purchases, equipment and receipt redemption, exposing the DB-backed `catalog` (themes, effects with subtitles, placements with subtitles, wardrobe metadata/pricing, rubyPacks, `rules`, and `moderation`), plus `placementPrices`, `ownedPlacements`, `equippedPlacement`, and `buyPlacement`/`equipPlacement` actions. Live room `view` in `routes/game.js` exposes `players[].placement` alongside `players[].effect`.
- `routes/auth.js` handles register, login, email verification, password reset, `/me`, `POST /preferences`, `POST /push-token`, `POST /delete-account`, and `/logout`.
- `routes/legal.js` serves hosted `/privacy`, `/terms`, `/support`, and web `GET/POST /delete-account` pages for Google Play & App Store compliance.
- `routes/webhooks.js` handles Apple App Store Server Notifications V2 (`/api/webhooks/apple`) and Google Play RTDN (`/api/webhooks/google`) refund/revocation reconciliation.
- `POST /api/games/:id/seen` advances the requesting seat read position without changing game revision.
- `POST /api/games/:id/leave` removes a seated player from a waiting private room (transferring host or deleting empty rooms).
- `routes/friends.js` handles friend codes, mutual requests, waiting groups and invitations at `/api/friends`.
- `routes/game.js` exposes `POST /api/quick` and `POST /api/games/:id/cancel-quick`, delegating Quick Match vs Blitz timer selection to `gameService.quickMatch` using `domino_settings.shop.rules`. Room state includes `serverNow` for the Blitz countdown and only the stock count for the draw pile. `friends.js` filters public queues.
- `routes/chat.js` requires a verified signed-in account (`req.profile`) and handles `GET` and `POST /api/games/:id/chat` (enforcing `mutedUntil`) and `POST /api/games/:id/chat/report` for seated live players, loading `blockedWords`, message/report length limits, history cap, snapshot size, and report rate limits dynamically from `domino_settings.shop.moderation`.
- `routes/finishers.js` `effectCatalog` slices DB-backed `domino_settings.shop.effects` to 3, 4 (`?packs=4`) or 5 (`?packs=5`) effects for client compatibility.
- `GET /api/finishers/transactions` returns the requesting user's recent wallet ledger entries without receipt hashes.
- `POST /api/finishers` action `character` buys and equips a signed-in outfit atomically using `domino_settings.shop.wardrobe`. Game views expose the look only.
- `POST /api/finishers/redeem` verifies any enabled pack from `domino_settings.shop.rubyPacks` and logs a `WalletTransaction` once per receipt hash.
- `routes/game.js` `GET /api/stats` returns personal mode records, leaderboard rankings, and DB-backed `leaderboardLimit`.
