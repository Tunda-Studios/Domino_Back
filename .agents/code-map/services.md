# services

- `catalog.js` backfills `words` from the published preset list and honors disabled paid entries. Word IDs, text and prices come from `catalog.seed.json`.

- `catalog.js` appends Caribbean nations to the original stock wardrobe. `wardrobe.quote` preserves clothing IDs 1–8 and accessory IDs. Additional apparel uses 1000 + 100 × slot + choice.

- `admobSSV.js` validates signed AdMob callbacks and configured units. `rewardedAds.js` issues account-bound tickets, reports status and credits verified callbacks to the Coin wallet.

- `gameService.js` contains `normalizeMatchRule`, `createGame`, `joinGame`, `leaveGame`, `startGame`, `practice`, `resetClock`, `playMove`, and `quickMatch`, reading seat options, default private timer (`privateTimers[0]`), quick/blitz durations, and match/round rules from `catalog().rules` (allowing custom private room `turnSeconds` between `30` and `604800`), and segregating quick/blitz `queueKey` by `matchRule` (`first_to_6` vs `cutthroat`).
- `rules/index.js` dispatches `cutthroat` to `rules/cutthroatRules.js` and throws on unsupported modes. `rules/cutthroatRules.js` handles initialization (`initMatch`/`initRound` accepting optional `ruleConfig` for `targetWins`, `handSize`, and `maxPip`), placement, locks, and match-over checks (`first-to-6` and `cutthroat` `all-breakout`).
- `storeBilling.js` verifies supported mobile purchases for signed-in accounts, verifies Apple notifications, and idempotently reconciles refunds/revocations (`reconcileRefund`).
- `catalog.js` loads, backfills (including atomic 10->12 slot wardrobe upgrade for Watch/Chain and `rules.privateTimers` `36000` 10h preset) and validates `domino_settings.shop` with short-TTL in-memory caching (configurable via `CATALOG_CACHE_TTL_MS`, disabled by default when `DOMINO_TEST_MONGO_PORT` is set), in-flight promise coalescing, and `invalidateCatalog`. `upgradeCoins` applies versioned Coin economy migrations once per version (v1->v2 Coin defaults and v2->v3 Super Slam / Raise the Roof finisher pricing). `prior` preserves the historical reward rates for older matches.
- `recap.js` collects public plays and forced skips per seat; `unread(userId)` filters for games with unseen moves via `$expr`, limits to 50, and uses `.lean()`. The login response includes unread live rooms.
- `wardrobe.js` validates 13-slot looks. `normalize` preserves omitted accessories on legacy 10- and 12-slot updates. `quote` computes the cost and IDs of unowned items, including watches, chains and bangles.
- `services/stats.js` computes profile history and public Quick Match / Blitz rankings using `blitzSeconds` and `leaderboardLimit` from `catalog().rules`, caching the global leaderboard aggregation rows for 30s with in-flight coalescing (bypassed when `DOMINO_TEST_MONGO_PORT` is set).
