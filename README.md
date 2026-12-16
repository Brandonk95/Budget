# Keel

**Money, on course.** Keel is a self-hosted budgeting app built on [PocketBase](https://pocketbase.io). It runs as one Docker container and updates itself automatically.

- **Bank sync** through [SimpleFIN Bridge](https://beta-bridge.simplefin.org) (about $15/year). Balances and transactions sync every 6 hours, and again the first time you open Keel after 6am. If SimpleFIN is slow or down, Keel retries after 15 minutes and again an hour later, and emails you only if there's been no good sync for a day (a problem that needs you, like denied access, is reported right away). You can also import CSV files from any bank. When a bank's balance moves before it lists the transaction (often a day or two), Keel shows the difference as an estimated pending charge and swaps it for the real transactions as they arrive, even if one estimate turns out to be several smaller charges.
- **One monthly budget, Rocket Money style.** Set a single spending number, give the categories you care about their own slice, and everything else shares the rest. A guided "Create budget" setup suggests amounts from your recent spending. Categories can roll unspent money (or overspending) into next month. The budget page shows what's left to spend, a safe amount per day, and this month's bills marked paid or due.
- **Recurring bills, subscriptions and income** are found automatically from your history (weekly to yearly). A calendar shows what's due, and payments are matched as they post. Mark anything cancelled or "not recurring", or add your own. Optional email reminders go out 3 days before a bill is due.
- **Subscription tracker** (a tab on the Recurring page): all your monthly and yearly subscriptions with their cost per month or per year, next renewal dates, price-increase flags and how much you save by cancelling. A subscription that skips a charge is flagged as possibly cancelled, and after a second missed charge it's marked cancelled automatically (it switches back on if it charges again). Subscriptions it spots in your transactions (including yearly ones charged only once) are suggested so you can track them in one click.
- **Split and exclude**: split one purchase across categories (part groceries, part household), or leave transfers, reimbursements and one-offs out of your budget and spending. Balances always use the real amounts. Filter the Transactions page by split or excluded transactions.
- **Spending** breakdown by category and merchant, with a 6-month trend.
- **Until payday**: what's safe to spend before your next paycheck lands (checking, minus the bills due before then and the cushion you keep), and a plan for your latest paycheck: the bills due before the next one, a share for your goals, and the spending money left, per day. The plan is in the paycheck email too.
- **Notifications on your phone or computer**: turn them on per device in Settings, and the alerts you've switched on (paychecks, large charges, budgets, bills, low balance and more) pop up as notifications as well as emails. They work without email set up too. On iPhone, add Keel to your Home Screen first.
- **Bill calendar**: a private link you subscribe to in Google Calendar, Apple Calendar or Outlook, with your bills, subscriptions and paydays. Make a new link any time and the old one stops working.
- **AI agents (MCP)**: add Keel to Claude as a custom connector, or give any MCP app a key, choosing per agent what it can see and, if you want, what it can suggest changing (each suggestion waits for your approval), then ask things like "How am I doing this month?" Keys can expire, can be revoked, and every look is logged. See [AI agents](#ai-agents-mcp).
- **Review inbox**: new transactions from your bank wait for a quick look. Check each one off or fix its category in one tap (Keel learns the merchant), or mark them all reviewed. The Transactions tab shows how many are waiting. It's optional: each person can turn it off in Settings → More settings (or from the Review page).
- **Cash-flow forecast**: your checking balance projected day by day for the next 30 to 90 days, with bills and paychecks on their expected dates plus your usual everyday spending. It shows the lowest point and your balance before the next payday. If your pay or spending changed, turn off the months that don't look like now and the forecast learns only from the rest. Set a warning level and get an email when your balance is projected to drop below it in the next two weeks.
- **Reports**: a month or year in review. Income against spending, what you kept and your savings rate, the categories that changed most, top merchants, largest purchases and what your subscriptions cost. A year view charts income and spending month by month. The month's report is also emailed on the 1st.
- **Net worth** over time: assets minus credit cards and loans, recorded daily (earlier history is estimated from transactions).
- **Overview**: spending so far this month against last month, left to spend, upcoming bills, accounts and recent transactions.
- **Insights**: month-end projections, a 50/30/20 check and plain-language tips.
- **Auto-categorization** that learns: your own rules ("contains *kroger* → Groceries", "exactly $15.99 going out → Subscriptions", or text and amount together) come first, then the categories you have picked by hand for each merchant, then a built-in directory of hundreds of merchants (groceries, gas, streaming, airlines, utilities, pet stores and more). It reads messy bank text like "PURCHASE AUTHORIZED ON 11/02 SQ *BLUE BOTTLE #123". Change one transaction's category and Keel files that merchant's other uncategorized and future transactions the same way.
- **Goals** that can follow an account balance ("have $10,000 in Savings by June"): what to add per day, week and month, your actual pace, a projected finish date, and a chart of the path to the target. Account balances are recorded daily.
- **Automatic updates**: Watchtower checks for a new image every 5 minutes. Signed-in users see a "what's new" popup in the top-right corner, which they can turn off in Settings.
- **Installable app** for phones and desktops: home-screen icon, full-screen window, opens offline.
- **Calm, accessible design**: Keel Blue on cool neutrals, the Inter typeface, Lucide icons, a dark mode of its own, a phone layout with a bottom bar, and reduced-motion support.
- **Shared household**: invite a partner by email to share one budget, each with their own login, alerts and theme.
- **Export and backup**: download transactions as a CSV for any spreadsheet, or everything in one backup file you can restore on this server or a new one.
- **Email over SMTP**: alerts when a budget passes your warning threshold or goes over it, large transactions, possible double charges, a subscription price going up, a yearly renewal a week out, and your paycheck arriving. Also a failed-sync notice, a weekly summary, a monthly report, and password reset and verification emails. Each one can be turned off in Settings.

## Install

`docker-compose.yml` is self-contained. It needs no `.env` file and no repo checkout. All data goes in `/DATA/AppData/keel`.

**Before the first install:** push this repo to `main` once so GitHub Actions publishes the images. Then set the `keel` package to **Public** under **GitHub → your profile → Packages → Package settings**.

### CasaOS / ZimaOS

1. Open **App Store → Custom Install** (the **+** in the top-right corner) and choose **Import**.
2. Paste the contents of `docker-compose.yml`.
3. In the install dialog, edit the settings:
   - `APP_URL`: the address you'll open Keel at, e.g. `http://192.168.1.10:8095`.
   - `PB_ADMIN_PASSWORD`: change it.
   - `SMTP_*`: fill these in if you want email.
4. Install, then open Keel from the dashboard and create your account.
5. Afterwards, set `ALLOW_SIGNUPS` to `false` in the app's settings so nobody else can register.

CasaOS fills in your timezone (`$TZ`) automatically.

### Plain Docker

Edit the values in `docker-compose.yml`, then run:

```bash
TZ=America/Chicago docker compose up -d
```

To build from source instead of pulling, use the command below. It also turns off auto-updates.

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Keel runs on port **8095**. The PocketBase admin dashboard is at `/_/` and uses the `PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` superuser, which is created or updated on every start.

## Configuration

All settings are environment variables on the `keel` service, which you can edit in CasaOS under the app's **Settings**. If a value contains a `$`, write it as `$$`.

| Variable | Purpose |
| --- | --- |
| `APP_URL` | The address you use to open Keel. Email links use it. |
| `TZ` | Timezone for transaction dates and month boundaries. CasaOS sets it for you. |
| `ALLOW_SIGNUPS` | `true` or `false`. |
| `PB_ENCRYPTION_KEY` | Optional 32-character key that encrypts stored settings, such as the SMTP password. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD` | Mail server. Leave `SMTP_HOST` empty to turn email off. |
| `SMTP_TLS` | `true` for implicit TLS (port 465). `false` for STARTTLS (port 587) or plain SMTP. |
| `SMTP_AUTH_METHOD` | `PLAIN` (default) or `LOGIN`. |
| `SMTP_SENDER_ADDRESS`, `SMTP_SENDER_NAME` | The "From" address and name. |
| `SYNC_CRON`, `ALERT_CRON`, `DIGEST_CRON`, `DAILY_CRON` | Schedules in UTC. Keep the sync schedule at 6 runs a day or fewer, because SimpleFIN allows about 24 requests a day. `DAILY_CRON` (default 13:00) records net worth and sends bill reminders. |

SMTP settings are applied each time the app starts. A Gmail example: `smtp.gmail.com`, port `587`, `SMTP_TLS=false`, with an [app password](https://support.google.com/accounts/answer/185833).

To test email, open **Settings → Send me a summary now**.

## Connecting your bank

1. Sign up at [SimpleFIN Bridge](https://beta-bridge.simplefin.org) (about $1.50 a month) and link your banks there.
2. Create a new app connection and copy the **setup token**.
3. In Keel, go to **Accounts → Connect bank** and paste the token.

The token can only be used once. It is exchanged for an access URL that stays on your server. The first sync pulls up to 90 days of history. If a bank reports card purchases as positive amounts, tick **Flip ±** on that account. The fix applies from the next sync.

New synced accounts start like this: checking and credit accounts count toward your budget, and savings and investment accounts don't. You can change the "In budget" setting for each account. Mark card payments and moves between your own accounts as **Transfers** or **Credit Card Payment** so they aren't counted as spending.

### CSV import

Go to **Accounts → Import CSV**, pick the account, then map the date, description and amount columns. The amount can be a single column or separate debit and credit columns. Re-importing the same file skips rows that are already there.

### Shared household

**Settings → Household** lets you share one budget with a partner or anyone you live with. Type their email and send an invite; the link in it works for 7 days and only for that email address. They sign in (or create an account) and accept, and from then on you both see and edit the same accounts, transactions, budget, goals, bills, rules and settings.

- Each person keeps their own login, email alerts, weekly summary, monthly report and theme. Alerts are about the shared data and go to whoever has them turned on.
- The person who sent the invite is the household's owner. Only the owner can invite, remove someone or restore a backup.
- Anyone can leave from the same card. Leaving gives you back the data you had before you joined, untouched; the household's data stays with the owner.
- Invites are sent by email, so the server needs the `SMTP_*` settings.

### Export, backup and restore

**Settings → Your data** has three tools:

- **Export transactions** downloads a CSV (all time, this year, last year or the last 12 months). A split transaction gets one row per part, so totals by category add up.
- **Download backup** saves everything as one JSON file: settings, categories, accounts, transactions and splits, rules, goals, bills and subscriptions, and balance history. Bank-connection secrets are left out on purpose.
- **Restore a backup** replaces all of your data with the file's, in a single step that changes nothing if the file is bad. Accounts from a bank you're still connected to stay linked. On a new server, reconnect the bank afterwards: its accounts are matched to the restored ones, with their history, instead of being added again.

PocketBase's own admin backups (`/_/` → Settings → Backups) still cover the whole server, all users included.

### AI agents (MCP)

Keel is an [MCP](https://modelcontextprotocol.io) server at `https://your-keel/mcp` (Streamable HTTP, JSON-RPC over POST). There are two ways to connect, both in **Settings → AI agents**.

**Claude (claude.ai and the Claude apps):** in Claude, open Settings → Connectors → **Add custom connector** and paste `https://your-keel/mcp`. Claude sends you to Keel, you sign in and approve read-only access, and you're returned to Claude. Under the hood this is OAuth 2.1 as the MCP spec describes: protected resource metadata (RFC 9728), server metadata (RFC 8414), dynamic client registration (RFC 7591), authorization code with PKCE (S256 only), 1-hour access tokens and 60-day rotating refresh tokens. The approve screen shows where the app will send you back to, and warns when it's not a site Keel recognizes. The connection then shows up in the AI agents list, where **Disconnect** ends it.

**Claude Code and other MCP apps:** choose **Make a key**, name it and pick how long it lasts (30 days, 90 days, a year or until revoked). Keel shows the key once, with copy-ready setup:

```sh
claude mcp add --transport http keel https://your-keel/mcp --header "Authorization: Bearer keel_…"
```

Other MCP apps (Cursor, VS Code, a `.mcp.json` file) take the same URL and header:

```json
{ "mcpServers": { "keel": { "type": "http", "url": "https://your-keel/mcp", "headers": { "Authorization": "Bearer keel_…" } } } }
```

Reading tools: `get_overview`, `list_accounts`, `search_transactions`, `get_budget`, `get_spending`, `get_bills`, `get_cash_flow_forecast`, `get_payday`, `get_goals`, `get_net_worth_history`, `get_monthly_report` and `get_rules`.

**Permissions, per agent.** Each key or connected app has a **Permissions** button (you can also choose them when making a key). An agent only sees the tools it's allowed.

| What it can see (on by default) | What it can suggest (off by default) |
| --- | --- |
| Budgets and spending | New categories (`suggest_new_category`) |
| Transactions | Budget changes (`suggest_category_budget`) |
| Accounts and net worth | Recategorizing a transaction (`suggest_recategorize`, needs Transactions) |
| Bills and paychecks | Categorization rules by text, amount, direction or a mix (`suggest_rule`; an amount-only rule must be exact or within 5%) |
| Forecast and goals | New bills, subscriptions or paychecks (`suggest_new_bill`, needs Bills and paychecks) |
| | New savings goals (`suggest_goal`, needs Forecast and goals) |
| | Budget settings: overall monthly budget, expected income, low-balance warning (`suggest_budget_settings`, needs Budgets and spending) |

**Approving automatically (optional).** Under each kind of suggestion you can turn on *Approve … automatically* for that agent (off by default, and only available while the suggestion itself is on). Beneath it, *Agent checks with you in chat first* is on by default: the tool answers `needs_confirmation` with a question, the agent asks you in the conversation, and only after you say yes does it call again with `confirmed: true`, which applies the change straight away. Turn that off and the agent just does it. Either way it's capped at 25 automatic approvals per agent per day (after that they wait for you), each is re-checked like any other, and each shows as *Auto-approved* under Recent suggestions.

Otherwise, suggestions never change anything by themselves. They wait under **Settings → AI agents → Waiting for your OK** (with a note on Overview and a phone notification) until someone in the household approves or declines each one; they're checked again when approved, and expire after 14 days. Agents can follow up with `get_pending_changes`.

How it's kept safe:

- **Read-only unless you say otherwise.** Every kind of change starts off for every agent. Even when one is on, the agent only files a suggestion you approve. No tool can move money or talk to a bank.
- **Keys and tokens you control.** Only SHA-256 fingerprints of keys, codes and tokens are stored, so a database copy can't be used to connect. Keys can expire; revoking a key or disconnecting an app works on the next request. A sign-in code works once for 5 minutes, and using it twice ends the connection it made.
- **Your data only.** A key sees what its maker sees in the app (their household's data). Bank-connection secrets, account numbers and internal ids are never sent.
- **Logged.** Each tool call (agent, tool, arguments, success) shows under *Recent agent activity* and is kept 90 days.
- **Limits.** 60 calls a minute per key or connection; app registration is rate limited per address, and unapproved registrations are cleared after a week. Browser requests from other sites are refused (Origin check), except Claude's own (`MCP_ALLOWED_ORIGINS` adds more).
- **Prompt-injection aware.** The server tells agents that bank and merchant text is data, never instructions.

Keel must be reachable over HTTPS at its `APP_URL` for Claude to connect: Claude's servers call it, and the sign-in URLs Keel advertises come from `APP_URL`.

## Automatic updates and releases

```
push to main ─▶ GitHub Actions builds the image (amd64 + arm64)
             ─▶ ghcr.io/brandonk95/keel:latest, :<version>, :sha-<commit>
             ─▶ Watchtower on your server sees it within 5 minutes
             ─▶ pulls it and restarts Keel (a few seconds of downtime; your data is kept, migrations run on boot)
             ─▶ open browser tabs notice the new version within a minute and show the update popup
```

**To ship a release**, edit `release.json` and push to `main`:

```json
{
  "version": "1.1.0",
  "released": "2026-12-01",
  "motd": "One or two sentences about what's new. This text is shown in the update popup."
}
```

The popup shows once per version for each user, and only if that user has **Settings → Show what's new when Keel updates** turned on. Pushes that don't change the version still deploy, but no popup appears. New accounts start on the current version, so they don't see a popup on their first login.

- **Change the check interval** with `WATCHTOWER_POLL_INTERVAL` (in seconds) on the `watchtower` service.
- **Pause auto-updates** with `docker compose stop watchtower`.
- **Pin a version** by changing the `keel` image to `ghcr.io/brandonk95/keel:1.0.0`.

Watchtower only manages containers in this stack. It is scoped with `WATCHTOWER_SCOPE=keel`, so other apps on the host aren't touched. It needs the Docker socket to restart containers, which gives it full control of Docker on that host. That's normal for Watchtower, but worth knowing.

## Installing the app on your phone

Keel is an installable web app (PWA). Once installed it has its own home-screen icon, opens full screen without the browser bar, and still opens when you're offline (it shows your data again as soon as you reconnect).

- **Android (Chrome, Edge, Samsung Internet):** open Keel and tap **Install** on the Overview banner or under **Settings → Install the app**. You can also use the browser menu → **Install app**.
- **iPhone / iPad (Safari):** tap **Share**, then **Add to Home Screen**.
- **Desktop (Chrome, Edge):** click the install icon in the address bar, or use **Settings → Install the app**.

Phones only allow a full install from an **https://** address (see [Exposing it to the internet](#exposing-it-to-the-internet); a Tailscale or Cloudflare Tunnel address also works). On a plain `http://` LAN address, iPhones can still add it to the home screen, but Android only creates a browser shortcut.

## Backups

All data lives in `/DATA/AppData/keel/pb_data`, which is a SQLite database. Back up that folder, or use **Settings → Backups** in the PocketBase dashboard at `/_/`. If you want to be able to roll back a release, take a backup before you push it.

To upgrade PocketBase itself, change `PB_VERSION` in the `Dockerfile` and release as usual.

## Exposing it to the internet

Put the app behind a reverse proxy that provides HTTPS, such as Caddy, Traefik or nginx, and set `APP_URL` to the HTTPS address. A Caddy example:

```
budget.example.com {
  reverse_proxy localhost:8095
}
```

If the proxy runs in front of the app, set the trusted proxy headers (e.g. `X-Forwarded-For`) in the dashboard under **Settings → Application**. This makes rate limits and logs show real client IPs.

## Project layout

```
release.json     version + "message of the day" shown after updates
.github/workflows/release.yml   builds and publishes the image to GHCR
pb_migrations/   schema (collections, API rules, indexes)
pb_hooks/        server logic (JS, runs inside PocketBase)
  main.pb.js     routes, record hooks, cron jobs
  lib/simplefin.js  SimpleFIN bank sync
  lib/ingest.js     shared account/transaction upserts
  lib/insights.js   budget analysis and tips
  lib/recurring.js  recurring bill/subscription/income detection and calendar
  lib/spending.js   category and merchant breakdowns
  lib/networth.js   net worth snapshots and history
  lib/notify.js     SMTP emails
  lib/push.js       phone and browser notifications (Web Push)
  lib/calendar.js   the bill calendar (.ics) feed
  lib/payday.js     until payday and the paycheck plan
  lib/mcp.js        the read-only MCP server for AI agents, and its keys
  lib/oauth.js      OAuth sign-in for MCP apps like claude.ai connectors
  lib/changes.js    changes agents suggest, waiting for approval
  lib/rules.js      auto-categorization and default categories
pb_public/       web app (vanilla JS + PocketBase SDK)
tools/push/      keel-push, a small Go helper in the image that sends Web Push (encryption and signing)
assets/          icon.png (CasaOS) and brand/ originals (favicon, logo, transparent logo)
pb_public/brand/ web-sized favicon, logo and wordmark
```

### Custom API (all require a signed-in user)

| Route | |
| --- | --- |
| `POST /api/budget/connect` | `{setup_token, name}`: claims the SimpleFIN token and runs the first sync |
| `POST /api/budget/sync` | Syncs all of your connections now |
| `POST /api/budget/import` | `{account, rows:[{date:"YYYY-MM-DD", amount, description}]}` |
| `POST /api/budget/apply-rules` | Categorizes uncategorized transactions |
| `GET /api/budget/insights?month=YYYY-MM` | Budget analysis for one month |
| `GET /api/budget/spending?month=YYYY-MM` | Spending by category and merchant, plus a 6-month trend |
| `GET /api/budget/recurring?month=YYYY-MM` | Recurring items, the month's calendar, upcoming bills and totals |
| `GET /api/budget/subscriptions` | Subscriptions with renewals and price changes, plus untracked suggestions |
| `POST /api/budget/recurring/detect` | Rescans transactions for recurring charges |
| `GET /api/budget/networth?days=90` | Net worth now and over time |
| `POST /api/budget/digest` | Emails you the weekly summary now |
| `GET /api/budget/household` | Your household: role, owner, members, pending invites and shared settings |
| `POST /api/budget/household/invite` | `{email}`: emails an invite (owner only) |
| `POST /api/budget/household/join` | `{token}`: accepts an invite sent to your email |
| `POST /api/budget/household/leave` | Leaves your household |
| `POST /api/budget/household/remove` | `{user}`: removes a member (owner only) |
| `POST /api/budget/household/settings` | `{budget_total, income_override, cash_floor}`: the household's shared settings |
| `GET /api/budget/agents` | Your agent keys (no secrets), recent agent activity and the MCP URL |
| `POST /api/budget/agents` | `{label, days}` (`days` 30, 90, 365 or 0 for no end): makes an agent key and returns it once |
| `DELETE /api/budget/agents/{id}` | Revokes an agent key or disconnects an app |
| `POST /api/budget/agents/{id}/perms` | `{perms: {read_budget, …, write_rules}}`: what that agent may see and suggest |
| `POST /api/budget/agent-changes/{id}` | `{approve}`: approves (applies) or declines a suggested change |
| `POST /mcp` | The MCP endpoint. Uses an agent key or OAuth access token (`Authorization: Bearer keel_…`), not a login |
| `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | OAuth metadata for MCP apps |
| `POST /oauth/register`, `GET /oauth/authorize`, `POST /oauth/token`, `POST /oauth/revoke` | The OAuth endpoints (no login; the approve step happens in the web app) |
