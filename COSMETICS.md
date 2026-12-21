# Domino cosmetics and mobile checkout

## Run locally

Run `PlayDomino.cmd` on Windows from the backend checkout with Node.js installed. It uses the Windows build at `../../PlayDominoChoice/Domino.exe` and starts the local service if needed. For a source checkout, run `npm install` in the backend and set MONGO_CONN_URL and PORT=3001 in the ignored .env. Start with `npm start`. Open DominoTableScene in Unity 6.6.7 and press Play. Use Shop to preview a hand and board, or FX to watch a finishing move. Review the price before confirming or cancel to keep your balance. Real-money Ruby purchases are disabled on Windows and in the Unity Editor.

## Balances

The server counts 10 Coins per finished practice or live Cutthroat round plus 15 for a win. Coins can unlock Voltage (30) and Jade (40). Previous gameplay rewards and spending count as Coins. Gold Rush and the original five tile themes are included. Meteor and Crimson each cost 60 Rubies. Previews cost nothing. The server accepts a product ID and amount only from its own catalog. No conversion from Coins to Rubies exists.

## Mobile setup before testing

1. Create a consumable with ID `domino_rubies_60` in each store. Configure its localized pricing and availability. Set matching Android and iOS application identifiers in Unity Player Settings. The pack grants 60 Rubies.
2. Host the server behind HTTPS with WebSocket upgrade support. Set the ApiClient baseUrl in DominoTableScene to that HTTPS origin. Keep the local HTTP server on loopback behind a reverse proxy. Disable debug routes and protect the service before any public release.
3. Set DOMINO_STORE_MODE=sandbox for testing. Leave this variable unset to disable checkout. Use a separate sandbox database. For Google Play, set GOOGLE_PLAY_PACKAGE and GOOGLE_APPLICATION_CREDENTIALS (path to a server-only service account key with Play Developer API access). For Apple, set APPLE_BUNDLE_ID and APPLE_ROOT_CERTS (semicolon-separated paths to trusted Apple root certificates in DER format). Production verification also requires the numeric APPLE_APP_ID. Keep all private keys outside both repositories and builds.
4. Use a Play license tester and Apple sandbox account on physical devices. Check that one purchase adds 60 Rubies, a duplicate callback adds none, and a canceled or pending purchase adds none. Interrupt connectivity after verification and check recovery on relaunch. Verify each cosmetic stays unlocked after relaunch. Confirm a purchase only after the server acknowledges delivery.
5. Before production, replace the installation-specific identity with recoverable authenticated accounts and secure token storage. Currently reinstalling or clearing app data can lose access. Implement refund and revocation handling and reconciliation. Do not enable production transactions until these steps and real store tests are complete.

The backend uses Google Play purchase-token validation and Apple signed transaction verification. Configure `DOMINO_STORE_MODE=production` only on a separately provisioned production service.

## Tests

`node test-rubies.cjs` uses the running local backend and creates a synthetic practice game and inventory in its configured database. It checks rewards, currency separation, duplicate spending, and ownership. It never performs store purchases.
