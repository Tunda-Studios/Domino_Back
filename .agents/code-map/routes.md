# routes

- `routes/game.js` contains `view`, practice, room creation, join, start, move, history and inbox handlers under `/api`.
- `routes/finishers.js` contains inventory, earnings, purchases, equipment and receipt redemption.
- `routes/auth.js` handles register, login, email verification, password reset, `/me`, `POST /preferences`, `POST /push-token`, `POST /delete-account`, and `/logout`.
- `routes/legal.js` serves hosted `/privacy`, `/terms`, `/support`, and web `GET/POST /delete-account` pages for Google Play & App Store compliance.
- `routes/webhooks.js` handles Apple App Store Server Notifications V2 (`/api/webhooks/apple`) and Google Play RTDN (`/api/webhooks/google`) refund/revocation reconciliation.
- `POST /api/games/:id/seen` advances the requesting seat read position without changing game revision.
- `POST /api/games/:id/leave` removes a seated player from a waiting private room (transferring host or deleting empty rooms).
- `routes/friends.js` handles friend codes, mutual requests, waiting groups and invitations at `/api/friends`.
- game.js exposes POST /api/quick and POST /api/games/:id/cancel-quick. Room state includes serverNow for the Blitz countdown and only the stock count for the draw pile. friends.js filters public queues.
- routes/chat.js handles GET and POST /api/games/:id/chat (enforcing `mutedUntil`) and POST /api/games/:id/chat/report for seated live players. Game.chat stores the last 50 filtered messages.
- routes/finishers.js effectCatalog slices DB-backed `domino_settings.shop.effects` to 3, 4 (`?packs=4`) or 5 (`?packs=5`) effects for client compatibility.
- GET /api/finishers/transactions returns the requesting user's recent wallet ledger entries without receipt hashes.
- POST /api/finishers action character buys and equips a signed-in outfit atomically using `domino_settings.shop.wardrobe`. Game views expose the look only.
- POST /api/finishers/redeem verifies any enabled pack from `domino_settings.shop.rubyPacks` and logs a `WalletTransaction` once per receipt hash.
- routes/game.js GET /api/stats returns personal mode records and the leaderboard.
