# ghostfolio_PSR

A personal fork of [Ghostfolio](https://github.com/ghostfolio/ghostfolio). It
runs on a private server that only the tailnet can reach.

## What the fork adds

- **SimpleFIN connector** (`apps/api/src/app/pat/simplefin`): a daily,
  read-only sync from [SimpleFIN Bridge](https://www.simplefin.org) into the
  portfolio of one user. It sets the cash balance of each account, reconciles
  the share count per symbol with BUY and SELL activities, books forward stock
  splits and imports dividends. It runs as a dry run until it is told to
  write. See the header of `simplefin-sync.service.ts` for the details.
- **Market tools for Claude** (`apps/api/src/app/pat/market`): three
  read-only tools of the model context protocol, `lookup-ticker`,
  `get-ticker-profile` and `get-ticker-history`, for any ticker, held or not:
  sectors, countries and top holdings of a fund, and price history with
  return, volatility, drawdown and dividends. They read public market data
  through Ghostfolio's data providers and store nothing.
- **Full API tools for Claude** (`apps/api/src/app/pat/api`): tools of the
  model context protocol which reach every route of the REST API, admin
  included, as the user who granted the access, with a dry run, a backup and
  an audit log for each write, and a paced gather of the market data, one
  symbol at a time. Off unless an access is named in `PAT_API_ACCESS_ALIASES`.
  See below.
- **Fund look-through** (`apps/api/src/app/pat/fund-look-through`): Yahoo
  knows no countries of many ETFs, e.g. those of Dimensional, which leaves
  the regions of the portfolio mostly unknown. Once a month it reads the
  latest N-PORT filing of each held fund at the SEC and writes the countries
  and the 100 largest holdings into the asset profile overrides.
- **Research tab** (`apps/api/src/app/pat/research`,
  `apps/client/src/app/pat`): a tab of the portfolio page, for admins only,
  with a queue of trade tickets which Claude proposes and Pat approves or
  rejects, step-by-step instructions to place an approved ticket at Schwab,
  and a library of the research the tickets cite (decision memos, reports,
  the strategy framework). Nothing in it places an order. See below.
- **Factors tab** (`apps/api/src/app/pat/factors`,
  `apps/client/src/app/pat/factors`): a tab of the portfolio page, for admins
  only, with charts of how Iron Gate, Pat's own money and the total lean on
  the Fama-French factors, which holdings drive the leans, where the risk
  sits and how the guardrails of the strategy framework stand. Each trade
  ticket shows the same numbers before and after its orders. See below.
- **Image build** (`.github/workflows/pat-docker-image.yml`): every push to
  `pat` publishes `ghcr.io/prob32/ghostfolio_psr:pat`. The server only pulls
  the image and never builds it.
- **Updates in the browser** (`apps/client/src/app/pat/pat-app-update.ts`):
  Ghostfolio runs as an offline app, and its service worker kept showing the
  saved version after a deploy until the page was loaded once more. The
  client now asks for a new version when it opens. If one is ready within 30
  seconds and the user has not typed, clicked or scrolled yet, the page
  reloads. Otherwise, e.g. when another tab finds the new version, a snack bar
  offers Reload, so a half-written form is not lost.

## Keeping up with upstream

- `main` mirrors upstream. `pat` is the fork's branch.
- Every upstream release gets its own pull request that merges `main` into
  `pat`, and is reviewed before it is deployed.
- Fork code lives in its own folders (`apps/api/src/app/pat`,
  `apps/client/src/app/pat`, `libs/common/src/lib/pat`) and its own tables
  (`Pat*` in `prisma/schema.prisma`). The only edits to upstream files are the
  import of `PatModule` in `app.module.ts`, the appended models in the schema,
  the fork's tabs and routes spread into `portfolio-page.component.ts`
  and `portfolio-page.routes.ts`, and `providePatAppUpdate()` in the client's
  `main.ts`, each marked `Fork (prob32/ghostfolio_PSR)`, so that merges stay
  small. A new feature of the fork goes into `PatModule`.
- The routes of the fork are part of the route security snapshot
  (`apps/api/src/app/__snapshots__/app.module.spec.ts.snap`). After a merge
  of upstream, regenerate it with `--updateSnapshot` and check that every
  route of the fork still needs `accessAdminControl`.
- The full API tools read the routes from the running application, so a new
  route of upstream is reachable without a change of the fork. The routes
  they refuse are listed in `pat-api-route-catalog.service.spec.ts`; a new
  route of credentials shows there as a failing test after a merge. Add its
  path to `CREDENTIAL_PATH_PREFIXES` or `CREDENTIAL_ROUTES` in
  `pat-api.helper.ts`.

## Configuration of the SimpleFIN connector

| Variable                           | Default                             | Meaning                                                       |
| ---------------------------------- | ----------------------------------- | ------------------------------------------------------------- |
| `SIMPLEFIN_ENABLED`                | `false`                             | Runs the daily sync                                           |
| `SIMPLEFIN_DRY_RUN`                | `true`                              | Records what the sync would do and writes nothing             |
| `SIMPLEFIN_USER_ID`                |                                     | Ghostfolio user who owns the synced accounts                  |
| `SIMPLEFIN_ACCESS_URL_FILE`        | `/run/secrets/simplefin-access-url` | File with the access URL, which holds the credentials         |
| `SIMPLEFIN_ORGANIZATIONS`          | `schwab`                            | Comma-separated organizations whose accounts are synced       |
| `SIMPLEFIN_EXCLUDED_ACCOUNT_NAMES` | `checking`                          | Comma-separated words of account names which are not synced   |
| `SIMPLEFIN_CRON`                   | `20 11 * * *`                       | Time of the daily sync (UTC)                                  |
| `SIMPLEFIN_SYNC_ON_STARTUP`        | `false`                             | Also runs one sync 30 seconds after the start                 |
| `SIMPLEFIN_LOOKBACK_DAYS`          | `7`                                 | Days of transactions fetched before the previous sync         |
| `SIMPLEFIN_MAX_REQUESTS_PER_DAY`   | `6`                                 | Request budget, capped at the 24 a day which SimpleFIN allows |
| `SIMPLEFIN_PLATFORM_NAME`          | `Charles Schwab`                    | Platform of the accounts which the connector creates          |
| `SIMPLEFIN_PLATFORM_URL`           | `https://www.schwab.com`            | URL of that platform                                          |

An empty value counts as unset. To clear a list, for example to sync the
accounts of every organization, set it to a single comma.

An admin can read the status at `GET /api/v1/pat/simplefin/status` and start a
sync at `POST /api/v1/pat/simplefin/sync` (body `{ "dryRun": true }` by default).
The status and the run summaries hold counts, the names of the accounts and
the notices of SimpleFIN, with every digit masked, so never an amount or an
account number.

A run ends as `SUCCEEDED_WITH_WARNINGS` when something needs a look. Per
account the summary then shows one of these fields set, or an `error`:

| Field                   | Meaning                                                                      |
| ----------------------- | ---------------------------------------------------------------------------- |
| `cashHeldBack`          | The holdings are missing or look wrong, so the cash was left as it was       |
| `buysWithoutPrice`      | Shares to add without a price; held back until a trade or cost basis has one |
| `sellsWithoutPrice`     | Shares to remove without a price; held back the same way                     |
| `holdingsUnusable`      | Holdings without a symbol or share count; their value stays in the cash      |
| `splitsNeedingReview`   | Splits the sync cannot book (no symbol, or a reverse split); see below       |
| `suspiciousLiquidation` | Most positions vanished at once; the whole account is held back              |
| `symbolsFailed`         | Symbols Ghostfolio refused to import; tried again on the next sync           |

"Most" means more than half of the held symbols, sold in full in one sync,
in an account which holds 2 symbols or more. A sale which Pat placed with a
trade ticket (see [Research tab](#research-tab)) does not count: a SELL leg of
all shares of a symbol in that account, of a ticket marked as placed since 10
days before the day of the balance, makes the sale in full of that symbol a
trade, and `fullSalesByTicket` counts these. The test then asks whether most
of the other held symbols vanished, or the only other one. A switch of funds
which sells most of an account is thus booked on the first sync after its
ticket is marked as placed. Limits of this rule:

- An approved ticket does not count, as its orders may not be in yet. Until
  it is marked as placed, the account is held back.
- A ticket marked as placed more than 10 days after its trades still releases
  them, but the sync then dates and prices them by the balance, as it no
  longer finds their transactions.
- A GTC order which fills more than 10 days after its ticket was marked as
  placed is held back; book it by hand.
- In those 10 days, the sync cannot tell an order which did not fill from a
  sale if SimpleFIN leaves its symbol out for a day. Schwab names only the
  security in the sale's transaction, and once the holding is gone the sync
  cannot tie it to a symbol, so the release cannot wait for the transaction.

Schwab names only the security in a transaction, without a word such as
dividend or buy, and without the symbol. The sync finds the symbol by the name
of a held security and stages the transaction as `SECURITY_CREDIT` (money from
the security) or `SECURITY_DEBIT` (money to it). A debit or credit dates and
prices the purchase or sale which changed the share count, if its amount gives
a price within 15% of the market price. A credit becomes a dividend only if the
market data has a dividend of the symbol with an ex-date up to 45 days before
the payment and an amount per share which explains the credit within 5%, for
the shares held on the ex-date or now. So that a dividend paid on or after a
full sale is booked, the sync remembers the name of every held security
(`PatSimplefinSecurityName`). While Ghostfolio holds a symbol, and for 45 days
after its last sale, the sync finds the symbol by that name and looks for its
dividends. It knows only the names it has seen in the holdings since this was
deployed. A credit of a symbol whose sale waits for a price waits with it.
These counters only inform, as the cash is right either way:

| Field                      | Meaning                                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `creditsUnexplained`       | Credits of the last 45 days which no dividend explains, e.g. a capital gain             |
| `dividendsWaiting`         | Dividends paid before the first activity of their position, kept for after a lot import |
| `transactionsReclassified` | Staged transactions which got their symbol by the name of a security                    |

A split that needs review stays `STAGED` and is counted on every run. Once it
is booked by hand, or found to need nothing, set the `status` of its row in
`PatSimplefinTransaction` to `RESOLVED`. A split whose share count already
matches is retired on its own 3 days after it posts.

## Configuration of the fund look-through

| Variable                 | Default       | Meaning                                                                                                                                   |
| ------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `SEC_USER_AGENT`         | (unset: off)  | Name and contact which the SEC asks every client to send, e.g. `ghostfolio-psr contact@example.com`. Keep it in the server's environment. |
| `FUND_LOOK_THROUGH_CRON` | `30 12 5 * *` | Cron expression (UTC) of the monthly refresh. On startup it also runs, 2 minutes later, if the last refresh is older than 25 days.        |

- It covers the funds with activities whose asset sub class is ETF or mutual
  fund and whose data source is Yahoo. A fund missing from the SEC's list of
  tickers, e.g. the new ETF class of a mutual fund, is found by its ticker in
  its latest prospectus (full-text search of EDGAR), or else by the tickers of
  the classes in the filing headers.
- A country weighs the share of the long holdings with that country, without
  derivatives and short-term investment vehicles. A holding weighs its share
  of the net assets.
- It never replaces an override made by hand. It writes an override only
  when it is empty or still holds exactly what it wrote the last time, which
  it knows by a hash in `PatFundLookThrough`. To hand a fund back to it,
  clear the countries and holdings of the override.
- It reads the large filing of a fund only when a newer one is out, and stays
  at 4 requests a second or less, under the SEC's limit of 10. A busy or
  failing answer of the SEC (429 or 5xx) is asked again twice, after 5 and 30
  seconds.
- `GET /api/v1/pat/fund-look-through/status` shows the last result per fund
  and `POST /api/v1/pat/fund-look-through/refresh` runs it now, both for
  admins only.

## Full API tools for Claude

Eight tools of the model context protocol, next to the tools of upstream:

| Tool                           | What it does                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `list-ghostfolio-api-routes`   | Lists every route of the REST API with its permission and how the tools treat it                  |
| `call-ghostfolio-api`          | Calls any route: a GET at once, a write as a dry run unless `dryRun` is false                     |
| `gather-symbol-history`        | Gathers the historical market data of up to 50 symbols, one at a time (dry run by default)        |
| `get-gather-status`            | Shows the runs of the gather, the memory of the server and the counts of the data gathering queue |
| `create-ghostfolio-backup`     | Keeps an export of the portfolio                                                                  |
| `list-ghostfolio-backups`      | Lists the backups, the last 50 are kept                                                           |
| `get-ghostfolio-backup`        | Gives a backup, which `POST /api/v1/import` brings back                                           |
| `get-ghostfolio-api-audit-log` | Gives the audit log of the writes and the dry runs                                                |

How they work: `call-ghostfolio-api` sends the call to the REST API of the
same instance over the loopback interface, with a token of two minutes for
the user who granted the access. The routes apply their own guards,
permissions and validation, as for the app, so the tools reach exactly what
that user reaches in the app. The token is never given to the caller, logged
or stored, and `PAT_API_BASE_URL` has to be a loopback address.

Who can use them: the transport lists them only for an access of the type MCP
with the permission "View and manage", and a tool runs only if the alias of
that access is one of `PAT_API_ACCESS_ALIASES` as well. Any other access,
e.g. a read-only one, keeps exactly the tools it has today.

Guardrails:

- A write (POST, PUT, PATCH, DELETE, and the GET routes which change data)
  is a dry run by default, which sends nothing and is written to the audit
  log. `POST /api/v1/import` validates in Ghostfolio with `dryRun=true`.
- A write which runs needs a `reason` of at least 10 characters. Before it is
  sent, an export of the portfolio is kept in `PatApiBackup`; without a
  backup, nothing is sent. An unchanged portfolio reuses its last backup.
- `DELETE /activities`, `DELETE /user`, `DELETE /users/:id`,
  `DELETE /user/:id`, `DELETE /admin/profile-data/:dataSource/:symbol`,
  `DELETE /pat/research/:key` and `POST /pat/tickets/:key/withdraw` also need
  their method and path once more in `confirm`. The export holds no research
  and no tickets, so the backup cannot undo the last two.
- Each write and each dry run is written to `PatApiAuditLog` with its route,
  query, body (secrets replaced), reason, status, duration and backup.
- Routes of credentials (accesses, API keys, security tokens, sign-ins) are
  refused, so that no token reaches a transcript, and the values of secrets
  in responses are replaced.
- The bulk gathers (`POST /admin/gather`, `/admin/gather/max`,
  `/admin/gather/profile-data` and `/admin/gather/:dataSource/:symbol`) are
  refused in favor of `gather-symbol-history`. "Gather All Historical Market
  Data" ran Ghostfolio out of memory on the server, which has to keep Home
  Assistant up.

`gather-symbol-history` runs a single worker for all callers. Before each
symbol it waits until the data gathering queue has no job in progress or
waiting (e.g. of the nightly gather) and until the memory suffices: the heap
of Ghostfolio at most 75% of its limit, the container at most 85% of its
limit, and at least `PAT_API_GATHER_MIN_HOST_MEMORY_MB` available on the
host. If that takes longer than 10 minutes, it stops the remaining symbols.
It waits for each job to end, checks the stored prices (a lost job shows as
`failed`, a provider without older prices as `partial`) and pauses 5 seconds
between two symbols. The runs are kept in memory, so a restart forgets them;
gathering a symbol again is harmless.

| Variable                            | Default                    | Meaning                                                          |
| ----------------------------------- | -------------------------- | ---------------------------------------------------------------- |
| `PAT_API_ACCESS_ALIASES`            | (unset: off)               | Comma-separated aliases of the accesses which may use the tools  |
| `PAT_API_BASE_URL`                  | `http://127.0.0.1:${PORT}` | Origin of the REST API of this instance, a loopback address only |
| `PAT_API_GATHER_MIN_HOST_MEMORY_MB` | `400`                      | Memory the host has to keep available while the gather runs      |

To turn them off, clear `PAT_API_ACCESS_ALIASES` and restart, or delete the
access. The tables `PatApiAuditLog` and `PatApiBackup` stay.

## Research tab

**Portfolio > Research** shows two lists. Only admins see the tab, as its
routes need `accessAdminControl`. It is built from Ghostfolio's own parts
(`gf-toggle`, outlined cards, `gf-table`, `gf-activity-type`, `gf-value` and
detail dialogs), so it looks like the rest of the app in both themes. Tickets
show as cards; a card opens the ticket in a dialog. A note row opens the note
in a dialog.

**Trade tickets.** A ticket is a proposed trade of 1 to 10 legs (e.g. sell
DFAC, buy DFAU) with its strategy reasoning (Markdown), its sources, and notes
on how to execute it. It moves through these states:

| Status      | Set by                                           | Next                                  |
| ----------- | ------------------------------------------------ | ------------------------------------- |
| `PROPOSED`  | Claude, `PUT /api/v1/pat/tickets/:key`           | `APPROVED`, `REJECTED` or `WITHDRAWN` |
| `APPROVED`  | Pat, with Approve in the tab                     | `PLACED`                              |
| `PLACED`    | Pat, with Mark as placed once the orders are in  |                                       |
| `REJECTED`  | Pat, with Reject in the tab                      |                                       |
| `WITHDRAWN` | Claude, `POST /api/v1/pat/tickets/:key/withdraw` |                                       |

- Only Pat decides. The full API tools refuse `POST /pat/tickets/:key/decision`
  and `POST /pat/tickets/:key/placed` (`PAT_DECISION_ROUTES` in
  `pat-api.helper.ts`), so Claude cannot approve its own proposal.
- A decision names the `sha256` of the content which Pat read. If Claude
  published a new revision in the meantime, the decision fails and the tab
  reloads the ticket.
- A decided ticket no longer changes. A new proposal gets a new key.
- A leg may only trade in an account of `PAT_TICKET_ACCOUNT_IDS`, which lists
  only Pat's own accounts and never one which an advisor manages (Iron Gate's
  Joint account and Roth IRAs). A ticket which names any other account is
  refused, and so is the approval of a ticket whose account left the list.
- Each ticket needs at least one source: a research note of the library
  (`noteKey`, which has to be published first) or a link. The ticket keeps
  the revision and hash of each cited note. If a note changes before Pat
  decides, approval fails until Claude publishes the ticket again; rejection
  still works.
- A leg is sized as `ALL` or `FRACTION` of the position (SELL only), `SHARES`,
  or `AMOUNT` of money. The Schwab instructions work out the share counts from
  the holdings of the account in Ghostfolio, so Claude never needs to name a
  balance.
- **How to place at Schwab** lists each order with its account, action,
  symbol, quantity, order type and timing, with copy buttons for the symbol,
  the quantity and the limit price. Pat enters them at schwab.com and
  then marks the ticket as placed; the SimpleFIN sync books the trades, also
  a sale of most of the account (see `suspiciousLiquidation`), which it holds
  back until the ticket is marked as placed.

**Library.** Research notes, one per key (e.g. `CP-001`, `framework`,
`xray-2026-11`), of the kinds `MEMO`, `REPORT`, `FRAMEWORK` and `NOTE`, with a
summary, a Markdown body, the holdings they are about (which open the holding
dialog), links, the source (e.g. the path of an evidence pack) and the time of
the ledger snapshot. Claude publishes them with `PUT /api/v1/pat/research/:key`
and removes one with `DELETE`, which is refused while an open or approved
ticket cites it. A publish with unchanged content keeps the revision. Every
revision stays in `PatResearchNoteRevision`, also after a delete, and
`GET /api/v1/pat/research/:key/revisions/:revision` gives it.
`/portfolio/research?note=CP-001` opens a note.

Example of a ticket, sent with `call-ghostfolio-api` (a dry run first):

```json
{
  "method": "PUT",
  "path": "/api/v1/pat/tickets/T-2026-001",
  "body": {
    "title": "Collapse DFAC into DFAU",
    "summary": "Moves the core into one fund; see CP-001.",
    "reasoning": "## Why\n...",
    "executionNotes": "Sell first. Buy after the sale fills.",
    "citations": [{ "label": "CP-001 decision memo", "noteKey": "CP-001" }],
    "legs": [
      {
        "accountId": "<id of the Individual account>",
        "action": "SELL",
        "dataSource": "YAHOO",
        "orderType": "MARKET",
        "sizing": { "type": "ALL" },
        "symbol": "DFAC",
        "timeInForce": "DAY"
      }
    ]
  }
}
```

| Variable                 | Default      | Meaning                                                                    |
| ------------------------ | ------------ | -------------------------------------------------------------------------- |
| `PAT_TICKET_ACCOUNT_IDS` | (unset: off) | Comma-separated ids of the Ghostfolio accounts which a ticket may trade in |

## Factors tab

**Portfolio > Factors** shows, for admins only:

- Four numbers: the market beta of the total (and of each part), its
  volatility a year, the share of the invested money which is Pat's own, and
  the share of cash.
- **How the portfolio leans**: the value, size, profitability and investment
  loadings of Iron Gate, of Pat's own money and of the total, where 0 is the
  market. The toggle shows what each part adds to the total instead; those
  bars add up to the total. A line says how far the lean of the own money
  has to change to move the total's lean by 0.10.
- **What drives the total's lean**: the eight holdings which add most to the
  total's loading on a factor. A bar is faint when the fund's loading is not
  clearly different from 0 (|t| under 2).
- **Money and risk**: each part's and holding's share of the money next to
  its share of the variance, with the correlation of the own money with Iron
  Gate and the diversification ratio.
- **Guardrails**: each limit or goal of the framework with its value now,
  its target and its value when it was set. The metrics:
  `LARGEST_POSITION` is the largest single stock (funds hold many names and
  are left out); `GROUP_SHARE` is a group of symbols held directly, as in
  the framework's mega-7 baseline (not through funds); `NON_US_SHARE` goes
  by the countries of each holding or, for a holding without them (Yahoo
  gives none for many ETFs), by the market of its factor score: US counts
  as US, developed ex US and emerging as outside it; a holding with neither
  is left out, and a notice names both kinds; `SECTOR_VS_BENCHMARK`
  divides a sector's share by its S&P 500 weight; when no sector is named,
  a limit reads the sector with the largest ratio and a goal the one with
  the smallest, and the row names that sector. A sector which the
  benchmark does not weigh is never compared, and a notice names it; so is
  a holding without sectors, which the sector guardrails leave out. `EXPENSE_RATIO` weighs the
  funds' fees by value.

The ticket dialog of the Research tab shows the same leans and guardrails
before and after the orders of a proposed or approved ticket
(`GET /api/v1/pat/factors/tickets/:key`). It applies each leg to the holdings
of its account in Ghostfolio. A buy is paid from the cash of its own
account, never from another account's, and a sale adds to it; where the buys
of an account cost more than its cash, the after view assumes new money and
says so. Money in a cash-like fund such as SWVXX pays for a buy only when a
leg of the ticket sells it, as at the broker. These notices, and those of
the after view (e.g. a bought fund without a factor score), show below the
table. Each guardrail row names what it measured on each side, e.g. the
sector which a limit reads, as the orders can change it. For a guardrail,
better or worse is the direction the framework wants: down for a limit, up
for a goal. Where a guardrail's data covers under 99.5% of the money it
measures on either side, e.g. a bought fund without sectors, the row shows
the coverage before and after. When the coverage moves by more than a
point, the two readings measure different money, so the row shows no
change and "no verdict", and a notice gives both shares.

How it is worked out: Ghostfolio has too little price history for a factor
regression, so Claude runs the regressions on the desktop once a month and
publishes the result as a **factor model**: for each held or considered
symbol, its loadings on the five factors of its own market (US, developed ex
US or emerging, from the Kenneth French data library) with their t-stats,
and optionally a covariance of the returns, the sector weights of the S&P
500 and the guardrails. On each load, `GET /api/v1/pat/factors` joins the
model in force (the latest `asOf`) with the live holdings, so the charts
follow every change of the holdings without a new model. The response holds
shares and loadings only, never an amount of money. A model counts as out of
date 45 days after its `asOf`, and the tab says so. Each fund loads on the
factors of its own market, so the total's lean averages loadings measured on
US, developed ex US and emerging factors; they read alike (0 is that
market) but are not the same factor.

- Iron Gate is the set of accounts in `PAT_IRON_GATE_ACCOUNT_IDS`; every other
  account is Pat's own money. Cash, and the symbols of `cashLikeSymbols`
  (e.g. SWVXX), are left out of the invested money.
- A model is published with `PUT /api/v1/pat/factors/models/:key` (a dry run
  first) and kept in `PatFactorModel`. Republishing the same content changes
  nothing. `GET /api/v1/pat/factors/models` lists them.
- A model is refused when it contradicts itself, e.g. a covariance symbol
  without a score, a triangle of the wrong length, a `GROUP_SHARE`
  guardrail without symbols, or a sector which the benchmark does not
  weigh; the 400 response lists each problem. A key has the form of a note's
  key (1 to 64 letters, digits, dots, dashes or underscores).

Example, sent with `call-ghostfolio-api` (a dry run first):

```json
{
  "method": "PUT",
  "path": "/api/v1/pat/factors/models/FR-2026-11",
  "body": {
    "asOf": "2026-11-29T03:40:02Z",
    "factorStart": "2023-10-02",
    "factorEnd": "2026-09-30",
    "method": "OLS of excess returns on the regional Fama-French 5 factors, Newey-West t-stats",
    "source": "reports/factor-scores, run 2026-11-29",
    "cashLikeSymbols": ["SWVXX"],
    "scores": [
      {
        "symbol": "DFAS",
        "dataSource": "YAHOO",
        "region": "US",
        "frequency": "DAILY",
        "periods": 750,
        "r2": 0.95,
        "expenseRatio": 0.0026,
        "loadings": {
          "mkt": 1.02,
          "smb": 0.85,
          "hml": 0.28,
          "rmw": 0.12,
          "cma": 0.02
        },
        "tStats": {
          "mkt": 80.1,
          "smb": 40.2,
          "hml": 12.3,
          "rmw": 4.1,
          "cma": 0.6
        }
      }
    ],
    "guardrails": [
      {
        "id": "non-us",
        "label": "Share outside the US",
        "metric": "NON_US_SHARE",
        "comparison": "AT_LEAST",
        "target": 0.1,
        "source": "Strategy framework v1"
      }
    ]
  }
}
```

| Variable                    | Default                          | Meaning                                                     |
| --------------------------- | -------------------------------- | ----------------------------------------------------------- |
| `PAT_IRON_GATE_ACCOUNT_IDS` | (unset: all money counts as own) | Comma-separated ids of the accounts which Iron Gate manages |

## Safety

- The connector only issues `GET /accounts`, which cannot move money, and
  never logs the access URL.
- Nothing in the fork can place a trade. A trade ticket only records Pat's
  decision; Pat places the orders at the broker. Ghostfolio tracks a
  portfolio and cannot move money, so the worst case of a wrong write of the
  full API tools is a wrong ledger, which a backup restores.
- The full API tools call only the REST API of the same instance over the
  loopback interface, refuse the routes of credentials and the bulk gathers,
  and keep a backup and an entry of the audit log for each write.
- The fund look-through only reads public data of `data.sec.gov`,
  `efts.sec.gov` and `www.sec.gov`. It refuses any other host and sends
  nothing about the portfolio.
