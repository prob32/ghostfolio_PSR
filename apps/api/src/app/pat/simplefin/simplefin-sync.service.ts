/**
 * Fork (prob32/ghostfolio_PSR): daily sync from SimpleFIN Bridge into the
 * portfolio of one Ghostfolio user.
 *
 * Per SimpleFIN account it
 * 1. links (or creates) a Ghostfolio account,
 * 2. sets the cash balance (balance minus the market value of the holdings
 *    which can become a position: a holding without a symbol or a share
 *    count stays in the cash and counts as unusable),
 * 3. stages the new transactions and classifies them,
 * 4. reconciles the share count per symbol with BUY and SELL activities,
 *    using the date and price of a matching trade transaction where there is
 *    one, books a forward stock split as a BUY at a unit price of 0, and
 *    imports dividends of held symbols and of symbols sold in the last
 *    DIVIDEND_PAYMENT_DELAY_IN_DAYS days. A transaction which only names the
 *    security, as Schwab sends them, gets its symbol by the name of a
 *    holding, or of a security held in those days; a credit of it is a
 *    dividend only if the market data has a dividend which explains the
 *    amount for the shares held on its ex-date.
 *
 * A failure is contained: an account which fails is reported in the summary
 * while the other accounts sync, and if the import of a batch is refused the
 * activities are imported per symbol, so that only the symbol which fails is
 * held back. A held back symbol keeps its transactions STAGED, so that the
 * next sync tries it again.
 *
 * A split transaction stays STAGED until a sync books it, or until it is
 * older than SPLIT_GRACE_IN_DAYS while the share count already matches. A
 * split which the sync cannot book (no symbol, or a reverse split)
 * is counted in splitsNeedingReview on every run until a person sets its
 * PatSimplefinTransaction status to RESOLVED.
 *
 * The daily job is registered at runtime with the SchedulerRegistry, at the
 * time of SIMPLEFIN_CRON, and only when the connector is enabled. Only one
 * sync runs at a time, and every request to SimpleFIN is counted before it
 * is sent, so that a request which fails still counts against the budget.
 *
 * Only the accounts of the configured organizations are synced, without the
 * accounts whose name contains an excluded word, so that the bank, checking
 * and credit card accounts of the same SimpleFIN connection stay out of the
 * portfolio.
 *
 * In dry-run mode it fetches and classifies, but writes nothing to the
 * portfolio: it records what it would do as counts in PatSimplefinSyncRun.
 * The summary holds counts, plus account names and notices of the bridge
 * with every digit masked: never amounts or account numbers.
 */
import { AccountBalanceService } from '@ghostfolio/api/services/account-balance/account-balance.service';
import { AccountService } from '@ghostfolio/api/services/account/account.service';
import { DataProviderService } from '@ghostfolio/api/services/data-provider/data-provider.service';
import { ImportService } from '@ghostfolio/api/services/import/import.service';
import { PlatformService } from '@ghostfolio/api/services/platform/platform.service';
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import { UserService } from '@ghostfolio/api/services/user/user.service';
import { CreateOrderDto } from '@ghostfolio/common/dtos';
import {
  DATE_FORMAT,
  getAssetProfileIdentifier
} from '@ghostfolio/common/helper';
import type { UserWithSettings } from '@ghostfolio/common/types';

import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DataSource, Prisma, Type } from '@prisma/client';
import { CronJob } from 'cron';
import { format, min, parseISO, startOfDay, subDays } from 'date-fns';
import { createHash, randomUUID } from 'node:crypto';

import { SimplefinClientService } from './simplefin-client.service';
import { getSimplefinConfig, SimplefinConfig } from './simplefin.config';
import {
  aggregateHoldings,
  DIVIDEND_PAYMENT_DELAY_IN_DAYS,
  applySplits,
  classifyTransaction,
  getCashBalance,
  getHoldingAdjustments,
  getImpliedUnitPrice,
  getQuantities,
  getRecentlySoldSymbols,
  getSecurityNames,
  getTicketSaleSymbols,
  isAccountIncluded,
  isDividendPayment,
  isFullSale,
  isSuspiciousLiquidation,
  maskDigits,
  mergeSecurityNames,
  parseNumber,
  QUANTITY_TOLERANCE
} from './simplefin.helper';
import type {
  DividendPerShare,
  HoldingAdjustment,
  PositionActivity,
  SecurityName,
  SimplefinAccount
} from './simplefin.interfaces';

export const SIMPLEFIN_CRON_JOB_NAME = 'pat-simplefin-sync';

const COMMENT_RECONCILE = 'SimpleFIN: reconciled share count';
const COMMENT_TRADE = 'SimpleFIN: trade';
const COMMENT_DIVIDEND = 'SimpleFIN: dividend';
const COMMENT_SPLIT = 'SimpleFIN: stock split';

/**
 * Ghostfolio skips an activity like one which exists, whatever its account:
 * a reference to the source keeps the same dividend of two accounts apart
 */
function getComment(comment: string, source: string) {
  const reference = createHash('sha256')
    .update(source)
    .digest('hex')
    .slice(0, 8);

  return `${comment} (${reference})`;
}

/** Days a trade transaction may lie before the day of the balance */
const TRADE_MATCH_WINDOW_IN_DAYS = 10;

/**
 * Days after which a staged split of a symbol without a change in its share
 * count is taken as already reconciled: SimpleFIN may update the holdings a
 * day before or after it posts the split transaction
 */
const SPLIT_GRACE_IN_DAYS = 3;

/** SimpleFIN gives at most 90 days per request */
const INITIAL_HISTORY_IN_DAYS = 89;

/** Pause after the start, so that the application is fully up */
const STARTUP_DELAY_IN_MILLISECONDS = 30_000;

export type SimplefinSyncTrigger = 'cron' | 'manual' | 'startup';

export interface SimplefinAccountSummary {
  activitiesImported: number;
  activitiesPlanned: number;
  /** Name of the SimpleFIN account, every digit masked */
  accountName: string;
  buys: number;
  /** New positions without a cost basis, market value or quote */
  buysWithoutPrice: number;
  cashBalanceKnown: boolean;
  /** The cash balance was not written, as the holdings could not be trusted */
  cashHeldBack: boolean;
  /** Money from a security which is no dividend of the market data */
  creditsUnexplained: number;
  dividends: number;
  /** Dividends paid before the first activity of their position */
  dividendsWaiting: number;
  /** Why the account could not be synced, every digit masked */
  error?: string;
  /**
   * Symbols sold in full which a trade ticket that Pat placed sells in full,
   * hence left out of the test for a suspicious liquidation
   */
  fullSalesByTicket: number;
  holdingsProvided: boolean;
  holdingsReported: number;
  holdingsUnusable: number;
  linkedAccount: 'created' | 'existing' | 'unknown' | 'would-create';
  sells: number;
  sellsWithoutPrice: number;
  splits: number;
  splitsNeedingReview: number;
  suspiciousLiquidation: boolean;
  /** Symbols whose activities the import refused, e.g. an unknown ticker */
  symbolsFailed: number;
  tradesMatched: number;
  transactionsNew: number;
  transactionsByType: Record<string, number>;
  /** Staged transactions whose symbol was found by the name of the security */
  transactionsReclassified: number;
}

export interface SimplefinSyncSummary {
  accounts: SimplefinAccountSummary[];
  /** Accounts of other organizations or with an excluded name */
  accountsSkipped: number;
  bridgeErrors: number;
  /** Notices of the bridge, every digit masked */
  bridgeErrorMessages: string[];
}

/** Notices of the bridge kept per run */
const MAX_BRIDGE_ERROR_MESSAGES = 10;

function getEmptyAccountSummary(): SimplefinAccountSummary {
  return {
    accountName: '',
    activitiesImported: 0,
    activitiesPlanned: 0,
    buys: 0,
    buysWithoutPrice: 0,
    cashBalanceKnown: false,
    cashHeldBack: false,
    creditsUnexplained: 0,
    dividends: 0,
    dividendsWaiting: 0,
    fullSalesByTicket: 0,
    holdingsProvided: false,
    holdingsReported: 0,
    holdingsUnusable: 0,
    linkedAccount: 'unknown',
    sells: 0,
    sellsWithoutPrice: 0,
    splits: 0,
    splitsNeedingReview: 0,
    suspiciousLiquidation: false,
    symbolsFailed: 0,
    tradesMatched: 0,
    transactionsByType: {},
    transactionsNew: 0,
    transactionsReclassified: 0
  };
}

@Injectable()
export class SimplefinSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SimplefinSyncService.name);
  private isRunning = false;

  public constructor(
    private readonly accountBalanceService: AccountBalanceService,
    private readonly accountService: AccountService,
    private readonly dataProviderService: DataProviderService,
    private readonly moduleRef: ModuleRef,
    private readonly platformService: PlatformService,
    private readonly prismaService: PrismaService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly simplefinClientService: SimplefinClientService,
    private readonly userService: UserService
  ) {}

  public async onApplicationBootstrap() {
    let config: SimplefinConfig;

    try {
      config = getSimplefinConfig();
    } catch (error) {
      // A mistake in the configuration of the fork must not stop Ghostfolio
      this.logger.error(`Sync is off: ${(error as Error)?.message ?? error}`);

      return;
    }

    if (!config.enabled) {
      return;
    }

    await this.failInterruptedRuns();

    // Registered here and not with @Cron, whose expression would be read
    // when the class is loaded, before the configuration of .env is
    try {
      const job = CronJob.from({
        cronTime: config.cron,
        onTick: () => {
          void this.runConfiguredSync('cron');
        },
        timeZone: 'UTC'
      });

      this.schedulerRegistry.addCronJob(SIMPLEFIN_CRON_JOB_NAME, job);
      job.start();
    } catch (error) {
      this.logger.error(
        `Sync is off, SIMPLEFIN_CRON is invalid: ${(error as Error)?.message ?? error}`
      );

      return;
    }

    if (!config.syncOnStartup) {
      return;
    }

    // The request budget keeps a container which restarts in a loop from
    // using up the requests of SimpleFIN
    setTimeout(() => {
      void this.runConfiguredSync('startup');
    }, STARTUP_DELAY_IN_MILLISECONDS);
  }

  public async getStatus() {
    const config = getSimplefinConfig();

    const [linkedAccounts, lastRuns, transactionCounts] = await Promise.all([
      this.prismaService.patSimplefinAccount.count(),
      this.prismaService.patSimplefinSyncRun.findMany({
        orderBy: { startedAt: 'desc' },
        take: 10
      }),
      this.prismaService.patSimplefinTransaction.groupBy({
        _count: { _all: true },
        by: ['status', 'type']
      })
    ]);

    return {
      cron: config.cron,
      dryRun: config.dryRun,
      enabled: config.enabled,
      lastRuns,
      linkedAccounts,
      maxRequestsPerDay: config.maxRequestsPerDay,
      requestsInLast24Hours: await this.getRequestCountOfLastDay(),
      transactions: transactionCounts.map(({ _count, status, type }) => {
        return { count: _count._all, status, type };
      }),
      userConfigured: Boolean(config.userId)
    };
  }

  /**
   * Runs one sync. The configured dry-run mode wins over the parameter: a
   * manual sync can be a dry run while the connector writes, but cannot
   * write while the connector is configured as a dry run.
   */
  public async sync({
    dryRun,
    trigger
  }: {
    dryRun: boolean;
    trigger: SimplefinSyncTrigger;
  }) {
    const config = getSimplefinConfig();
    const isDryRun = config.dryRun || dryRun;

    if (!config.userId) {
      throw new Error('SIMPLEFIN_USER_ID is not set');
    }

    if (this.isRunning) {
      throw new Error('A SimpleFIN sync is already running');
    }

    // Set before the first await, so that a second call cannot slip past
    this.isRunning = true;

    try {
      return await this.runSync({ config, isDryRun, trigger });
    } finally {
      this.isRunning = false;
    }
  }

  private async runSync({
    config,
    isDryRun,
    trigger
  }: {
    config: SimplefinConfig;
    isDryRun: boolean;
    trigger: SimplefinSyncTrigger;
  }) {
    if ((await this.getRequestCountOfLastDay()) >= config.maxRequestsPerDay) {
      return this.prismaService.patSimplefinSyncRun.create({
        data: {
          trigger,
          dryRun: isDryRun,
          finishedAt: new Date(),
          status: 'SKIPPED_REQUEST_BUDGET'
        }
      });
    }

    const user = await this.userService.user({ id: config.userId });

    if (!user) {
      throw new Error('The user of SIMPLEFIN_USER_ID does not exist');
    }

    const run = await this.prismaService.patSimplefinSyncRun.create({
      data: { trigger, dryRun: isDryRun, status: 'RUNNING' }
    });

    try {
      const startDate = await this.getStartDate(config);

      // Counted before the request, so that a request which fails or times
      // out still uses up the budget of SimpleFIN
      await this.prismaService.patSimplefinSyncRun.update({
        data: { requestCount: 1 },
        where: { id: run.id }
      });

      const accountSet = await this.simplefinClientService.getAccounts({
        startDate,
        accessUrlFile: config.accessUrlFile
      });

      const platformId = isDryRun
        ? undefined
        : await this.getOrCreatePlatformId(config);

      const summary: SimplefinSyncSummary = {
        accounts: [],
        accountsSkipped: 0,
        bridgeErrorMessages: (accountSet.errors ?? [])
          .slice(0, MAX_BRIDGE_ERROR_MESSAGES)
          .map((message) => {
            return maskDigits(message);
          }),
        bridgeErrors: accountSet.errors?.length ?? 0
      };

      let hasProblems = summary.bridgeErrors > 0;

      for (const simplefinAccount of accountSet.accounts) {
        if (!isAccountIncluded(simplefinAccount, config)) {
          summary.accountsSkipped++;
          continue;
        }

        let accountSummary: SimplefinAccountSummary;

        try {
          accountSummary = await this.syncAccount({
            isDryRun,
            platformId,
            simplefinAccount,
            user
          });
        } catch (error) {
          // One broken account must not keep the others from syncing
          this.logger.error(
            `Sync of an account failed: ${maskDigits((error as Error)?.message ?? String(error))}`
          );

          accountSummary = {
            ...getEmptyAccountSummary(),
            accountName: maskDigits(simplefinAccount.name),
            error: maskDigits((error as Error)?.message ?? String(error))
          };
        }

        hasProblems =
          hasProblems ||
          Boolean(accountSummary.error) ||
          accountSummary.buysWithoutPrice > 0 ||
          accountSummary.cashHeldBack ||
          accountSummary.holdingsUnusable > 0 ||
          accountSummary.suspiciousLiquidation ||
          accountSummary.sellsWithoutPrice > 0 ||
          accountSummary.splitsNeedingReview > 0 ||
          accountSummary.symbolsFailed > 0;

        summary.accounts.push(accountSummary);
      }

      return await this.prismaService.patSimplefinSyncRun.update({
        data: {
          finishedAt: new Date(),
          status: hasProblems ? 'SUCCEEDED_WITH_WARNINGS' : 'SUCCEEDED',
          summary: summary as unknown as Prisma.InputJsonValue
        },
        where: { id: run.id }
      });
    } catch (error) {
      this.logger.error(`Sync failed: ${(error as Error)?.message ?? error}`);

      return await this.prismaService.patSimplefinSyncRun.update({
        data: {
          error: ((error as Error)?.message ?? String(error)).slice(0, 500),
          finishedAt: new Date(),
          status: 'FAILED'
        },
        where: { id: run.id }
      });
    }
  }

  /**
   * A run which is still RUNNING when the application starts was cut off by
   * a restart, as only one process syncs
   */
  private async failInterruptedRuns() {
    try {
      await this.prismaService.patSimplefinSyncRun.updateMany({
        data: {
          error: 'Interrupted by a restart',
          finishedAt: new Date(),
          status: 'FAILED'
        },
        where: { status: 'RUNNING' }
      });
    } catch (error) {
      this.logger.warn(
        `Could not close interrupted runs: ${(error as Error)?.message ?? error}`
      );
    }
  }

  private async runConfiguredSync(trigger: SimplefinSyncTrigger) {
    try {
      const config = getSimplefinConfig();

      if (!config.enabled) {
        return;
      }

      await this.sync({ trigger, dryRun: config.dryRun });
    } catch (error) {
      this.logger.error(
        `Sync (${trigger}) failed: ${(error as Error)?.message ?? error}`
      );
    }
  }

  private async syncAccount({
    isDryRun,
    platformId,
    simplefinAccount,
    user
  }: {
    isDryRun: boolean;
    platformId?: string;
    simplefinAccount: SimplefinAccount;
    user: UserWithSettings;
  }): Promise<SimplefinAccountSummary> {
    const balanceDate = new Date(simplefinAccount['balance-date'] * 1000);

    const { accountId, linkedAccount } = await this.getOrCreateAccount({
      isDryRun,
      platformId,
      simplefinAccount,
      userId: user.id
    });

    const cashBalance = getCashBalance(simplefinAccount);

    const positionActivities = accountId
      ? await this.getPositionActivities({ accountId, userId: user.id })
      : [];

    const currentQuantities = getQuantities(positionActivities);

    const recentlySoldSymbols = getRecentlySoldSymbols({
      activities: positionActivities,
      date: balanceDate
    });

    // A security which Ghostfolio still holds or sold recently may have left
    // the holdings: its name still gives the symbol to e.g. its last dividend
    const securityNames = await this.rememberSecurityNames({
      simplefinAccount,
      formerSymbols: [
        ...Object.keys(currentQuantities).filter((symbol) => {
          return currentQuantities[symbol] > QUANTITY_TOLERANCE;
        }),
        ...recentlySoldSymbols
      ]
    });

    const { transactionsByType, transactionsNew } =
      await this.stageTransactions({ securityNames, simplefinAccount });

    const transactionsReclassified = await this.reclassifyStagedTransactions({
      securityNames,
      simplefinAccountId: simplefinAccount.id
    });

    const summary: SimplefinAccountSummary = {
      ...getEmptyAccountSummary(),
      linkedAccount,
      transactionsByType,
      transactionsNew,
      transactionsReclassified,
      accountName: maskDigits(simplefinAccount.name),
      cashBalanceKnown: cashBalance !== undefined,
      holdingsProvided: Array.isArray(simplefinAccount.holdings)
    };

    let adjustments: HoldingAdjustment[] = [];
    let isAccountHeldBack = false;
    const reportedShares: Record<string, number> = {};
    let splitTransactions: { id: string; symbol: string }[] = [];
    const heldBackSymbols = new Set<string>();

    // Without a holdings list there is nothing to reconcile against: an
    // account which reports none must not be read as "sold everything"
    if (summary.holdingsProvided && simplefinAccount.holdings.length > 0) {
      const { holdings, unusable, unusableSymbols } = aggregateHoldings(
        simplefinAccount.holdings
      );

      summary.holdingsReported = holdings.length;

      for (const { shares, symbol } of holdings) {
        reportedShares[symbol] = shares;
      }
      summary.holdingsUnusable = unusable.length;

      // A symbol with a lot which lacks its share count is left as it is,
      // instead of being read as (partly) sold
      for (const symbol of unusableSymbols) {
        heldBackSymbols.add(symbol);
      }

      adjustments = getHoldingAdjustments({
        currentQuantities,
        holdings,
        ignoredSymbols: unusableSymbols
      });

      // A sale in full which Pat placed with a trade ticket is a trade, e.g.
      // a switch of funds which sells most of an account
      const ticketSaleSymbols = accountId
        ? await this.findTicketSaleSymbols({
            accountId,
            balanceDate,
            userId: user.id
          })
        : new Set<string>();

      summary.fullSalesByTicket = adjustments.filter((adjustment) => {
        return (
          isFullSale(adjustment) && ticketSaleSymbols.has(adjustment.symbol)
        );
      }).length;

      if (
        isSuspiciousLiquidation({
          adjustments,
          currentQuantities,
          ticketSaleSymbols
        })
      ) {
        summary.suspiciousLiquidation = true;
        isAccountHeldBack = true;
        adjustments = [];
      }

      // A split stays staged until the share count it explains has been
      // reconciled or a person has resolved it, never just by its age
      splitTransactions =
        await this.prismaService.patSimplefinTransaction.findMany({
          select: { id: true, symbol: true },
          where: {
            postedAt: { lte: balanceDate },
            simplefinAccountId: simplefinAccount.id,
            status: 'STAGED',
            type: 'SPLIT'
          }
        });

      const { adjustments: adjustmentsWithSplits, splitsNeedingReview } =
        applySplits({
          adjustments,
          splitSymbols: splitTransactions.map(({ symbol }) => {
            return symbol;
          })
        });

      // A split without a symbol holds back the account, a reverse split
      // holds back its symbol, until a person resolves the split
      isAccountHeldBack =
        isAccountHeldBack ||
        splitTransactions.some(({ symbol }) => {
          return !symbol;
        });

      const keptSymbols = new Set(
        adjustmentsWithSplits.map(({ symbol }) => {
          return symbol;
        })
      );

      for (const { symbol } of adjustments) {
        if (!keptSymbols.has(symbol)) {
          heldBackSymbols.add(symbol);
        }
      }

      adjustments = adjustmentsWithSplits;
      summary.splitsNeedingReview = splitsNeedingReview;
    }

    // The cash is the balance minus the holdings, so it is only as good as
    // the holdings: without a holdings list while Ghostfolio holds positions,
    // or with holdings which look wrong, it would count the positions twice
    const hasPositions = Object.values(currentQuantities).some((quantity) => {
      return quantity > QUANTITY_TOLERANCE;
    });

    summary.cashHeldBack =
      cashBalance !== undefined &&
      (summary.suspiciousLiquidation ||
        (summary.holdingsReported === 0 && hasPositions));

    if (
      !isDryRun &&
      accountId &&
      cashBalance !== undefined &&
      !summary.cashHeldBack
    ) {
      await this.accountBalanceService.createOrUpdateAccountBalance({
        accountId,
        balance: cashBalance,
        date: format(balanceDate, DATE_FORMAT),
        userId: user.id
      });
    }

    await this.addMissingPrices(adjustments);

    const activitiesDto: CreateOrderDto[] = [];
    const matchedTransactionIdsBySymbol = new Map<string, string[]>();
    const tradeTransactionIds = new Set<string>();

    for (const adjustment of adjustments) {
      if (adjustment.unitPrice === undefined) {
        summary[
          adjustment.type === 'BUY' ? 'buysWithoutPrice' : 'sellsWithoutPrice'
        ]++;
        heldBackSymbols.add(adjustment.symbol);
        continue;
      }

      if (adjustment.isSplit) {
        activitiesDto.push({
          accountId,
          comment: getComment(COMMENT_SPLIT, simplefinAccount.id),
          currency: simplefinAccount.currency || 'USD',
          dataSource: DataSource.YAHOO,
          date: balanceDate.toISOString(),
          fee: 0,
          quantity: adjustment.quantity,
          symbol: adjustment.symbol,
          type: Type.BUY,
          unitPrice: 0
        });

        matchedTransactionIdsBySymbol.set(
          adjustment.symbol,
          splitTransactions
            .filter(({ symbol }) => {
              return symbol === adjustment.symbol;
            })
            .map(({ id }) => {
              return id;
            })
        );

        summary.splits++;
        continue;
      }

      const trade = await this.findMatchingTrade({
        adjustment,
        balanceDate,
        simplefinAccountId: simplefinAccount.id
      });

      if (trade) {
        matchedTransactionIdsBySymbol.set(adjustment.symbol, [trade.id]);
        tradeTransactionIds.add(trade.id);
        summary.tradesMatched++;
      }

      activitiesDto.push({
        accountId,
        comment: trade
          ? getComment(COMMENT_TRADE, trade.id)
          : getComment(COMMENT_RECONCILE, simplefinAccount.id),
        currency: simplefinAccount.currency || 'USD',
        dataSource: DataSource.YAHOO,
        date: (trade?.postedAt ?? balanceDate).toISOString(),
        fee: 0,
        quantity: adjustment.quantity,
        symbol: adjustment.symbol,
        type: adjustment.type === 'BUY' ? Type.BUY : Type.SELL,
        unitPrice: trade?.unitPrice ?? adjustment.unitPrice
      });

      summary[adjustment.type === 'BUY' ? 'buys' : 'sells']++;
    }

    // Dividends only of positions which are held or booked in this run, or
    // were sold recently, as a dividend of shares held on the ex-date may be
    // paid after their sale
    const dividendSymbols = new Set([
      ...Object.keys(currentQuantities).filter((symbol) => {
        return currentQuantities[symbol] > QUANTITY_TOLERANCE;
      }),
      ...activitiesDto
        .filter(({ type }) => {
          return type === Type.BUY;
        })
        .map(({ symbol }) => {
          return symbol;
        }),
      ...recentlySoldSymbols
    ]);

    const dividends = await this.prismaService.patSimplefinTransaction.findMany(
      {
        where: {
          simplefinAccountId: simplefinAccount.id,
          status: 'STAGED',
          symbol: { in: [...dividendSymbols] },
          type: 'DIVIDEND'
        }
      }
    );

    const addDividend = (dividend: {
      amount: number;
      id: string;
      postedAt: Date;
      symbol: string;
    }) => {
      activitiesDto.push({
        accountId,
        comment: getComment(COMMENT_DIVIDEND, dividend.id),
        currency: simplefinAccount.currency || 'USD',
        dataSource: DataSource.YAHOO,
        date: dividend.postedAt.toISOString(),
        fee: 0,
        quantity: 1,
        symbol: dividend.symbol,
        type: Type.DIVIDEND,
        unitPrice: dividend.amount
      });

      matchedTransactionIdsBySymbol.set(dividend.symbol, [
        ...(matchedTransactionIdsBySymbol.get(dividend.symbol) ?? []),
        dividend.id
      ]);

      summary.dividends++;
    };

    for (const dividend of dividends) {
      if (dividend.amount <= 0) {
        continue;
      }

      addDividend(dividend);
    }

    // Schwab names only the security: a credit is a dividend if the market
    // data has one which explains the amount for the shares held on its
    // ex-date, also when this run sells them. A credit of a sale which this
    // run holds back waits with it, as the next run may match it as the trade.
    const heldBackSales = new Set(
      adjustments
        .filter(({ symbol, type }) => {
          return type === 'SELL' && heldBackSymbols.has(symbol);
        })
        .map(({ symbol }) => {
          return symbol;
        })
    );

    const credits = (
      await this.prismaService.patSimplefinTransaction.findMany({
        orderBy: { postedAt: 'asc' },
        where: {
          postedAt: { lte: balanceDate },
          simplefinAccountId: simplefinAccount.id,
          status: 'STAGED',
          symbol: { in: [...dividendSymbols] },
          type: 'SECURITY_CREDIT'
        }
      })
    ).filter(({ id, symbol }) => {
      return !tradeTransactionIds.has(id) && !heldBackSales.has(symbol);
    });

    const firstActivityDates =
      credits.length > 0 && accountId
        ? await this.getFirstActivityDates({ accountId, userId: user.id })
        : {};

    const boughtSymbols = new Set(
      activitiesDto
        .filter(({ type }) => {
          return type === Type.BUY;
        })
        .map(({ symbol }) => {
          return symbol;
        })
    );

    for (const symbol of new Set(
      credits.map((credit) => {
        return credit.symbol;
      })
    )) {
      const creditsOfSymbol = credits.filter((credit) => {
        return credit.symbol === symbol;
      });

      const dividendsPerShare = await this.getDividendsPerShare({
        symbol,
        from: subDays(
          min(
            creditsOfSymbol.map(({ postedAt }) => {
              return postedAt;
            })
          ),
          DIVIDEND_PAYMENT_DELAY_IN_DAYS
        ),
        to: balanceDate
      });

      const activitiesOfSymbol = positionActivities.filter((activity) => {
        return activity.symbol === symbol;
      });

      // A position which this run opens starts at the date of the balance
      const firstActivityDate =
        firstActivityDates[symbol] ??
        (boughtSymbols.has(symbol) ? balanceDate : undefined);

      for (const credit of creditsOfSymbol) {
        const isDividend = isDividendPayment({
          activities: activitiesOfSymbol,
          amount: credit.amount,
          dividends: dividendsPerShare,
          postedAt: credit.postedAt,
          quantities: [currentQuantities[symbol] ?? 0, reportedShares[symbol]]
        });

        if (!isDividend) {
          if (
            credit.postedAt >=
            subDays(balanceDate, DIVIDEND_PAYMENT_DELAY_IN_DAYS)
          ) {
            summary.creditsUnexplained++;
          }
        } else if (
          // Waits for the real purchase dates, e.g. of a lot import, instead
          // of booking a dividend before the position exists
          !firstActivityDate ||
          credit.postedAt < startOfDay(firstActivityDate)
        ) {
          summary.dividendsWaiting++;
        } else {
          addDividend(credit);
        }
      }
    }

    summary.activitiesPlanned = activitiesDto.length;

    let failedSymbols = new Set<string>();

    if (activitiesDto.length > 0 && (accountId || isDryRun)) {
      const result = await this.importActivities({
        activitiesDto,
        user,
        isDryRun: isDryRun || !accountId
      });

      failedSymbols = result.failedSymbols;
      summary.activitiesImported = isDryRun ? 0 : result.importedCount;
      summary.symbolsFailed = failedSymbols.size;
    }

    if (isDryRun || !accountId) {
      return summary;
    }

    for (const symbol of failedSymbols) {
      heldBackSymbols.add(symbol);
    }

    const consumedIds = [...matchedTransactionIdsBySymbol.entries()]
      .filter(([symbol]) => {
        return !heldBackSymbols.has(symbol);
      })
      .flatMap(([, ids]) => {
        return ids;
      });

    if (consumedIds.length > 0) {
      await this.prismaService.patSimplefinTransaction.updateMany({
        data: { status: 'MAPPED' },
        where: { id: { in: consumedIds } }
      });
    }

    if (!isAccountHeldBack && summary.holdingsReported > 0) {
      await this.prismaService.patSimplefinTransaction.updateMany({
        data: { status: 'MAPPED' },
        where: {
          postedAt: { lte: subDays(balanceDate, SPLIT_GRACE_IN_DAYS) },
          simplefinAccountId: simplefinAccount.id,
          status: 'STAGED',
          symbol: { not: null, notIn: [...heldBackSymbols] },
          type: 'SPLIT'
        }
      });
    }

    return summary;
  }

  private async getOrCreateAccount({
    isDryRun,
    platformId,
    simplefinAccount,
    userId
  }: {
    isDryRun: boolean;
    platformId?: string;
    simplefinAccount: SimplefinAccount;
    userId: string;
  }): Promise<{
    accountId?: string;
    linkedAccount: SimplefinAccountSummary['linkedAccount'];
  }> {
    const link = await this.prismaService.patSimplefinAccount.findUnique({
      where: { id: simplefinAccount.id }
    });

    let accountId: string | undefined;

    if (link?.accountId) {
      const linkedAccount = await this.accountService.account({
        id_userId: { userId, id: link.accountId }
      });

      accountId = linkedAccount?.id;
    }

    const linkData = {
      userId,
      currency: simplefinAccount.currency,
      lastSeenAt: new Date(),
      name: simplefinAccount.name,
      orgDomain: simplefinAccount.org?.domain,
      orgName: simplefinAccount.org?.name
    };

    if (accountId) {
      await this.prismaService.patSimplefinAccount.update({
        data: linkData,
        where: { id: simplefinAccount.id }
      });

      return { accountId, linkedAccount: 'existing' };
    }

    if (isDryRun) {
      return { linkedAccount: 'would-create' };
    }

    // The link is written before the account, with the id the account will
    // get, so that a sync which is cut off in between creates the same
    // account the next time instead of a second one
    const newAccountId = link?.accountId ?? randomUUID();

    await this.prismaService.patSimplefinAccount.upsert({
      create: { ...linkData, accountId: newAccountId, id: simplefinAccount.id },
      update: { ...linkData, accountId: newAccountId },
      where: { id: simplefinAccount.id }
    });

    // The name stays editable in Ghostfolio: later syncs do not overwrite it
    const account = await this.accountService.createAccount({
      userId,
      data: {
        comment: 'Synced from SimpleFIN',
        currency: simplefinAccount.currency || 'USD',
        id: newAccountId,
        name: simplefinAccount.name,
        platform: platformId ? { connect: { id: platformId } } : undefined,
        user: { connect: { id: userId } }
      }
    });

    return { accountId: account.id, linkedAccount: 'created' };
  }

  /**
   * Remembers the names of the securities which the account holds, and gives
   * them together with the remembered names of the former symbols, e.g. of a
   * security sold in full, whose last dividend names a security which the
   * holdings no longer list
   */
  private async rememberSecurityNames({
    formerSymbols,
    simplefinAccount
  }: {
    formerSymbols: string[];
    simplefinAccount: SimplefinAccount;
  }): Promise<SecurityName[]> {
    const heldNames = getSecurityNames(simplefinAccount.holdings);

    // One row per symbol, even if several lots list it
    const namesBySymbol = new Map(
      heldNames.map(({ name, symbol }) => {
        return [symbol, name];
      })
    );

    for (const [symbol, name] of namesBySymbol) {
      await this.prismaService.patSimplefinSecurityName.upsert({
        create: { name, symbol, simplefinAccountId: simplefinAccount.id },
        update: { name },
        where: {
          simplefinAccountId_symbol: {
            symbol,
            simplefinAccountId: simplefinAccount.id
          }
        }
      });
    }

    const missingSymbols = [...new Set(formerSymbols)].filter((symbol) => {
      return !namesBySymbol.has(symbol);
    });

    if (missingSymbols.length === 0) {
      return heldNames;
    }

    const formerNames =
      await this.prismaService.patSimplefinSecurityName.findMany({
        select: { name: true, symbol: true },
        where: {
          simplefinAccountId: simplefinAccount.id,
          symbol: { in: missingSymbols }
        }
      });

    return mergeSecurityNames({ formerNames, heldNames });
  }

  private async getOrCreatePlatformId({
    platformName,
    platformUrl
  }: SimplefinConfig) {
    const platform =
      (await this.platformService.getPlatform({ url: platformUrl })) ??
      (await this.platformService.createPlatform({
        name: platformName,
        url: platformUrl
      }));

    return platform.id;
  }

  /**
   * The BUY and SELL activities per Yahoo symbol of the account, which give
   * its share counts. Splits are not applied, hence a split shows up as a
   * difference which the next sync reconciles.
   */
  private async getPositionActivities({
    accountId,
    userId
  }: {
    accountId: string;
    userId: string;
  }): Promise<PositionActivity[]> {
    const orders = await this.prismaService.order.findMany({
      select: {
        date: true,
        quantity: true,
        SymbolProfile: { select: { symbol: true } },
        type: true
      },
      where: {
        accountId,
        userId,
        SymbolProfile: { dataSource: DataSource.YAHOO },
        type: { in: [Type.BUY, Type.SELL] }
      }
    });

    return orders.map(({ date, quantity, SymbolProfile, type }) => {
      return {
        date,
        quantity,
        symbol: SymbolProfile.symbol,
        type: type === Type.BUY ? 'BUY' : 'SELL'
      };
    });
  }

  private async addMissingPrices(adjustments: HoldingAdjustment[]) {
    const missing = adjustments.filter(({ unitPrice }) => {
      return unitPrice === undefined;
    });

    if (missing.length === 0) {
      return;
    }

    const quotes = await this.dataProviderService.getQuotes({
      items: missing.map(({ symbol }) => {
        return { symbol, dataSource: DataSource.YAHOO };
      })
    });

    for (const adjustment of missing) {
      const marketPrice =
        quotes[
          getAssetProfileIdentifier({
            dataSource: DataSource.YAHOO,
            symbol: adjustment.symbol
          })
        ]?.marketPrice;

      if (marketPrice > 0) {
        adjustment.unitPrice = marketPrice;
      }
    }
  }

  /**
   * Symbols which a trade ticket sells in full in the Ghostfolio account, of
   * the tickets which Pat marked as placed since TRADE_MATCH_WINDOW_IN_DAYS
   * before the day of the balance, the days in which a trade of the sync can
   * lie. A ticket marked as placed after the balance counts too, so that a
   * balance which lags behind does not hold back the account.
   */
  private async findTicketSaleSymbols({
    accountId,
    balanceDate,
    userId
  }: {
    accountId: string;
    balanceDate: Date;
    userId: string;
  }) {
    const notBefore = subDays(
      startOfDay(balanceDate),
      TRADE_MATCH_WINDOW_IN_DAYS
    );

    const tickets = await this.prismaService.patTradeTicket.findMany({
      select: { legs: true, placedAt: true, status: true },
      where: { placedAt: { gte: notBefore }, status: 'PLACED', userId }
    });

    return getTicketSaleSymbols({ accountId, notBefore, tickets });
  }

  /**
   * A staged BUY or SELL transaction of the same symbol and quantity in the
   * days before the balance, which gives the trade its real date and price.
   */
  /**
   * The transaction of a trade which explains the change of a share count:
   * one which names the quantity, or else one which only names the security
   * (as Schwab sends them) whose amount gives a price near the market price
   */
  private async findMatchingTrade({
    adjustment,
    balanceDate,
    simplefinAccountId
  }: {
    adjustment: HoldingAdjustment;
    balanceDate: Date;
    simplefinAccountId: string;
  }): Promise<{ id: string; postedAt: Date; unitPrice: number } | undefined> {
    const candidates =
      await this.prismaService.patSimplefinTransaction.findMany({
        orderBy: { postedAt: 'desc' },
        where: {
          simplefinAccountId,
          postedAt: {
            gte: subDays(balanceDate, TRADE_MATCH_WINDOW_IN_DAYS),
            lte: balanceDate
          },
          status: 'STAGED',
          symbol: adjustment.symbol,
          type: {
            in:
              adjustment.type === 'BUY'
                ? ['BUY', 'SECURITY_DEBIT']
                : ['SELL', 'SECURITY_CREDIT']
          }
        }
      });

    const trade = candidates.find(({ quantity, type, unitPrice }) => {
      return (
        type === adjustment.type &&
        quantity !== null &&
        unitPrice !== null &&
        unitPrice > 0 &&
        Math.abs(quantity - adjustment.quantity) <= QUANTITY_TOLERANCE
      );
    });

    if (trade) {
      return trade;
    }

    let bestMatch: { id: string; postedAt: Date; unitPrice: number };

    for (const { amount, id, postedAt, type } of candidates) {
      if (type === adjustment.type) {
        continue;
      }

      const unitPrice = getImpliedUnitPrice({
        amount,
        quantity: adjustment.quantity,
        referencePrice: adjustment.unitPrice
      });

      if (
        unitPrice !== undefined &&
        (!bestMatch ||
          Math.abs(unitPrice - adjustment.unitPrice) <
            Math.abs(bestMatch.unitPrice - adjustment.unitPrice))
      ) {
        bestMatch = { id, postedAt, unitPrice };
      }
    }

    return bestMatch;
  }

  private async stageTransactions({
    securityNames,
    simplefinAccount
  }: {
    securityNames: SecurityName[];
    simplefinAccount: SimplefinAccount;
  }) {
    const transactionsByType: Record<string, number> = {};
    let transactionsNew = 0;

    for (const transaction of simplefinAccount.transactions ?? []) {
      if (transaction.pending) {
        continue;
      }

      const id = `${simplefinAccount.id}:${transaction.id}`;

      const existing =
        await this.prismaService.patSimplefinTransaction.findUnique({
          select: { id: true },
          where: { id }
        });

      if (existing) {
        continue;
      }

      const { quantity, symbol, type, unitPrice } = classifyTransaction(
        transaction,
        securityNames
      );

      await this.prismaService.patSimplefinTransaction.create({
        data: {
          id,
          quantity,
          symbol,
          type,
          unitPrice,
          amount: parseNumber(transaction.amount) ?? 0,
          description: transaction.description,
          memo: transaction.memo,
          payee: transaction.payee,
          postedAt: new Date(transaction.posted * 1000),
          simplefinAccountId: simplefinAccount.id,
          status: 'STAGED'
        }
      });

      transactionsNew++;
      transactionsByType[type] = (transactionsByType[type] ?? 0) + 1;
    }

    return { transactionsByType, transactionsNew };
  }

  private async getRequestCountOfLastDay() {
    const {
      _sum: { requestCount }
    } = await this.prismaService.patSimplefinSyncRun.aggregate({
      _sum: { requestCount: true },
      where: { startedAt: { gte: subDays(new Date(), 1) } }
    });

    return requestCount ?? 0;
  }

  /**
   * Gives a symbol to the staged transactions which name a known security,
   * e.g. those staged before the holdings were known
   */
  private async reclassifyStagedTransactions({
    securityNames,
    simplefinAccountId
  }: {
    securityNames: SecurityName[];
    simplefinAccountId: string;
  }) {
    if (securityNames.length === 0) {
      return 0;
    }

    const transactions =
      await this.prismaService.patSimplefinTransaction.findMany({
        select: {
          amount: true,
          description: true,
          id: true,
          memo: true,
          payee: true
        },
        where: {
          simplefinAccountId,
          status: 'STAGED',
          symbol: null,
          type: { in: ['INTEREST', 'OTHER'] }
        }
      });

    let count = 0;

    for (const { amount, description, id, memo, payee } of transactions) {
      const { quantity, symbol, type, unitPrice } = classifyTransaction(
        {
          amount: String(amount),
          description: description ?? undefined,
          memo: memo ?? undefined,
          payee: payee ?? undefined
        },
        securityNames
      );

      if (!symbol) {
        continue;
      }

      await this.prismaService.patSimplefinTransaction.update({
        data: { quantity, symbol, type, unitPrice },
        where: { id }
      });

      count++;
    }

    return count;
  }

  private async getFirstActivityDates({
    accountId,
    userId
  }: {
    accountId: string;
    userId: string;
  }) {
    const orders = await this.prismaService.order.findMany({
      orderBy: { date: 'asc' },
      select: { date: true, SymbolProfile: { select: { symbol: true } } },
      where: {
        accountId,
        userId,
        SymbolProfile: { dataSource: DataSource.YAHOO },
        type: Type.BUY
      }
    });

    const firstActivityDates: Record<string, Date> = {};

    for (const { date, SymbolProfile } of orders) {
      firstActivityDates[SymbolProfile.symbol] ??= date;
    }

    return firstActivityDates;
  }

  private async getDividendsPerShare({
    from,
    symbol,
    to
  }: {
    from: Date;
    symbol: string;
    to: Date;
  }): Promise<DividendPerShare[]> {
    try {
      const dividends = await this.dataProviderService.getDividends({
        from,
        symbol,
        to,
        dataSource: DataSource.YAHOO,
        granularity: 'day'
      });

      return Object.entries(dividends)
        .filter(([, { marketPrice }]) => {
          return marketPrice > 0;
        })
        .map(([date, { marketPrice }]) => {
          return { date: parseISO(date), dividendPerShare: marketPrice };
        });
    } catch (error) {
      this.logger.warn(
        `Dividends of ${symbol} are unavailable: ${maskDigits((error as Error)?.message ?? String(error))}`
      );

      return [];
    }
  }

  private async getStartDate({ lookbackDays }: SimplefinConfig) {
    const lastWritingRun =
      await this.prismaService.patSimplefinSyncRun.findFirst({
        orderBy: { startedAt: 'desc' },
        where: {
          dryRun: false,
          status: { in: ['SUCCEEDED', 'SUCCEEDED_WITH_WARNINGS'] }
        }
      });

    const earliest = subDays(new Date(), INITIAL_HISTORY_IN_DAYS);

    if (!lastWritingRun) {
      return earliest;
    }

    const startDate = subDays(lastWritingRun.startedAt, lookbackDays);

    return startDate < earliest ? earliest : startDate;
  }

  /**
   * Imports the activities of an account in one batch. If the import refuses
   * the batch, e.g. because one ticker cannot be resolved, it imports them
   * per symbol instead, so that one bad symbol holds back only itself.
   */
  private async importActivities({
    activitiesDto,
    isDryRun,
    user
  }: {
    activitiesDto: CreateOrderDto[];
    isDryRun: boolean;
    user: UserWithSettings;
  }) {
    const importService = await this.getImportService(user);
    const failedSymbols = new Set<string>();

    const importBatch = (batch: CreateOrderDto[]) => {
      return importService.import({
        isDryRun,
        user,
        accountsWithBalancesDto: [],
        activitiesDto: batch,
        assetProfilesWithMarketDataDto: [],
        platformsDto: [],
        tagsDto: []
      });
    };

    try {
      const imported = await importBatch(activitiesDto);

      return { failedSymbols, importedCount: imported.length };
    } catch (error) {
      this.logger.warn(
        `Import of a batch failed, retrying per symbol: ${maskDigits((error as Error)?.message ?? String(error))}`
      );
    }

    let importedCount = 0;

    for (const symbol of new Set(
      activitiesDto.map((activity) => {
        return activity.symbol;
      })
    )) {
      try {
        const imported = await importBatch(
          activitiesDto.filter((activity) => {
            return activity.symbol === symbol;
          })
        );

        importedCount += imported.length;
      } catch {
        failedSymbols.add(symbol);
      }
    }

    return { failedSymbols, importedCount };
  }

  /**
   * The ImportService depends on the request-scoped PortfolioService. Injected
   * into the constructor, it would make this service request-scoped as well,
   * and Nest would then register neither the cron job nor the startup hook.
   * Hence it is resolved per sync, with a request that carries the user.
   */
  private async getImportService(user: UserWithSettings) {
    const contextId = ContextIdFactory.create();

    this.moduleRef.registerRequestByContextId({ user }, contextId);

    return this.moduleRef.resolve(ImportService, contextId, { strict: false });
  }
}
