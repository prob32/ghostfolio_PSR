import { ImportService } from '@ghostfolio/api/services/import/import.service';

import { Scope } from '@nestjs/common';
import {
  PARAMTYPES_METADATA,
  SCOPE_OPTIONS_METADATA,
  SELF_DECLARED_DEPS_METADATA
} from '@nestjs/common/constants';
import { REQUEST } from '@nestjs/core';

import { SimplefinSyncService } from './simplefin-sync.service';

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
  currentQuantities,
  holdings
}: {
  currentQuantities: Record<string, number>;
  holdings?: unknown[];
}) {
  const { accountBalanceService, service } = createService();

  jest.spyOn(service as any, 'getOrCreateAccount').mockResolvedValue({
    accountId: 'account',
    linkedAccount: 'existing'
  });
  jest
    .spyOn(service as any, 'getCurrentQuantities')
    .mockResolvedValue(currentQuantities);
  jest
    .spyOn(service as any, 'stageTransactions')
    .mockResolvedValue({ transactionsByType: {}, transactionsNew: 0 });
  jest.spyOn(service as any, 'addMissingPrices').mockResolvedValue(undefined);
  jest.spyOn(service as any, 'findMatchingTrade').mockResolvedValue(undefined);
  jest
    .spyOn(service as any, 'importActivities')
    .mockImplementation(({ activitiesDto }: { activitiesDto: unknown[] }) => {
      return Promise.resolve({
        failedSymbols: new Set(),
        importedCount: activitiesDto.length
      });
    });

  const summary = await (service as any).syncAccount({
    isDryRun: false,
    simplefinAccount: { ...schwabAccount('1'), balance: '1000', holdings },
    user: { id: 'user' }
  });

  return { accountBalanceService, summary };
}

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
      currentQuantities: { VTI: 4, VXUS: 5 },
      holdings: [{ market_value: '400', shares: '4', symbol: 'VTI' }]
    });

    expect(summary.suspiciousLiquidation).toBe(true);
    expect(summary.cashHeldBack).toBe(true);
    expect(
      accountBalanceService.createOrUpdateAccountBalance
    ).not.toHaveBeenCalled();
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
