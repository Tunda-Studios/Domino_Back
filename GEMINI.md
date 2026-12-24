# Backend agent guidance

## Working in this repository

- Start with `.agents/project-index.md` and search the relevant folder map under `.agents/code-map/` for the symbol or route. Check current source before editing. Update affected map entries when symbols move or change.
- Read the relevant sections of `.agents/rules/project-guidelines.md` and `.agents/rules/project-structure.md`. Paths in this guide are relative to the repository root.
- Keep plans short and searches focused. Reuse existing findings and avoid unrelated scans, refactors, dependency changes and formatting churn.
- Do not run or validate your own tasks directly; delegate execution and verification to another agent (subagent/worker). Give each task a generous retry budget: allow up to 5 attempts on the initial approach, and if it keeps failing, pivot to a different out-of-the-box idea (up to 8 total attempts across distinct approaches) before returning to the user with what was tried and why it remains blocked.
- Trace the affected workflow from the triggering action through callbacks, API contracts, persistence and error handling. Check the other repository when changing a shared field or endpoint.
- Give each module one clear responsibility. Preserve public interfaces and follow the existing directory layout. Ask before destructive database or infrastructure changes.
- Run targeted checks and `git diff --check`. Report changed files, checks, results and any limitations. Distinguish existing failures from new ones.
- Keep the agent entry files in sync when changing shared instructions. They are AGENTS.md, CLAUDE.md, GEMINI.md, antigravity.md and .github/copilot-instructions.md.
- Consult `.agents/rules/backend_architecture.md` for service boundaries and persistence.

## Domino backend

Run the Express service with `npm start` from the repository root. Read `config.js` and the local setup in `COSMETICS.md` before choosing a port. Keep MongoDB configuration and mail credentials outside Git. Use synthetic accounts and isolated test data.

For rule changes, verify legal and illegal moves, passes, repeated submissions, deadlines, and reconnects. Keep live rooms free of practice bots. For wallet changes, verify server pricing, ownership and duplicate requests.

Any finisher that shows skin, hands, or a winning character in Unity must use the winner's saved custom character look and skin tone rather than a random or hardcoded skin tone; keep `players[].character` exposed in room views.

## Deployment

Keep the five entry files and `.agents/` tracked on main. For a source bundle, run `git archive --format=zip --output=../Domino_Back-deploy.zip HEAD`. Deploy the resulting archive or a verified build artifact. A full Git checkout contains the agent files. Keep the deployment exclusions synchronized when adding an entry point.
