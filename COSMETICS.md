# Domino cosmetics and mobile checkout

## Optional AdMob rewards

Set `ADMOB_PUBLISHER_ID` to the AdMob publisher ID (`pub-` followed by 16 digits). Verify that the developer website listed in each store serves `/app-ads.txt` at its root. If the website and backend have different hosts, publish the same seller line on the website. The backend returns 404 until the publisher ID is configured.

Set `ADMOB_REWARDED_AD_UNITS` to the comma-separated full Android and iOS rewarded unit IDs (`ca-app-pub-…/…`). For each unit configure 15 Coins and set the [AdMob server-side verification URL](https://developers.google.com/admob/unity/ssv) to the HTTPS backend origin followed by `/api/webhooks/admob`. Leave the variable unset to disable new tickets and credits. Google sample units are preview-only.

In the [AdMob verification tool](https://support.google.com/admob/answer/9603226), set the optional test custom data to `domino-ssv-test`. A valid Google signature returns HTTP 200 without reading or changing a wallet. Leave the test user ID blank.

Signed-in clients request a ticket with `POST /api/finishers/rewarded` and send it as SSV custom data. A pending ticket expires after 15 minutes or at midnight UTC, whichever comes first. Repeated requests reuse an outstanding ticket. Poll `GET /api/finishers/rewarded?ticket=…` and refresh the inventory after credit. Only a valid Google callback can award Coins, up to five credits per account per UTC day.

Run `node --test .agents/test-rewarded.cjs` for signature checks. Set `DOMINO_TEST_MONGO_PORT` to a disposable loopback MongoDB port to include HTTP and wallet integration tests. The test creates and drops a random test database and uses synthetic signing keys.

## Run locally

Run `PlayDomino.cmd` on Windows from the backend checkout with Node.js installed. It uses the Windows build at `../../PlayDominoSignIn/Domino.exe` and starts the local service if needed. For a source checkout, run `npm install` in the backend and set MONGO_CONN_URL and PORT=3022 in the ignored .env. Start with `npm start`. Open DominoTableScene in Unity 6.6.7 and press Play. Use Shop to preview a hand and board, or FX to watch a finishing move. Review the price before confirming or cancel to keep your balance. Real-money Ruby purchases are disabled on Windows and in the Unity Editor.

## Accounts and shop settings

Register with a display name, email address and password. Verify the email before signing in. Earlier unverified accounts need Resend verification. Enter your email first to use either recovery button.

### Email setup

Set DOMINO_PUBLIC_URL to the public HTTPS origin hosting the Domino backend. The local default points to this computer only. Set EMAIL_USER to an authorized sender and configure BREVO_SMTP_SERVER, BREVO_SMTP_LOGIN and BREVO_SMTP_PASSWORD in the ignored .env. DOMINO_MAIL_ENV can reference an existing local dotenv file for those four values. An explicit BREVO_API_KEY in Domino's own environment selects Brevo HTTPS delivery instead. Keep keys out of source control.

Verification links last one hour. Password reset links last 15 minutes. A new request supersedes the earlier link. A successful reset revokes previous sessions. Login still requires verification. Run node test-accounts.cjs to exercise the flows against isolated data with captured mail.

### Playing Choose Home to sign out. Each app launch asks for sign-in again. Guest profiles stay separate from registered accounts. Guest is the path to existing device-based practice games. The last active table, inventory and seat preferences are restored for a registered account on login. Offline mode still uses local preferences.

MongoDB stores settings in the `domino_settings` collection under `_id: "shop"`. The backend inserts `catalog.seed.json` only on first use. Edit the document to change names, enabled flags, prices, currencies, practice bot names, roundReward and winBonus. Reopen the shop to refresh. A purchase using an old price is rejected. The reward applied at round completion stays with that round.

Theme and effect array positions are stable Unity artwork IDs. Keep their order and length. Hide a listing with enabled=false. Keep the first item in each list free and enabled. Use currency free with price 0, or Coins or Rubies with a positive integer price. Additional artwork and animations require a client update.

Run `node test-accounts.cjs` with port 3021 free. It uses a randomized test database and clears test records. The account provider schema includes Facebook. A future integration needs a Meta app and server-side verification of provider identity before linking it to a signed-in account. No Facebook sign-in endpoint is enabled.

## Daily sign-in

After login, Home shows the seven daily Coin amounts. Select Claim to collect once per UTC day. A missed day restarts the schedule and a completed week cycles back to day one. Guests can browse the schedule. Only signed-in accounts can claim. Change the seven positive integer values in `domino_settings.shop` under `dailyCoins` to adjust future rewards. The inventory stores the last claim day and cumulative daily Coins separately from match earnings.

## Initial balances and prices

The default reward is 5 Coins per finished practice or live Cutthroat round plus 20 for winning the round. With wins alone, clothing takes 3–4 rounds per piece (75 or 100 Coins). Gold Spark and Voltage Arc take 10 and 16 wins (250 and 400 Coins), and Voltage takes 20 (500 Coins). Mango, Jade, Coral, Mahogany and Obsidian cost 200, 350, 500, 750 and 1,100 Coins. Free items, Ruby prices and pack amounts stay the same.

On first catalog access the backend upgrades unversioned and version 1 settings to `coinEconomyVersion: 2`. It updates the old 10/15 reward pair together and changes matching default Coin prices only. Custom prices, renamed listings, earned balances, ownership and spending carry over. Set the version to 2 before rollout to keep a complete legacy price list unchanged. To test on a disposable loopback MongoDB server, set `DOMINO_TEST_MONGO_PORT` and run `node --test .agents/test-economy.cjs`.

## Mobile setup before testing

1. Create a consumable with ID `domino_rubies_60` in each store. Configure its localized pricing and availability. Set matching Android and iOS application identifiers in Unity Player Settings. The pack grants 60 Rubies.
2. Host the server behind HTTPS with WebSocket upgrade support. Set the ApiClient baseUrl in DominoTableScene to that HTTPS origin. Keep the local HTTP server on loopback behind a reverse proxy. Disable debug routes and protect the service before any public release.
3. Set DOMINO_STORE_MODE=sandbox for testing. Leave this variable unset to disable checkout. Use a separate sandbox database. For Google Play, set GOOGLE_PLAY_PACKAGE and GOOGLE_APPLICATION_CREDENTIALS (path to a server-only service account key with Play Developer API access). For Apple, set APPLE_BUNDLE_ID and APPLE_ROOT_CERTS (semicolon-separated paths to trusted Apple root certificates in DER format). Production verification also requires the numeric APPLE_APP_ID. Keep all private keys outside both repositories and builds.
4. Use a Play license tester and Apple sandbox account on physical devices. Check that one purchase adds 60 Rubies, a duplicate callback adds none, and a canceled or pending purchase adds none. Interrupt connectivity after verification and check recovery on relaunch. Verify each cosmetic stays unlocked after relaunch. Confirm a purchase only after the server acknowledges delivery.
5. Before production, replace the installation-specific identity with recoverable authenticated accounts and secure token storage. Currently reinstalling or clearing app data can lose access. Implement refund and revocation handling and reconciliation. Do not enable production transactions until these steps and real store tests are complete.

The backend uses Google Play purchase-token validation and Apple signed transaction verification. Configure `DOMINO_STORE_MODE=production` only on a separately provisioned production service.

## Tests

`node test-rubies.cjs` uses the running local backend and creates a synthetic practice game and inventory in its configured database. It checks rewards, currency separation, duplicate spending, and ownership. It never performs store purchases.
