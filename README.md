# Budget tracker

Single-user web app that pulls transactions from the Wallet (BudgetBakers) API or an export file, removes duplicates, classifies them and shows each month against a fixed-amount budget. It also holds a meal plan, a grocery list and an investing projection. It detects recurring payments (next due day and price rises), shows a spending calendar and a year story, and opens a command palette with Ctrl/Cmd+K. It forecasts the balance to payday, raises notices, tracks yearly bills, plays a monthly recap and links transactions to core lines. It follows the cash in your pocket, warns at group spending limits, splits pay on payday, previews what-if changes and builds a harbour town, one house for each month. Stack: Node.js, TypeScript, Express, SQLite, Angular. See `docs/SPEC.md`.

[![One month with the app: the bank fills it in, you answer a question, add a pizza, ask before buying, plan on payday and look back](docs/screenshots/demo.webp)](docs/screenshots/demo.mp4)

One month with the app. Click for the sharper video at 60 frames a second.

## Setup

```
pnpm install
cp config/seed-config.example.json config/seed-config.json
```

Create `.env` with `WALLET_API_TOKEN=<your token>`. Edit `config/seed-config.json`; it seeds the database on first run.

## Personalise

Copy `config/seed-config.example.json` to `config/seed-config.json` and edit it. The database is seeded from this file only on first run; afterwards change settings on the Budget screen, or delete `data/budget.db` to reseed (this also deletes imported records and typed actuals).

- `wallet.groups`: the spending groups shown in the app. `Other` collects what nothing else matches.
- `wallet.categoryMap`: Wallet category name to group. A category with no entry falls back to its Wallet parent category's entry, then to `Other`. API categories are stored under the names the export uses.
- `wallet.merchantKeywords`: case-insensitive substring of the record note to group. A keyword wins over the category map; the first match in list order wins, so put specific keywords first.
- `wallet.excludedGroups`: groups that are not spending (transfers, investing) and are left out of spend totals. A keyword for such a group also wins over `Income`.
- `allocation.funGroups`: groups that count against the monthly fun budget. Other groups without a core line count as unplanned spending.
- `coreExpenses`: fixed monthly lines. `source` is `manual` (typed each month) or `wallet:Group` / `wallet:Group+Group` (summed from those groups). Typed values are added on top of Wallet-fed ones.

Keep personal acceptance checks in `*.local.test.ts` and personal notes in `CLAUDE.local.md` and `docs/SPEC.local.md`; all are git-ignored.

Settings holds database currency, theme and hidden amounts. Normal databases default to EUR; demo uses USD. Choose EUR or USD before storing records, accounts or core actuals, which lock currency. Amounts are never converted; existing EUR history stays EUR. Wallet sync, writes and imports support EUR only. Theme and privacy apply immediately and persist in this browser.

## Commands

- `pnpm dev` runs the server and the web app together.
- `pnpm sync` pulls Wallet records, then dedupes and classifies. It mirrors edits and deletions (deletes reconciled over the last 90 days); `pnpm sync -- --full` reconciles all history.
- The server (not demo) fetches from Wallet at startup when the last sync is over an hour old, then hourly; it shares one sync job with manual Fetch. `POST /api/sync` starts or joins a job and returns `202`; `GET /api/sync` reports progress. Each successful sync stores today's account balances in `balance_snapshots` (history starts at first sync).
- Daily backup: at startup and daily the server writes `data/backups/budget-YYYY-MM-DD.db` (`VACUUM INTO`) and keeps the newest 14. Restore: stop the server, copy a backup over `data/budget.db`.
- Add record has an "Also add to Wallet" switch that creates the record in Wallet after a preview. Records created that way can later be deleted in Wallet from Records (confirm); no other Wallet record is ever deleted.
- `pnpm run import <file.xls>` runs the same pipeline from a Wallet export.
- `pnpm test`, `pnpm lint`

## Demo

`pnpm demo` needs no `.env` or Wallet token. It regenerates and runs `data/demo.db`, isolated from `data/budget.db`; sync and "Also add to Wallet" are disabled. It starts at ports 3001 (API) and 4201 (web), choosing the next available localhost port when needed; `pnpm dev` remains unchanged.

The generic dataset covers the latest 18 months relative to the run date and includes duplicates and unclassified records. `pnpm demo:seed` resets it, discarding demo edits and manual records.

The film above is a script: `scripts/tour/story.mjs` holds the scenes and captions, `record.mjs` draws each scene frame by frame from the demo into its own clip, and `join.mjs` edits the clips together. `--stills` gives pictures to judge a change before recording, and `--only=<scene>` redoes one scene.

## Data

Local server listens on localhost only. The database, exports, `.env` and personal config are git-ignored. Hosted credentials use Cloudflare secrets and never enter frontend bundles.

## Private hosting and Android

Optional Cloudflare deployment serves this app from a free HTTPS address, with owner-only Cloudflare Access and a SQLite-backed Durable Object. Install through Android Chrome's menu; viewing and edits require internet. Local mode and demo remain available, without automatic database synchronization. In the hosted app, the Demo mode switch in Settings swaps in made-up data from a separate database, for showing the app to others.

Habits are a daily checklist with optional reminder times, seeded from `habits` in the seed config. Reminders are Web Push and hosted only: Android Chrome receives them; on iOS the app must be added to the Home Screen first. VAPID setup: [cloud/OPERATIONS.md](cloud/OPERATIONS.md).

Run `pnpm cloud:check` for cloud validation. Production frontend builds run in Cloudflare's build pipeline. Deployment, migration, free-tier limits and recovery: [docs/HOSTING.md](docs/HOSTING.md).

## Credits

Built with Claude Code (Anthropic).

Not affiliated with or endorsed by BudgetBakers. "Wallet" and its logo are trademarks of BudgetBakers; this project reads data through their public API and creates a record only when you turn on "Also add to Wallet".
