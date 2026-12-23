# services

- `gameService.js` contains `createGame`, `joinGame`, `startGame`, `practice`, `resetClock` and `playMove`.
- `rules/index.js` selects the game mode. `rules/cutthroatRules.js` handles initialization, placement, locks and wins.
- `storeBilling.js` verifies supported mobile purchases. Check for `catalog.js` when changing shop settings.
- `recap.js` collects public plays and forced skips per seat. The login response includes unread live rooms.
- gameService.js manages separate 60-second Blitz and standard Quick Match joins, cancellation and draws. rules/cutthroatRules.js chooses the opener and checks the stock before a lock.
- wardrobe.js validates character features and computes the cost of unowned clothing.
- services/stats.js computes profile history and public Quick Match and Blitz rankings.
