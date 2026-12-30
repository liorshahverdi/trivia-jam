# Dynamic Current Events Questions

Trivia Jam treats `current-events` differently from evergreen trivia categories.

## Scheduled editorial desk (opt-in, review only)

`.github/workflows/newsroom.yml` runs every six hours on the default branch. It needs only read access. By default it scans public RSS and produces a coverage report without model calls. It does not change the game, replace the existing local job, push commits or deploy. Do not run both as publishing pipelines: the existing local refresh can replace reviewed content on a later run.

1. After merging, run `gh secret set NEWS_API_KEY` from this repo and enter the OpenAI key at the private prompt. No key goes in Git, build output or the client.
2. Run `gh workflow run newsroom.yml -f draft=true` for a single trial. The configured model is `6.2-sol` and the cap is 17 completions per run. The workflow checks model access first and stops on failure, without falling back. The model must support Chat Completions, JSON object responses and `max_completion_tokens`. If needed, set repository variables `NEWS_MODEL` and `NEWS_MAX_CALLS` (5–60). The metadata check is not a completion. Each run uses up to two desk calls plus three calls per new story; at 17 that is five new stories per run. This limits requests, **not dollars**. Set billing limits with the provider.
3. Inspect the `editorial-review` artifact. Only after a successful trial, enable recurring drafting with `gh variable set NEWS_SCHEDULE_DRAFTS --body true`. Set it to `false` to return to scan-only. At four runs per day, the default maximum is 68 completions/day. Feed history and the rolling shortlist are cached on a best-effort basis for reuse; the artifacts expire after seven days.

The assignment editor chooses major broadly covered developments and submits search terms. The reporting agent selects matching reports from a rolling seven-day RSS index (not unrestricted web browsing). A candidate needs five outlets, three estimated reporting origins, two mainstream publishers, two audience segments and a coverage score of 70. Repeated bylines, wire credits and copy similarity are estimates, not proof of independence. A writer tests the headline rather than a side detail, leaving any humor to the reveal. A separate blind call solves the question and must provide exact excerpts from two reporting origins. The final editor checks the explanation, eliminates duplicates and chooses up to 15 stories. These are separate calls to one model, not independent human fact checks. Treat the evidence as review material, not a guarantee of accuracy.

The resulting questions pass through `refreshCurrentEventsJson` with an in-memory writer, retaining the existing subject restrictions, option-quality and source-support checks, ranking, rotation and expiry. The desk also checks the blocklist before export. Nothing is padded with fixtures. If nothing passes, the artifact has no question pack. Local commands: `npm run newsroom -- scan`, `npm run test:newsroom`, or `npm run newsroom -- draft` with `NEWS_BASE_URL=https://api.openai.com/v1`, `NEWS_API_KEY`, `NEWS_MODEL` and `NEWS_MAX_CALLS` in the environment. Local outputs live under ignored `.newsroom/`.

**Playtest and release:** `current-events.json` is a proposed standalone pack of up to 15 questions, not an automatic replacement for the live inventory. In a disposable worktree, run `npm ci && npm run build -w packages/shared`, copy the artifact's `current-events.json` to `packages/shared/dist/questions/current-events.json`, then `npm run dev` and select Current Events. Rebuilding shared restores the committed pack. Review `evidence.json` and `editorial-log.json` before deciding whether to promote the pack through a normal reviewed Git change to `packages/shared/src/questions/current-events.json`. The artifact also includes `report.json` for coverage diagnostics. Do not commit raw RSS history or evidence excerpts.

## GitHub Pages behavior

GitHub Pages cannot run a Node crawler, database, local LLM, or secret-backed generation at request time. For a zero-cost static demo, the refresh happens on an always-on local machine and pushes an updated static question pack to GitHub.

Local refresh flow:

1. Pull latest `main`.
2. Fetch recent articles from free public RSS feeds.
3. Generate candidate questions with local Ollama.
4. Validate, dedupe, and expire generated questions deterministically.
5. Write accepted questions into `packages/shared/src/questions/current-events.json`.
6. Commit and push the changed JSON file.
7. The existing GitHub Pages deploy workflow rebuilds the static site from the push.

## Local always-on refresh

Run this on the always-on machine:

```bash
scripts/refresh-current-events-local.sh
```

The script checks that Ollama and the selected model are installed, pulls the latest repo state, refreshes questions, runs the tools tests, builds the static client, commits changed questions, and pushes to `main`.

Default local wrapper model:

```text
qwen2.5:0.5b
```

The always-on refresh machine uses this smaller default because `qwen2.5-coder:3b` can fail to load under normal memory pressure on the 8GB host. Override it with:

```bash
CURRENT_EVENTS_OLLAMA_MODEL=qwen2.5:7b scripts/refresh-current-events-local.sh
```

Useful optional environment variables:

- `TRIVIA_JAM_REPO_DIR`: repo path. Defaults to `/home/lior/projects/trivia-jam`.
- `TRIVIA_JAM_BRANCH`: branch to refresh/push. Defaults to `main`.
- `TRIVIA_JAM_REMOTE`: git remote. Defaults to `origin`.
- `CURRENT_EVENTS_OLLAMA_MODEL`: Ollama model for the local wrapper. Defaults to `qwen2.5:0.5b`.
- `CURRENT_EVENTS_ARTICLE_LIMIT`: max articles sent to Ollama per run. Defaults to `4`.
- `OLLAMA_HOST`: Ollama host URL. Defaults to `http://localhost:11434`.

## Static refresh command

The lower-level tool command is:

```bash
npm run refresh-current-events -w packages/tools
```

By default it uses:

- free RSS feeds for article input:
  - NPR News
  - BBC World
  - PBS NewsHour
  - NASA Breaking News
  - ScienceDaily Top News
  - Space.com
  - Smithsonian Smart News
  - The Verge
  - Ars Technica
  - Hacker News
- Hermes one-shot generation by default (`CURRENT_EVENTS_GENERATOR=hermes`), with local Ollama as an opt-in fallback (`CURRENT_EVENTS_GENERATOR=ollama`)
- no NewsAPI key
- no OpenAI key

## Server runtime behavior

The server never generates questions. It serves only the committed JSON packs, which the shared package build copies into `packages/shared/dist/questions/` (loaded via `@trivia-jam/shared/questions`). Render redeploys when a refreshed `current-events.json` lands on `main` and CI passes.

## Freshness rules

- Generated candidates older than 45 days are rejected.
- Accepted questions expire 21 days after the article `publishedAt` date.
- Expired questions are pruned during refresh and excluded by the server's question picker at serve time, so a stalled refresh job can't serve stale "current" events. If every Current Events question has expired, a Current-Events-only game will not start and the host is told to add another category.
- Legacy static Current Events fallback questions are removed once fresh generated questions exist, so multi-year-old “current events” do not stay in rotation.

## Validation rules

Generated Current Events questions are accepted only when they have:

- category exactly `current-events`
- `easy`, `medium`, or `hard` difficulty
- an id starting with `current-events-dynamic-`
- a real question string
- exactly four unique non-empty options
- a valid `correctIndex`
- a valid HTTP(S) `sourceUrl`
- a recent, non-future `publishedAt` timestamp
- options that don't give the answer away:
  - no mix of numeric and text options
  - numeric options share a unit (`55,000 people / 470% / 4 seats` is rejected)
  - the correct answer is not far longer than every distractor
  - the question text does not contain the correct answer

When more candidates pass validation than there is room for, they are ranked by option-length balance and the best are kept, rather than the first ones generated.

This keeps generated content out of live games unless it passes deterministic checks first.

## Blocklist and player reports

- `packages/shared/src/question-blocklist.json` lists question ids (any category) that must never be served, each with a `reason`. The server picker skips them, and the refresh job drops them from `current-events.json`.
- Players and hosts can tap **🚩 Report a problem with this question** on the reveal screen. Reports are logged as `[question-flag] {...}` lines and listed at `GET /flags` on the server. A question reported by two different players is skipped by that server process until restart.
- To make a report permanent, copy the id from `/flags` into `question-blocklist.json` with a reason and push. CI runs before deploy.
