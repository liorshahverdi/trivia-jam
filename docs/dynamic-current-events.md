# Local Current Events newsroom

News gathering, model inference, checks and publication run on a machine you control, not on GitHub Pages or Render. No hosted AI account, news API key or GitHub Actions model secrets are required. You still need internet access for public RSS feeds, npm and Git, and normal Git push permission for automatic publication.

## Configure a provider

Use a dedicated clone of a repository you trust, Node 22, npm, Git and Linux `flock`. Run `npm ci` and `npm run build -w packages/shared`. Keep provider settings outside Git. Use **one** of:

```bash
# A running loopback HTTP server with a chat-completions-compatible API.
export NEWS_BASE_URL=http://127.0.0.1:8080/v1
export NEWS_MODEL=your-installed-model-id
export NEWS_MAX_CALLS=17
```

```bash
# Or an executable adapter for a local CLI, authenticated server or managed GPU.
export NEWS_MODEL_COMMAND=/absolute/path/to/your-adapter
export NEWS_MODEL=your-installed-model-id
export NEWS_MAX_CALLS=17
```

HTTP appends `/chat/completions` and requests `messages`, `model`, `max_tokens` and JSON object format. Only loopback HTTP is accepted; redirects are disabled. For network isolation or servers needing local authentication, use the adapter. It receives one JSON object `{model,messages:[{role:"system",content:...},{role:"user",content:...}]}` on stdin, with no arguments. Write just the response JSON object to stdout. Exit nonzero on unavailable hardware or an inference error. Do not put secrets in arguments. The adapter should disable tools, shared session history, automatic model switching and cloud fallbacks. The worker itself never starts or stops other model servers. Local resource arbitration is the adapter's responsibility.

## Operation

- `npm run newsroom -- scan` updates `.newsroom/history.json` and `report.json` without inference.
- `npm run newsroom -- draft` writes only private editorial results under `.newsroom/`. `current-events.json` there contains new candidates only; never copy it over the live pack. `editorial-log.json` shows decisions, exclusions and call counts; `evidence.json` records supporting URLs.
- `npm run newsroom -- stage` also merges safe additions into `packages/shared/src/questions/current-events.json`. This directly edits that file. Prefer the isolated cron wrapper below.
- `npm run test:newsroom` runs offline fixtures.

The desk searches a seven-day RSS index. Before assignment, repeated terms in multiple reports and both lead headlines group related angles of an event. The desk retains the highest-ranked representative without pooling their evidence or crediting extra outlets. An assignment agent chooses major public developments across beats; a reporting agent selects coverage for the same event. Every story needs two audience segments, two mainstream outlets and a reach score of at least 68/100. Three mainstream outlets allow a prominent story with two independent origins. Otherwise it needs three origins plus four outlets across three segments, or five outlets across two segments. The score weights independent origins (30), mainstream outlets (30), audience segments (15), outlets (15), sustained coverage (5) and recency (5). Neutral political and non-graphic international developments are eligible; avoid partisan framing and human tragedies. Matching credits, copy and bylines are heuristics, not proof of independence. A writer asks about the central headline. A blind reviewer must solve it and cite exact passages from two independent sources. A separate audience editor scores every new and cached question. Recognition of the story (0–4) is separate from the answer's headline relevance (0–4) and distractor quality (0–2). Passing requires 8/10, at least 2 for recognition, 3 for centrality, 2 for fair options and a separate mandatory two-passage corroboration check. Up to three corroborated borderline candidates per run may receive one targeted audience rewrite each, subject to remaining budget. Rewrites need a new blind solve and citations, fresh audience scores and final selection. A failed corroboration check cannot be rewritten into a pass. The editorial log includes diversity counts and per-draft ratings. Equivalent wording is allowed if the meaning is unchanged; the quoted evidence must still match the source text. The final editor checks the answer and explanation. These calls use the same local model and excerpts, not independent human fact checks. Set `NEWS_MAX_CALLS` from 6 to 60; the default 17 budgets four full investigations plus assignment, audience and final review, with two calls left for corrections. Model requests time out after five minutes each. Budgets of 24 or more reserve five calls for audience revisions. One malformed assignment may be retried. The researcher suggests exact answer phrases; only phrases present in the selected reports are forwarded. A correctable format, source or option failure can get one rewrite if the budget still covers blind verification and the final editor. Editorial vetoes are never retried. Reviewers can cite indexed passages rather than retyping quotes. Rolling items are discarded if their cited text disappears.

## Schedule and publish

Keep a **single publisher** for the target branch. Disable old schedules on any other machines. `refresh-current-events-local.sh` now exits without changes unless `TRIVIA_JAM_LEGACY_PUBLISH=1` is explicitly set; do not opt in alongside the new worker. The previous hosted drafting workflow is removed. Nothing runs automatically just because this code is cloned.

Create a private launcher that exports the settings above, sets a cron-compatible PATH, changes to the dedicated clone, and runs `bash scripts/newsroom-cron.sh`. The wrapper fetches `origin/main` by default (`NEWS_BRANCH` overrides `main`), uses a detached temporary worktree, and never switches or resets your checkout. Set `NEWS_EXPECT_REV` to the full reviewed commit ID to abort on unexpected upstream changes before running branch code. Only trusted branches should run: cron executes the branch's npm scripts as your user. Keep the dedicated clone up to date for changes to the wrapper itself.

Run with `NEWS_PUBLISH=0` first (the default). A nonempty eligible update must pass the full build and tests before the wrapper writes `.newsroom/tested-pack.json`. An empty or vetoed batch is not proof of publication readiness. Set `NEWS_PUBLISH=1` only after validating this dry run and your Git remote. The Git identity must have noninteractive write access. For example, using a scheduler that supports `CRON_TZ`:

```cron
CRON_TZ=UTC
17 */6 * * * /absolute/path/to/private-launcher >> /absolute/path/to/newsroom.log 2>&1
```

Runs are serialized. Rolling history and unpublished candidates persist under `.newsroom/`; do not commit those files. New questions pass the existing subject, option, source, answer rotation, deduplication and blocklist checks. The merge retains unexpired non-blocked questions, excludes reused source URLs, and requires at least 20 total playable questions (the same floor as committed-pack CI). If no safe additions are available, nothing is committed. Expired items are removed with the next accepted update; the server independently excludes expired questions. New entries expire 21 days after their source publication. A first edition can accumulate up to 40 reviewed candidates across multiple runs within the seven-day event window.

Only the question JSON is committed. A normal non-force Git push triggers existing CI, Pages and Render deployment on main; Render serves the pack copied into shared build output. Concurrent branch movement fails the push instead of overriding someone else's work. Review local logs and Git history for failures. To roll back, disable cron and revert the question commit. No API key is needed for deployment by the worker.

## Verification and alerts

The publishing wrapper sets `NEWS_CHECK_STAGED_PACK=1` for the test suite. The extra Socket.IO check compares the staged JSON with the loaded pack, requires at least 20 playable questions, joins a player and starts a Current Events-only game. A player must actually receive a question without the answer key. Normal CI can still run when the historical bank is empty or expired.

The wrapper records `.newsroom/status.json` after a worktree run: outcome, last discovery, inference and successful Git push, busy counts, failures and editorial totals. Adapter exit 75 means busy; no fallback is attempted. `lastPublication` means Git accepted the push, not that Render loaded it. Inspect the private editorial log for individual rejections and targeted corrections. Failures before worktree setup are visible only in the launcher's logs.

`GET /health/current-events` returns only `playable`, `expiringWithinThreeDays` and `packVersion` (a SHA-256 fingerprint of the loaded JSON). It applies the same exclusions as the game. To verify a deployment from a clean checkout of the intended main revision:

```bash
NEWS_SERVER_URL=https://your-game-server.example node packages/newsroom/monitor.mjs verify
```

The **Current Events freshness** workflow independently checks main's CI/Pages run and the live server every six hours at 02:47, 08:47, 14:47 and 20:47 UTC. Run it manually after the initial deployment. It fails if the deployed fingerprint differs, fewer than three playable questions will remain in three days, or nothing was generated in 72 hours. Enable GitHub Actions failure notifications for the scheduled workflow; this check still runs if the local worker is offline. It is not a prerequisite of the deployment it observes. Forks must set the `NEWS_SERVER_URL` repository variable to opt in.

## Reports and moderation

`packages/shared/src/question-blocklist.json` records permanent exclusions. Players and hosts can report a question during reveal. Reports appear as `[question-flag]` lines and in `GET /flags`. Two distinct reporters suppress the question on that server process until restart. For permanent removal, add the ID with a reason to the blocklist. Removing an item from a JSON file alone is not a permanent block.
