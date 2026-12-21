# Project structure

- `server.js` mounts Express routes, opens the HTTP server and forwards WebSocket revision updates.
- `config.js` and `helpers/mongoose.js` load configuration and connect to MongoDB.
- `routes/` handles the public API. `models/` defines persisted documents.
- `services/` coordinates matches, rules and store verification. `events/` and `helpers/` support notifications.
- `PlayDomino.cmd`, `PlayFour.cmd` and `launch-connected.cjs` run local Windows clients.
