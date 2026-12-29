# models

- `models/user.js` defines the `User` schema, including credentials, `displayName`, `friendCode`, `providers`, `preferences`, `pushTokens`, `mutedUntil`, `bannedUntil`, and `blockedUsers` (array of blocked `acct-<objectId>` strings).
- `models/game.js` defines the `Game` schema with optimistic concurrency, unique sparse `queueKey`, and a compound index on `{'players.userId': 1, updatedAt: -1}`.
