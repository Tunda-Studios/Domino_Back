# Repository root

- `server.js` handles HTTP startup, WebSocket subscriptions and update events.
- `models/game.js` stores seats, board, turn deadline, moves and round results.
- `models/user.js` stores profiles and authentication fields.
- `models/walletTransaction.js` records immutable Coin and Ruby credits and debits (daily claims, shop purchases, wardrobe outfits, and store redemptions).
- test-lobby.cjs checks Blitz expiry, isolated Quick Match queues, private tables and draw rules.
