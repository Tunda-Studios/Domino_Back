# services

- `gameService.js` contains `createGame`, `joinGame`, `leaveGame`, `startGame`, `practice`, `resetClock` and `playMove`.
- `rules/index.js` selects the game mode. `rules/cutthroatRules.js` handles initialization, placement, locks and wins.
- `storeBilling.js` verifies supported mobile purchases for signed-in accounts, verifies Apple notifications, and idempotently reconciles refunds/revocations (`reconcileRefund`). `catalog.js` loads, backfills, and validates `domino_settings.shop` (themes, all 5 effects, wardrobe pricing, and rubyPacks).
- `recap.js` collects public plays and forced skips per seat. The login response includes unread live rooms.
- gameService.js manages separate 60-second Blitz and standard Quick Match joins, cancellation and draws. rules/cutthroatRules.js chooses the opener and checks the stock before a lock.
- wardrobe.js validates character features and computes the cost and currency of unowned clothing from `domino_settings.shop.wardrobe`.
- services/stats.js computes profile history and public Quick Match and Blitz rankings.
