# Project guidelines

- Validate room membership, turn, revision and deadline before applying a move. Preserve private hand filtering in every response.
- Keep purchase validation and balances on the server. Award Coins for gameplay. Grant Rubies only for verified store purchases. Keep claim and receipt handling idempotent.
- Use `node --check` for changed JavaScript. Review database targets before tests. `node test-live.cjs` exercises four seats. The practice and Ruby scripts need a local server and create test data.
- For account changes, check registration, verification, session expiry and password reset with captured mail when those routes are present. Never send mail to real players as part of an automated suite.
