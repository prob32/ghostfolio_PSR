import { ImportService } from '@ghostfolio/api/services/import/import.service';

import { Scope } from '@nestjs/common';
import {
  PARAMTYPES_METADATA,
  SCOPE_OPTIONS_METADATA,
  SELF_DECLARED_DEPS_METADATA
} from '@nestjs/common/constants';
import { REQUEST } from '@nestjs/core';

import { SimplefinSyncService } from './simplefin-sync.service';
import { classifyTransaction } from './simplefin.helper';

/**
 * Walks the constructor dependencies of a class like Nest does and gives the
 * paths to request-scoped providers. Nest registers neither the @Cron job nor
 * the lifecycle hooks of a provider whose dependency tree is not static.
 */
function findRequestScopedDependencies(
  type: unknown,
  path: string[] = [],
  seen = new Set<unknown>()
): string[] {
  if (typeof type !== 'function' || seen.has(type)) {
    return [];
  }

  seen.add(type);

  const currentPath = [...path, type.name];
  const selfDeclaredDependencies: { index: number; param: unknown }[] =
    Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, type) ?? [];
  const scope = Reflect.getMetadata(SCOPE_OPTIONS_METADATA, type)?.scope;

  if (
    scope === Scope.REQUEST ||
    selfDeclaredDependencies.some(({ param }) => {
      return param === REQUEST;
    })
  ) {
    return [currentPath.join(' -> ')];
  }

  const parameterTypes: unknown[] =
    Reflect.getMetadata(PARAMTYPES_METADATA, type) ?? [];

  return parameterTypes.flatMap((parameterType, index) => {
    const dependency =
      selfDeclaredDependencies.find((selfDeclaredDependency) => {
        return selfDeclaredDependency.index === index;
      })?.param ?? parameterType;

    return findRequestScopedDependencies(dependency, currentPath, seen);
  });
}

function createService({
  accounts = [] as unknown[],
  getAccounts
}: {
  accounts?: unknown[];
  getAccounts?: jest.Mock;
} = {}) {
  const calls: string[] = [];

  const accountBalanceService = {
    createOrUpdateAccountBalance: jest.fn().mockResolvedValue(undefined)
  };

  const prismaService = {
    patSimplefinSecurityName: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({})
    },
    patSimplefinTransaction: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 })
    },
    patSimplefinSyncRun: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { requestCount: 0 } }),
      create: jest.fn().mockResolvedValue({ id: 'run' }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn().mockImplementation(({ data }) => {
        calls.push(`update:${Object.keys(data).sort().join(',')}`);

        return Promise.resolve({ id: 'run', ...data });
      })
    },
    patTradeTicket: {
      findMany: jest.fn().mockResolvedValue([])
    },
    platform: {}
  };

  const schedulerRegistry = { addCronJob: jest.fn() };

  const simplefinClientService = {
    getAccounts:
      getAccounts ??
      jest.fn().mockImplementation(() => {
        calls.push('getAccounts');

        return Promise.resolve({ accounts, errors: [] });
      })
  };

  const service = new SimplefinSyncService(
    accountBalanceService as any,
    undefined,
    undefined,
    undefined,
    undefined,
    prismaService as any,
    schedulerRegistry as any,
    simplefinClientService as any,
    { user: jest.fn().mockResolvedValue({ id: 'user' }) } as any
  );

  return {
    accountBalanceService,
    calls,
    prismaService,
    schedulerRegistry,
    service,
    simplefinClientService
  };
}

/** Runs syncAccount for a live run against the given Ghostfolio positions */
async function syncAccountLive({
  credits = [],
  currentQuantities = {},
  dividendsPerShare = [],
  firstActivityDates = {},
  holdings,
  marketPrice,
  positionActivities,
  tickets = []
}: {
  credits?: { amount: number; id: string; postedAt: Date; symbol: string }[];
  currentQuantities?: Record<string, number>;
  dividendsPerShare?: { date: Date; dividendPerShare: number }[];
  firstActivityDates?: Record<string, Date>;
  holdings?: unknown[];
  /** Quote which prices the adjustments without a price */
  marketPrice?: number;
  /** BUY and SELL activities, by default one BUY per current quantity */
  positionActivities?: {
    date: Date;
    quantity: number;
    symbol: string;
    type: 'BUY' | 'SELL';
  }[];
  tickets?: unknown[];
}) {
  const { accountBalanceService, prismaService, service } = createService();

  prismaService.patSimplefinTransaction.findMany.mockImplementation(
    ({ where }) => {
      return Promise.resolve(
        where.type === 'SECURITY_CREDIT'
          ? credits.filter(({ symbol }) => {
              return !where.symbol?.in || where.symbol.in.includes(symbol);
            })
          : []
      );
    }
  );
  prismaService.patTradeTicket.findMany.mockResolvedValue(tickets);
  jest
    .spyOn(service as any, 'getDividendsPerShare')
    .mockResolvedValue(dividendsPerShare);
  jest
    .spyOn(service as any, 'getFirstActivityDates')
    .mockResolvedValue(firstActivityDates);

  jest.spyOn(service as any, 'getOrCreateAccount').mockResolvedValue({
    accountId: 'account',
    linkedAccount: 'existing'
  });
  jest.spyOn(service as any, 'getPositionActivities').mockResolvedValue(
    positionActivities ??
      Object.entries(currentQuantities).map(([symbol, quantity]) => {
        return {
          quantity,
          symbol,
          date: new Date('2020-01-01T00:00:00Z'),
          type: 'BUY'
        };
      })
  );
  jest
    .spyOn(service as any, 'stageTransactions')
    .mockResolvedValue({ transactionsByType: {}, transactionsNew: 0 });
  jest
    .spyOn(service as any, 'addMissingPrices')
    .mockImplementation((adjustments: { unitPrice?: number }[]) => {
      for (const adjustment of adjustments) {
        adjustment.unitPrice ??= marketPrice;
      }

      return Promise.resolve();
    });
  jest.spyOn(service as any, 'findMatchingTrade').mockResolvedValue(undefined);
  jest
    .spyOn(service as any, 'importActivities')
    .mockImplementation(({ activitiesDto }: { activitiesDto: unknown[] }) => {
      return Promise.resolve({
        failedSymbols: new Set(),
        importedCount: activitiesDto.length
      });
    });

  const importActivities = jest.spyOn(service as any, 'importActivities');

  const summary = await (service as any).syncAccount({
    isDryRun: false,
    simplefinAccount: { ...schwabAccount('1'), balance: '1000', holdings },
    user: { id: 'user' }
  });

  const activities: any[] = importActivities.mock.calls[0]?.[0]
    ? (importActivities.mock.calls[0][0] as any).activitiesDto
    : [];

  return { accountBalanceService, activities, prismaService, summary };
}

/** 2023-11-14, the date of the balance of schwabAccount */
const balanceDate = new Date(1_700_000_000 * 1000);

const schwabAccount = (id: string) => {
  return {
    id,
    balance: '1',
    'balance-date': 1_700_000_000,
    currency: 'USD',
    name: `Individual ...${id}`,
    org: { domain: 'schwab.com', name: 'Charles Schwab' }
  };
};

describe('SimplefinSyncService', () => {
  const environment = process.env;

  beforeEach(() => {
    process.env = {
      ...environment,
      SIMPLEFIN_DRY_RUN: 'true',
      SIMPLEFIN_USER_ID: 'user'
    };
  });

  afterEach(() => {
    process.env = environment;
    jest.restoreAllMocks();
  });

  it('refuses a second sync while one runs, before any await', async () => {
    let release: () => void;

    const getAccounts = jest.fn().mockImplementation(() => {
      return new Promise((resolve) => {
        release = () => resolve({ accounts: [], errors: [] });
      });
    });

    const { service } = createService({ getAccounts });

    const first = service.sync({ dryRun: true, trigger: 'manual' });
    const second = service.sync({ dryRun: true, trigger: 'manual' });

    await expect(second).rejects.toThrow('already running');

    // Let the first sync reach the request, then finish it
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await first;

    expect(getAccounts).toHaveBeenCalledTimes(1);
  });

  it('frees the lock if creating the run fails', async () => {
    const { prismaService, service } = createService();

    prismaService.patSimplefinSyncRun.create.mockRejectedValueOnce(
      new Error('database unavailable')
    );

    await expect(
      service.sync({ dryRun: true, trigger: 'manual' })
    ).rejects.toThrow('database unavailable');

    await expect(
      service.sync({ dryRun: true, trigger: 'manual' })
    ).resolves.toMatchObject({ status: 'SUCCEEDED' });
  });

  it('counts the request before it is sent, so that a failure counts too', async () => {
    const calls: string[] = [];

    const getAccounts = jest.fn().mockImplementation(() => {
      calls.push('getAccounts');

      return Promise.reject(new Error('timeout'));
    });

    const { prismaService, service } = createService({ getAccounts });

    prismaService.patSimplefinSyncRun.update.mockImplementation(({ data }) => {
      calls.push(`update:${Object.keys(data).sort().join(',')}`);

      return Promise.resolve({ id: 'run', ...data });
    });

    await expect(
      service.sync({ dryRun: true, trigger: 'manual' })
    ).resolves.toMatchObject({ status: 'FAILED' });

    expect(calls.slice(0, 2)).toEqual(['update:requestCount', 'getAccounts']);
  });

  it('syncs the other accounts if one fails', async () => {
    const { service } = createService({
      accounts: [schwabAccount('1'), schwabAccount('2')]
    });

    jest
      .spyOn(service as any, 'syncAccount')
      .mockRejectedValueOnce(new Error('Symbol 1234 cannot be resolved'))
      .mockResolvedValueOnce({ accountName: 'second', symbolsFailed: 0 });

    const run = await service.sync({ dryRun: true, trigger: 'manual' });

    expect(run.status).toBe('SUCCEEDED_WITH_WARNINGS');
    expect((run.summary as any).accounts).toEqual([
      expect.objectContaining({
        error: 'Symbol •••• cannot be resolved'
      }),
      expect.objectContaining({ accountName: 'second' })
    ]);
  });

  it('imports per symbol if the batch is refused, holding back only the bad symbol', async () => {
    const { service } = createService();

    const importService = {
      import: jest.fn().mockImplementation(({ activitiesDto }) => {
        if (
          activitiesDto.some(({ symbol }) => {
            return symbol === 'BAD';
          })
        ) {
          return Promise.reject(new Error('BAD cannot be resolved'));
        }

        return Promise.resolve(activitiesDto);
      })
    };

    jest
      .spyOn(service as any, 'getImportService')
      .mockResolvedValue(importService);

    const result = await (service as any).importActivities({
      activitiesDto: [
        { symbol: 'VTI' },
        { symbol: 'BAD' },
        { symbol: 'VTI' },
        { symbol: 'VXUS' }
      ],
      isDryRun: false,
      user: { id: 'user' }
    });

    expect(result).toEqual({
      failedSymbols: new Set(['BAD']),
      importedCount: 3
    });
  });

  it('writes the cash when the holdings are complete', async () => {
    const { accountBalanceService, summary } = await syncAccountLive({
      currentQuantities: { VTI: 4 },
      holdings: [{ market_value: '400', shares: '4', symbol: 'VTI' }]
    });

    expect(summary.cashHeldBack).toBe(false);
    expect(
      accountBalanceService.createOrUpdateAccountBalance
    ).toHaveBeenCalledWith(expect.objectContaining({ balance: 600 }));
  });

  it('holds back the cash without holdings while positions are held', async () => {
    for (const holdings of [undefined, []]) {
      const { accountBalanceService, summary } = await syncAccountLive({
        holdings,
        currentQuantities: { VTI: 4 }
      });

      expect(summary.cashHeldBack).toBe(true);
      expect(
        accountBalanceService.createOrUpdateAccountBalance
      ).not.toHaveBeenCalled();
    }
  });

  it('holds back the cash of a suspicious liquidation', async () => {
    const { accountBalanceService, summary } = await syncAccountLive({
      currentQuantities: { BND: 3, VTI: 4, VXUS: 5 },
      holdings: [{ market_value: '400', shares: '4', symbol: 'VTI' }]
    });

    expect(summary.suspiciousLiquidation).toBe(true);
    expect(summary.cashHeldBack).toBe(true);
    expect(
      accountBalanceService.createOrUpdateAccountBalance
    ).not.toHaveBeenCalled();
  });

  describe('with a trade ticket which sells most of the account', () => {
    // 6 of the 10 symbols of the account are sold in full and 3 others
    // are bought
    const sold = ['A', 'B', 'C', 'D', 'E', 'F'];
    const kept = ['G', 'H', 'I', 'J'];
    const bought = ['K', 'L', 'M'];

    const currentQuantities = Object.fromEntries(
      [...sold, ...kept].map((symbol) => {
        return [symbol, 10];
      })
    );

    const holding = (symbol: string) => {
      return { cost_basis: '50', market_value: '10', shares: '10', symbol };
    };

    const ticket = (overrides: Record<string, unknown> = {}) => {
      return {
        legs: sold.map((symbol) => {
          return {
            symbol,
            accountId: 'account',
            action: 'SELL',
            dataSource: 'YAHOO',
            orderType: 'LIMIT',
            sizing: { type: 'ALL' },
            timeInForce: 'DAY'
          };
        }),
        placedAt: balanceDate,
        status: 'PLACED',
        ...overrides
      };
    };

    it('books the trades once Pat placed the ticket', async () => {
      const { accountBalanceService, activities, prismaService, summary } =
        await syncAccountLive({
          currentQuantities,
          holdings: [...kept, ...bought].map(holding),
          marketPrice: 1,
          tickets: [ticket()]
        });

      // Tickets marked as placed since 10 days before the day of the balance
      expect(prismaService.patTradeTicket.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            placedAt: { gte: new Date('2023-11-04T00:00:00Z') },
            status: 'PLACED',
            userId: 'user'
          }
        })
      );
      expect(summary.suspiciousLiquidation).toBe(false);
      expect(summary.cashHeldBack).toBe(false);
      expect(summary.fullSalesByTicket).toBe(6);
      expect(
        accountBalanceService.createOrUpdateAccountBalance
      ).toHaveBeenCalledWith(expect.objectContaining({ balance: 930 }));

      const symbolsOf = (type: string) => {
        return activities
          .filter((activity) => {
            return activity.type === type;
          })
          .map(({ symbol }) => {
            return symbol;
          })
          .sort();
      };

      expect(symbolsOf('SELL')).toEqual(sold);
      expect(symbolsOf('BUY')).toEqual(bought);

      // A new position starts from its cost basis per share
      expect(
        activities.find(({ symbol }) => {
          return symbol === 'K';
        })
      ).toEqual(expect.objectContaining({ quantity: 10, unitPrice: 5 }));
    });

    it('holds back the account while the ticket is only approved', async () => {
      const { accountBalanceService, activities, summary } =
        await syncAccountLive({
          currentQuantities,
          holdings: [...kept, ...bought].map(holding),
          marketPrice: 1,
          tickets: [ticket({ placedAt: null, status: 'APPROVED' })]
        });

      expect(summary.suspiciousLiquidation).toBe(true);
      expect(summary.cashHeldBack).toBe(true);
      expect(summary.fullSalesByTicket).toBe(0);
      expect(activities).toEqual([]);
      expect(
        accountBalanceService.createOrUpdateAccountBalance
      ).not.toHaveBeenCalled();
    });

    it('still holds back a day on which most of the other holdings are missing', async () => {
      const { activities, summary } = await syncAccountLive({
        currentQuantities,
        holdings: ['G', ...bought].map(holding),
        marketPrice: 1,
        tickets: [ticket()]
      });

      expect(summary.suspiciousLiquidation).toBe(true);
      expect(summary.cashHeldBack).toBe(true);
      expect(summary.fullSalesByTicket).toBe(6);
      expect(activities).toEqual([]);
    });
  });

  it('writes the cash of an account which holds nothing yet', async () => {
    const { accountBalanceService, summary } = await syncAccountLive({
      currentQuantities: {},
      holdings: []
    });

    expect(summary.cashHeldBack).toBe(false);
    expect(
      accountBalanceService.createOrUpdateAccountBalance
    ).toHaveBeenCalledWith(expect.objectContaining({ balance: 1000 }));
  });

  it('creates the same account again after a sync was cut off', async () => {
    const { prismaService, service } = createService();

    const links = new Map<string, { accountId: string }>();

    Object.assign(prismaService, {
      patSimplefinAccount: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          return Promise.resolve(links.get(where.id) ?? null);
        }),
        upsert: jest.fn().mockImplementation(({ create, where }) => {
          links.set(where.id, { accountId: create.accountId });

          return Promise.resolve(create);
        })
      }
    });

    const createAccount = jest
      .fn()
      .mockRejectedValueOnce(new Error('cut off'))
      .mockImplementation(({ data }) => {
        return Promise.resolve({ id: data.id });
      });

    Object.assign(service, {
      accountService: {
        account: jest.fn().mockResolvedValue(null),
        createAccount
      }
    });

    const parameters = {
      isDryRun: false,
      simplefinAccount: schwabAccount('1'),
      userId: 'user'
    };

    await expect(
      (service as any).getOrCreateAccount(parameters)
    ).rejects.toThrow('cut off');

    const { accountId } = await (service as any).getOrCreateAccount(parameters);

    expect(accountId).toBe(links.get('1').accountId);
    expect(createAccount.mock.calls[0][0].data.id).toBe(accountId);
    expect(createAccount.mock.calls[1][0].data.id).toBe(accountId);
  });

  describe('credits which only name the security', () => {
    const holdings = [{ market_value: '1000', shares: '10', symbol: 'VTI' }];

    const credit = {
      amount: 8.5,
      id: 'credit',
      postedAt: new Date('2023-11-10T00:00:00Z'),
      symbol: 'VTI'
    };

    it('books a credit as a dividend when the market data explains it', async () => {
      const { activities, summary } = await syncAccountLive({
        holdings,
        credits: [credit],
        currentQuantities: { VTI: 10 },
        dividendsPerShare: [
          { date: new Date('2023-11-06T00:00:00Z'), dividendPerShare: 0.85 }
        ],
        firstActivityDates: { VTI: new Date('2023-01-03T00:00:00Z') }
      });

      expect(summary.dividends).toBe(1);
      expect(activities).toEqual([
        expect.objectContaining({
          comment: expect.stringMatching(
            /^SimpleFIN: dividend \([0-9a-f]{8}\)$/
          ),
          symbol: 'VTI',
          type: 'DIVIDEND',
          unitPrice: 8.5
        })
      ]);
    });

    it('leaves a credit which the market data does not explain', async () => {
      const { activities, summary } = await syncAccountLive({
        holdings,
        credits: [{ ...credit, amount: 120 }],
        currentQuantities: { VTI: 10 },
        dividendsPerShare: [
          { date: new Date('2023-11-06T00:00:00Z'), dividendPerShare: 0.85 }
        ],
        firstActivityDates: { VTI: new Date('2023-01-03T00:00:00Z') }
      });

      expect(summary.dividends).toBe(0);
      expect(summary.creditsUnexplained).toBe(1);
      expect(activities).toEqual([]);
    });

    it('waits with a dividend paid before the first activity', async () => {
      const { activities, summary } = await syncAccountLive({
        holdings,
        credits: [credit],
        currentQuantities: { VTI: 10 },
        dividendsPerShare: [
          { date: new Date('2023-11-06T00:00:00Z'), dividendPerShare: 0.85 }
        ],
        firstActivityDates: { VTI: balanceDate }
      });

      expect(summary.dividendsWaiting).toBe(1);
      expect(activities).toEqual([]);
    });

    it('books a dividend paid in the sync which sells shares of its symbol', async () => {
      const { activities, summary } = await syncAccountLive({
        credits: [credit],
        currentQuantities: { VTI: 10, VXUS: 1, VEA: 1, VWO: 1 },
        dividendsPerShare: [
          { date: new Date('2023-11-06T00:00:00Z'), dividendPerShare: 0.85 }
        ],
        firstActivityDates: { VTI: new Date('2023-01-03T00:00:00Z') },
        holdings: [
          { market_value: '500', shares: '5', symbol: 'VTI' },
          { market_value: '1', shares: '1', symbol: 'VXUS' },
          { market_value: '1', shares: '1', symbol: 'VEA' },
          { market_value: '1', shares: '1', symbol: 'VWO' }
        ]
      });

      expect(summary.sells).toBe(1);
      expect(summary.dividends).toBe(1);
      expect(activities).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ symbol: 'VTI', type: 'SELL' }),
          expect.objectContaining({
            symbol: 'VTI',
            type: 'DIVIDEND',
            unitPrice: 8.5
          })
        ])
      );
    });

    it('leaves a credit with a sale which waits for its price', async () => {
      const { summary } = await syncAccountLive({
        credits: [credit],
        currentQuantities: { VTI: 10, VXUS: 1, VEA: 1, VWO: 1 },
        dividendsPerShare: [
          { date: new Date('2023-11-06T00:00:00Z'), dividendPerShare: 0.85 }
        ],
        firstActivityDates: { VTI: new Date('2023-01-03T00:00:00Z') },
        holdings: [
          { shares: '9', symbol: 'VTI' },
          { market_value: '1', shares: '1', symbol: 'VXUS' },
          { market_value: '1', shares: '1', symbol: 'VEA' },
          { market_value: '1', shares: '1', symbol: 'VWO' }
        ]
      });

      expect(summary.sellsWithoutPrice).toBe(1);
      expect(summary.dividends).toBe(0);
    });

    describe('of a symbol sold in full', () => {
      /** Holds 10 VTI from January and sells them on the given day */
      const vtiSoldOn = (date: string) => {
        return [
          {
            date: new Date('2023-01-03T12:00:00Z'),
            quantity: 10,
            symbol: 'VTI',
            type: 'BUY' as const
          },
          {
            date: new Date(`${date}T12:00:00Z`),
            quantity: 10,
            symbol: 'VTI',
            type: 'SELL' as const
          },
          {
            date: new Date('2023-01-03T12:00:00Z'),
            quantity: 1,
            symbol: 'VXUS',
            type: 'BUY' as const
          }
        ];
      };

      const firstActivityDates = { VTI: new Date('2023-01-03T12:00:00Z') };
      const holdings = [{ market_value: '1', shares: '1', symbol: 'VXUS' }];

      it('books a dividend paid after the sale by the shares held on the ex-date', async () => {
        const { activities, prismaService, summary } = await syncAccountLive({
          firstActivityDates,
          holdings,
          credits: [credit],
          dividendsPerShare: [
            { date: new Date('2023-11-06T00:00:00Z'), dividendPerShare: 0.85 }
          ],
          positionActivities: vtiSoldOn('2023-11-08')
        });

        // Its name still gives the symbol to the payment
        expect(
          prismaService.patSimplefinSecurityName.findMany
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              symbol: { in: expect.arrayContaining(['VTI']) }
            })
          })
        );
        expect(summary.sells).toBe(0);
        expect(summary.dividends).toBe(1);
        expect(activities).toEqual([
          expect.objectContaining({
            symbol: 'VTI',
            type: 'DIVIDEND',
            unitPrice: 8.5
          })
        ]);
      });

      it('stops looking for its dividends 45 days after the sale', async () => {
        const { activities, summary } = await syncAccountLive({
          firstActivityDates,
          holdings,
          credits: [{ ...credit, postedAt: new Date('2023-10-02T00:00:00Z') }],
          dividendsPerShare: [
            { date: new Date('2023-09-27T00:00:00Z'), dividendPerShare: 0.85 }
          ],
          positionActivities: vtiSoldOn('2023-09-29')
        });

        expect(summary.dividends).toBe(0);
        expect(activities).toEqual([]);
      });
    });

    it('looks up the name of a symbol which Ghostfolio holds and the holdings do not list', async () => {
      const { prismaService } = await syncAccountLive({
        currentQuantities: { VTI: 10, VXUS: 1 },
        holdings: [{ market_value: '1', shares: '1', symbol: 'VXUS' }]
      });

      expect(
        prismaService.patSimplefinSecurityName.findMany
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            symbol: { in: expect.arrayContaining(['VTI']) }
          })
        })
      );
    });
  });

  describe('rememberSecurityNames', () => {
    const vxus = {
      description: 'Vanguard Total International Stock ETF',
      market_value: '1',
      shares: '1',
      symbol: 'VXUS'
    };

    it('remembers the name of every holding', async () => {
      const { prismaService, service } = createService();

      await (service as any).rememberSecurityNames({
        formerSymbols: [],
        simplefinAccount: { ...schwabAccount('1'), holdings: [vxus] }
      });

      expect(
        prismaService.patSimplefinSecurityName.upsert
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          create: {
            name: 'VANGUARD TOTAL INTERNATIONAL STOCK ETF',
            simplefinAccountId: '1',
            symbol: 'VXUS'
          }
        })
      );
    });

    it('gives a payment of a former holding its symbol', async () => {
      const { prismaService, service } = createService();

      prismaService.patSimplefinSecurityName.findMany.mockResolvedValue([
        { name: 'VANGUARD TOTAL STOCK MARKET ETF', symbol: 'VTI' }
      ]);

      const securityNames = await (service as any).rememberSecurityNames({
        formerSymbols: ['VTI', 'VXUS'],
        simplefinAccount: { ...schwabAccount('1'), holdings: [vxus] }
      });

      expect(
        prismaService.patSimplefinSecurityName.findMany
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { simplefinAccountId: '1', symbol: { in: ['VTI'] } }
        })
      );
      expect(
        classifyTransaction(
          { amount: '8.50', payee: 'VANGUARD TOTAL STOCK MARKET ETF' },
          securityNames
        )
      ).toEqual({ symbol: 'VTI', type: 'SECURITY_CREDIT' });
    });
  });

  describe('findMatchingTrade', () => {
    const adjustment = {
      currentQuantity: 10,
      quantity: 2,
      symbol: 'VTI',
      targetQuantity: 12,
      type: 'BUY',
      unitPrice: 100
    };

    it('takes the date and price of a debit which only names the security', async () => {
      const { prismaService, service } = createService();

      prismaService.patSimplefinTransaction.findMany.mockResolvedValue([
        {
          amount: -150,
          id: 'far',
          postedAt: new Date('2023-11-09T00:00:00Z'),
          type: 'SECURITY_DEBIT'
        },
        {
          amount: -204,
          id: 'near',
          postedAt: new Date('2023-11-08T00:00:00Z'),
          type: 'SECURITY_DEBIT'
        }
      ]);

      await expect(
        (service as any).findMatchingTrade({
          adjustment,
          balanceDate,
          simplefinAccountId: '1'
        })
      ).resolves.toEqual({
        id: 'near',
        postedAt: new Date('2023-11-08T00:00:00Z'),
        unitPrice: 102
      });
    });

    it('matches no debit whose price is far from the market price', async () => {
      const { prismaService, service } = createService();

      prismaService.patSimplefinTransaction.findMany.mockResolvedValue([
        {
          amount: -1000,
          id: 'far',
          postedAt: new Date('2023-11-09T00:00:00Z'),
          type: 'SECURITY_DEBIT'
        }
      ]);

      await expect(
        (service as any).findMatchingTrade({
          adjustment,
          balanceDate,
          simplefinAccountId: '1'
        })
      ).resolves.toBeUndefined();
    });
  });

  describe('onApplicationBootstrap', () => {
    it('registers the daily job and closes interrupted runs', async () => {
      process.env.SIMPLEFIN_ENABLED = 'true';

      const { prismaService, schedulerRegistry, service } = createService();

      await service.onApplicationBootstrap();

      expect(prismaService.patSimplefinSyncRun.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: 'RUNNING' } })
      );
      expect(schedulerRegistry.addCronJob).toHaveBeenCalledTimes(1);

      schedulerRegistry.addCronJob.mock.calls[0][1].stop();
    });

    it('does nothing while the connector is off', async () => {
      const { prismaService, schedulerRegistry, service } = createService();

      await service.onApplicationBootstrap();

      expect(
        prismaService.patSimplefinSyncRun.updateMany
      ).not.toHaveBeenCalled();
      expect(schedulerRegistry.addCronJob).not.toHaveBeenCalled();
    });

    it('keeps Ghostfolio running with an invalid configuration', async () => {
      for (const variables of [
        { SIMPLEFIN_CRON: 'not a cron', SIMPLEFIN_ENABLED: 'true' },
        { SIMPLEFIN_ENABLED: 'maybe' }
      ]) {
        Object.assign(process.env, variables);

        const { schedulerRegistry, service } = createService();

        jest.spyOn((service as any).logger, 'error').mockImplementation();

        await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
        expect(schedulerRegistry.addCronJob).not.toHaveBeenCalled();

        delete process.env.SIMPLEFIN_CRON;
      }
    });
  });

  it('finds a request-scoped dependency where there is one', () => {
    expect(findRequestScopedDependencies(ImportService)).toEqual(
      expect.arrayContaining([expect.stringContaining('PortfolioService')])
    );
  });

  it('has a static dependency tree, so that its cron job and startup sync run', () => {
    expect(
      Reflect.getMetadata(PARAMTYPES_METADATA, SimplefinSyncService)?.length
    ).toBeGreaterThan(0);

    expect(findRequestScopedDependencies(SimplefinSyncService)).toEqual([]);
  });
});
