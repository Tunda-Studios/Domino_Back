# models

- `models/user.js` defines the `User` schema, including credentials, `displayName` (case preserved, `validName`, `byName`, `nameCollation`, unique `nameClaimed` index for new claims), `friendCode`, `providers`, `preferences`, `pushTokens`, `mutedUntil`, `bannedUntil`, and `blockedUsers` (array of blocked `acct-<objectId>` strings).
- `models/game.js` defines the `Game` schema (`mode`, `matchRule` enum `'first_to_6'|'cutthroat'|'teams'`, players with optional tile `skin` on `hand`/`board`/`boneyard`, board, clock, moves, `nudge` subdocument for PvP turn nudges) with optimistic concurrency, unique sparse `queueKey`, and indexes on `{'players.userId': 1, updatedAt: -1}`, `{'players.userId': 1, lastMoveAt: -1}`, `{'players.userId': 1, status: 1, updatedAt: -1}`, and a partial index on `{mode: 1, status: 1, quick: 1, practice: 1}` (`status: 'completed', quick: true`).

- `player-names.cjs` audits case-insensitive legacy duplicates by default. Use `--rename <account-object-id> <approved-name>` only for an approved conflict resolution, then `--finalize` to add the full unique index once the audit is clean.
