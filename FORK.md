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
- **Fund look-through** (`apps/api/src/app/pat/fund-look-through`): Yahoo
  knows no countries of many ETFs, e.g. those of Dimensional, which leaves
  the regions of the portfolio mostly unknown. Once a month it reads the
  latest N-PORT filing of each held fund at the SEC and writes the countries
  and the 100 largest holdings into the asset profile overrides.
- **Image build** (`.github/workflows/pat-docker-image.yml`): every push to
  `pat` publishes `ghcr.io/prob32/ghostfolio_psr:pat`. The server only pulls
  the image and never builds it.

## Keeping up with upstream

- `main` mirrors upstream. `pat` is the fork's branch.
- Every upstream release gets its own pull request that merges `main` into
  `pat`, and is reviewed before it is deployed.
- Fork code lives in its own folder (`apps/api/src/app/pat`) and its own
  tables (`Pat*` in `prisma/schema.prisma`). The only edits to upstream files
  are the import of `PatModule` in `app.module.ts` and the appended models in
  the schema, each marked `Fork (prob32/ghostfolio_PSR)`, so that merges stay
  small. A new feature of the fork goes into `PatModule`.
- The routes of the fork are part of the route security snapshot
  (`apps/api/src/app/__snapshots__/app.module.spec.ts.snap`). After a merge
  of upstream, regenerate it with `--updateSnapshot` and check that every
  route of the fork still needs `accessAdminControl`.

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

Schwab names only the security in a transaction, without a word such as
dividend or buy, and without the symbol. The sync finds the symbol by the name
of a held security and stages the transaction as `SECURITY_CREDIT` (money from
the security) or `SECURITY_DEBIT` (money to it). A debit or credit dates and
prices the purchase or sale which changed the share count, if its amount gives
a price within 15% of the market price. A credit becomes a dividend only if the
market data has a dividend of the symbol with an ex-date up to 45 days before
the payment and an amount per share which explains the credit within 5%, and
never while shares of the symbol are sold. These counters only inform, as the
cash is right either way:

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

## Safety

- The connector only issues `GET /accounts`, which cannot move money, and
  never logs the access URL.
- Nothing in the fork can place a trade.
- The fund look-through only reads public data of `data.sec.gov`,
  `efts.sec.gov` and `www.sec.gov`. It refuses any other host and sends nothing about the
  portfolio.
