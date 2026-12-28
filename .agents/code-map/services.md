# services

- `gameService.js` contains `createGame`, `joinGame`, `leaveGame`, `startGame`, `practice`, `resetClock`, `playMove`, and `quickMatch`, reading seat options, private timers, quick/blitz durations, and match/round rules from `catalog().rules`.
- `rules/index.js` dispatches `cutthroat` to `rules/cutthroatRules.js` and throws on unsupported modes. `rules/cutthroatRules.js` handles initialization (`initMatch`/`initRound` accepting optional `ruleConfig` for `targetWins`, `handSize`, and `maxPip`), placement, locks and wins.
- `storeBilling.js` verifies supported mobile purchases for signed-in accounts, verifies Apple notifications, and idempotently reconciles refunds/revocations (`reconcileRefund`).
- `catalog.js` loads, backfills (including missing trailing themes, effect subtitles, placements, wardrobe fields, `rules`, and `moderation` on legacy docs), and validates `domino_settings.shop`.
- `recap.js` collects public plays and forced skips per seat. The login response includes unread live rooms.
- `wardrobe.js` validates character features dynamically against `domino_settings.shop.wardrobe.choices`/`nations` and computes the cost and currency of unowned clothing.
- `services/stats.js` computes profile history and public Quick Match / Blitz rankings using `blitzSeconds` and `leaderboardLimit` from `catalog().rules`.
