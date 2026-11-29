/**
 * Fork (prob32/ghostfolio_PSR): daily sync from SimpleFIN Bridge into the
 * portfolio of one Ghostfolio user.
 *
 * Per SimpleFIN account it
 * 1. links (or creates) a Ghostfolio account,
 * 2. sets the cash balance (balance minus the market value of the holdings),
 * 3. stages the new transactions and classifies them,
 * 4. reconciles the share count per symbol with BUY and SELL activities,
 *    using the date and price of a matching trade transaction where there is
 *    one, books a forward stock split as a BUY at a unit price of 0, and
 *    imports dividends of held symbols.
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
import { Cron } from '@nestjs/schedule';
import { DataSource, Prisma, Type } from '@prisma/client';
import { format, subDays } from 'date-fns';

import { SimplefinClientService } from './simplefin-client.service';
import { getSimplefinConfig, SimplefinConfig } from './simplefin.config';
import {
  aggregateHoldings,
  applySplits,
  classifyTransaction,
  getCashBalance,
  getHoldingAdjustments,
  isAccountIncluded,
  isSuspiciousLiquidation,
  maskDigits,
  parseNumber,
  QUANTITY_TOLERANCE
} from './simplefin.helper';
import type {
  HoldingAdjustment,
  SimplefinAccount
} from './simplefin.interfaces';

export const SIMPLEFIN_CRON_JOB_NAME = 'pat-simplefin-sync';

const COMMENT_RECONCILE = 'SimpleFIN: reconciled share count';
const COMMENT_TRADE = 'SimpleFIN: trade';
const COMMENT_DIVIDEND = 'SimpleFIN: dividend';
const COMMENT_SPLIT = 'SimpleFIN: stock split';

/** Days a trade transaction may lie before the day of the balance */
const TRADE_MATCH_WINDOW_IN_DAYS = 10;

/** Days a stock split transaction is taken into account */
const SPLIT_WINDOW_IN_DAYS = 30;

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
  cashBalanceKnown: boolean;
  dividends: number;
  holdingsProvided: boolean;
  holdingsReported: number;
  holdingsUnusable: number;
  linkedAccount: 'created' | 'existing' | 'would-create';
  sells: number;
  sellsWithoutPrice: number;
  splits: number;
  splitsNeedingReview: number;
  suspiciousLiquidation: boolean;
  tradesMatched: number;
  transactionsNew: number;
  transactionsByType: Record<string, number>;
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
    private readonly simplefinClientService: SimplefinClientService,
    private readonly userService: UserService
  ) {}

  public onApplicationBootstrap() {
    const config = getSimplefinConfig();

    if (!config.enabled || !config.syncOnStartup) {
      return;
    }

    // The request budget keeps a container which restarts in a loop from
    // using up the requests of SimpleFIN
    setTimeout(() => {
      void this.runConfiguredSync('startup');
    }, STARTUP_DELAY_IN_MILLISECONDS);
  }

  @Cron(getSimplefinConfig().cron, {
    name: SIMPLEFIN_CRON_JOB_NAME,
    timeZone: 'UTC'
  })
  public async runScheduledSync() {
    await this.runConfiguredSync('cron');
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

    this.isRunning = true;

    const run = await this.prismaService.patSimplefinSyncRun.create({
      data: { trigger, dryRun: isDryRun, status: 'RUNNING' }
    });

    try {
      const startDate = await this.getStartDate(config);

      const accountSet = await this.simplefinClientService.getAccounts({
        startDate,
        accessUrlFile: config.accessUrlFile
      });

      await this.prismaService.patSimplefinSyncRun.update({
        data: { requestCount: 1 },
        where: { id: run.id }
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

        const accountSummary = await this.syncAccount({
          isDryRun,
          platformId,
          simplefinAccount,
          user
        });

        hasProblems =
          hasProblems ||
          accountSummary.suspiciousLiquidation ||
          accountSummary.sellsWithoutPrice > 0 ||
          accountSummary.splitsNeedingReview > 0;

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
    } finally {
      this.isRunning = false;
    }
  }

  private async runConfiguredSync(trigger: SimplefinSyncTrigger) {
    const config = getSimplefinConfig();

    if (!config.enabled) {
      return;
    }

    try {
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

    if (!isDryRun && accountId && cashBalance !== undefined) {
      await this.accountBalanceService.createOrUpdateAccountBalance({
        accountId,
        balance: cashBalance,
        date: format(balanceDate, DATE_FORMAT),
        userId: user.id
      });
    }

    const { transactionsByType, transactionsNew } =
      await this.stageTransactions(simplefinAccount);

    const summary: SimplefinAccountSummary = {
      linkedAccount,
      accountName: maskDigits(simplefinAccount.name),
      transactionsByType,
      transactionsNew,
      activitiesImported: 0,
      activitiesPlanned: 0,
      buys: 0,
      cashBalanceKnown: cashBalance !== undefined,
      dividends: 0,
      holdingsProvided: Array.isArray(simplefinAccount.holdings),
      holdingsReported: 0,
      holdingsUnusable: 0,
      sells: 0,
      sellsWithoutPrice: 0,
      splits: 0,
      splitsNeedingReview: 0,
      suspiciousLiquidation: false,
      tradesMatched: 0
    };

    const currentQuantities = accountId
      ? await this.getCurrentQuantities({ accountId, userId: user.id })
      : {};

    let adjustments: HoldingAdjustment[] = [];
    let splitTransactions: { id: string; symbol: string }[] = [];

    // Without a holdings list there is nothing to reconcile against: an
    // account which reports none must not be read as "sold everything"
    if (summary.holdingsProvided && simplefinAccount.holdings.length > 0) {
      const { holdings, unusable } = aggregateHoldings(
        simplefinAccount.holdings
      );

      summary.holdingsReported = holdings.length;
      summary.holdingsUnusable = unusable.length;

      adjustments = getHoldingAdjustments({ currentQuantities, holdings });

      if (isSuspiciousLiquidation({ adjustments, currentQuantities })) {
        summary.suspiciousLiquidation = true;
        adjustments = [];
      }

      splitTransactions =
        await this.prismaService.patSimplefinTransaction.findMany({
          select: { id: true, symbol: true },
          where: {
            postedAt: { gte: subDays(balanceDate, SPLIT_WINDOW_IN_DAYS) },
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

      adjustments = adjustmentsWithSplits;
      summary.splitsNeedingReview = splitsNeedingReview;
    }

    await this.addMissingPrices(adjustments);

    const activitiesDto: CreateOrderDto[] = [];
    const matchedTransactionIds: string[] = [];

    for (const adjustment of adjustments) {
      if (adjustment.unitPrice === undefined) {
        summary.sellsWithoutPrice++;
        continue;
      }

      if (adjustment.isSplit) {
        activitiesDto.push({
          accountId,
          comment: COMMENT_SPLIT,
          currency: simplefinAccount.currency || 'USD',
          dataSource: DataSource.YAHOO,
          date: balanceDate.toISOString(),
          fee: 0,
          quantity: adjustment.quantity,
          symbol: adjustment.symbol,
          type: Type.BUY,
          unitPrice: 0
        });

        matchedTransactionIds.push(
          ...splitTransactions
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
        matchedTransactionIds.push(trade.id);
        summary.tradesMatched++;
      }

      activitiesDto.push({
        accountId,
        comment: trade ? COMMENT_TRADE : COMMENT_RECONCILE,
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

    const heldSymbols = new Set([
      ...Object.keys(currentQuantities),
      ...adjustments
        .filter(({ type }) => type === 'BUY')
        .map(({ symbol }) => symbol)
    ]);

    const dividends = await this.prismaService.patSimplefinTransaction.findMany(
      {
        where: {
          simplefinAccountId: simplefinAccount.id,
          status: 'STAGED',
          symbol: { in: [...heldSymbols] },
          type: 'DIVIDEND'
        }
      }
    );

    for (const dividend of dividends) {
      if (dividend.amount <= 0) {
        continue;
      }

      activitiesDto.push({
        accountId,
        comment: COMMENT_DIVIDEND,
        currency: simplefinAccount.currency || 'USD',
        dataSource: DataSource.YAHOO,
        date: dividend.postedAt.toISOString(),
        fee: 0,
        quantity: 1,
        symbol: dividend.symbol,
        type: Type.DIVIDEND,
        unitPrice: dividend.amount
      });

      summary.dividends++;
    }

    summary.activitiesPlanned = activitiesDto.length;

    if (activitiesDto.length > 0 && (accountId || isDryRun)) {
      const importService = await this.getImportService(user);
      const imported = await importService.import({
        activitiesDto,
        user,
        accountsWithBalancesDto: [],
        assetProfilesWithMarketDataDto: [],
        isDryRun: isDryRun || !accountId,
        platformsDto: [],
        tagsDto: []
      });

      summary.activitiesImported = isDryRun ? 0 : imported.length;

      if (!isDryRun) {
        await this.prismaService.patSimplefinTransaction.updateMany({
          data: { status: 'MAPPED' },
          where: {
            id: {
              in: [...dividends.map(({ id }) => id), ...matchedTransactionIds]
            }
          }
        });
      }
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

    // The name stays editable in Ghostfolio: later syncs do not overwrite it
    const account = await this.accountService.createAccount({
      userId,
      data: {
        comment: 'Synced from SimpleFIN',
        currency: simplefinAccount.currency || 'USD',
        name: simplefinAccount.name,
        platform: platformId ? { connect: { id: platformId } } : undefined,
        user: { connect: { id: userId } }
      }
    });

    await this.prismaService.patSimplefinAccount.upsert({
      create: { ...linkData, accountId: account.id, id: simplefinAccount.id },
      update: { ...linkData, accountId: account.id },
      where: { id: simplefinAccount.id }
    });

    return { accountId: account.id, linkedAccount: 'created' };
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
   * Share count per Yahoo symbol from the BUY and SELL activities of the
   * account. Splits are not applied, hence a split shows up as a difference
   * which the next sync reconciles.
   */
  private async getCurrentQuantities({
    accountId,
    userId
  }: {
    accountId: string;
    userId: string;
  }) {
    const orders = await this.prismaService.order.findMany({
      select: {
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

    const quantities: Record<string, number> = {};

    for (const { quantity, SymbolProfile, type } of orders) {
      quantities[SymbolProfile.symbol] =
        (quantities[SymbolProfile.symbol] ?? 0) +
        (type === Type.BUY ? quantity : -quantity);
    }

    return quantities;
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
   * A staged BUY or SELL transaction of the same symbol and quantity in the
   * days before the balance, which gives the trade its real date and price.
   */
  private async findMatchingTrade({
    adjustment,
    balanceDate,
    simplefinAccountId
  }: {
    adjustment: HoldingAdjustment;
    balanceDate: Date;
    simplefinAccountId: string;
  }) {
    const candidates =
      await this.prismaService.patSimplefinTransaction.findMany({
        orderBy: { postedAt: 'desc' },
        where: {
          simplefinAccountId,
          postedAt: { gte: subDays(balanceDate, TRADE_MATCH_WINDOW_IN_DAYS) },
          status: 'STAGED',
          symbol: adjustment.symbol,
          type: adjustment.type
        }
      });

    return candidates.find(({ quantity, unitPrice }) => {
      return (
        quantity !== null &&
        unitPrice !== null &&
        unitPrice > 0 &&
        Math.abs(quantity - adjustment.quantity) <= QUANTITY_TOLERANCE
      );
    });
  }

  private async stageTransactions(simplefinAccount: SimplefinAccount) {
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

      const { quantity, symbol, type, unitPrice } =
        classifyTransaction(transaction);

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
