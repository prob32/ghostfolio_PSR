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

  const prismaService = {
    patSimplefinSyncRun: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { requestCount: 0 } }),
      create: jest.fn().mockResolvedValue({ id: 'run' }),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockImplementation(({ data }) => {
        calls.push(`update:${Object.keys(data).sort().join(',')}`);

        return Promise.resolve({ id: 'run', ...data });
      })
    },
    platform: {}
  };

  const simplefinClientService = {
    getAccounts:
      getAccounts ??
      jest.fn().mockImplementation(() => {
        calls.push('getAccounts');

        return Promise.resolve({ accounts, errors: [] });
      })
  };

  const service = new SimplefinSyncService(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    prismaService as any,
    undefined,
    simplefinClientService as any,
    { user: jest.fn().mockResolvedValue({ id: 'user' }) } as any
  );

  return { calls, prismaService, service, simplefinClientService };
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
