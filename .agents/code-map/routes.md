# routes

- `routes/game.js` contains `view`, practice, room creation, join, start, move, history and inbox handlers under `/api`.
- `routes/finishers.js` contains inventory, earnings, purchases, equipment and receipt redemption.
- Check for `routes/auth.js` in the current checkout before editing account endpoints.
- `POST /api/games/:id/seen` advances the requesting seat read position without changing game revision.
- `routes/friends.js` handles friend codes, mutual requests, waiting groups and invitations at `/api/friends`.
- game.js exposes POST /api/quick and POST /api/games/:id/cancel-quick. Room state includes serverNow for the Blitz countdown and only the stock count for the draw pile. friends.js filters public queues.
- routes/chat.js handles GET and POST /api/games/:id/chat for seated live players. Game.chat stores the last 50 filtered messages.
- routes/finishers.js effectCatalog adds free Super Slam (3) to GET/POST /api/finishers?packs=4. Older inventory responses retain three effects.
- GET/POST /api/finishers?packs=5 adds Raise the Roof (4) alongside Super Slam.
- POST /api/finishers action character buys and equips a signed-in outfit atomically. Game views expose the look only.
- routes/game.js GET /api/stats returns personal mode records and the leaderboard.
