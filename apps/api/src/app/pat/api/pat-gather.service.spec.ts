import { CallerFacingError } from '@ghostfolio/api/errors/caller-facing.error';

import { DataSource } from '@prisma/client';

import { getPatApiConfig } from './pat-api.config';
import { MemorySnapshot } from './pat-api.helper';
import { PatGatherService } from './pat-gather.service';

const START_DATE = new Date('2020-01-02T00:00:00Z');

describe('PatGatherService', () => {
  let coverageBySymbol: Record<
    string,
    { count: number; max?: Date; min?: Date }
  >;
  let dataGatheringService: { gatherSymbol: jest.Mock };
  let inFlight: Set<string>;
  let journal: { record: jest.Mock };
  let jobCounts: jest.Mock;
  let jobStates: Record<string, { attemptsMade: number; states: string[] }>;
  let maxInFlight: number;
  let memory: jest.Mock;
  let prisma: {
    marketData: { aggregate: jest.Mock };
    symbolProfile: { findMany: jest.Mock };
  };
  let profiles: { dataSource: DataSource; isActive: boolean; symbol: string }[];
  let service: PatGatherService;

  const caller = { accessAlias: 'claude-ops', userId: 'user-1' };

  function symbols(...names: string[]) {
    return names.map((symbol) => {
      return { symbol, dataSource: DataSource.YAHOO };
    });
  }

  beforeEach(() => {
    coverageBySymbol = {};
    inFlight = new Set();
    jobStates = {};
    maxInFlight = 0;

    profiles = ['AAPL', 'AXP', 'MSFT', 'OLD'].map((symbol) => {
      return {
        symbol,
        dataSource: DataSource.YAHOO,
        isActive: symbol !== 'OLD'
      };
    });

    dataGatheringService = {
      gatherSymbol: jest.fn().mockImplementation(async ({ symbol }) => {
        const id = `YAHOO-${symbol}-2020-01-02`;

        inFlight.add(id);
        maxInFlight = Math.max(maxInFlight, inFlight.size);
        jobStates[id] ??= { attemptsMade: 0, states: ['waiting', 'active'] };

        // The stored prices once the job ends
        coverageBySymbol[symbol] ??= {
          count: 1_200,
          max: new Date('2026-11-27T00:00:00Z'),
          min: START_DATE
        };

        return [{ id, data: { date: START_DATE.toISOString(), symbol } }];
      })
    };

    jobCounts = jest.fn().mockResolvedValue({
      active: 0,
      completed: 0,
      delayed: 0,
      failed: 0,
      waiting: 0
    });

    const queue = {
      getJob: jest.fn().mockImplementation(async (id: string) => {
        const job = jobStates[id];
        const state = job?.states.shift();

        if (!state) {
          // The queue removes a job once it ends
          inFlight.delete(id);

          return null;
        }

        return {
          attemptsMade: job.attemptsMade,
          getState: jest.fn().mockResolvedValue(state)
        };
      }),
      getJobCounts: jobCounts
    };

    memory = jest.fn().mockResolvedValue({
      cgroupLimitMb: 1200,
      cgroupUsedMb: 500,
      heapLimitMb: 1000,
      heapUsedMb: 200,
      hostAvailableMb: 1500
    } satisfies MemorySnapshot);

    journal = { record: jest.fn().mockResolvedValue('audit-1') };

    prisma = {
      marketData: {
        aggregate: jest.fn().mockImplementation(async ({ where }) => {
          const coverage = coverageBySymbol[where.symbol];

          return {
            _count: { _all: coverage?.count ?? 0 },
            _max: { date: coverage?.max ?? null },
            _min: { date: coverage?.min ?? null }
          };
        })
      },
      symbolProfile: {
        findMany: jest.fn().mockImplementation(async ({ where }) => {
          return profiles.filter((profile) => {
            return where.OR.some(({ dataSource, symbol }) => {
              return (
                profile.dataSource === dataSource && profile.symbol === symbol
              );
            });
          });
        })
      }
    };

    service = new PatGatherService(
      getPatApiConfig({ PAT_API_ACCESS_ALIASES: 'claude-ops' }),
      dataGatheringService as never,
      queue as never,
      { read: memory } as never,
      journal as never,
      prisma as never
    );

    service.timing = {
      capacityCheckIntervalMs: 0,
      cooldownMs: 0,
      jobPollIntervalMs: 0,
      jobTimeoutMs: 20,
      maxCapacityWaitMs: 0
    };
  });

  it('gathers one symbol at a time, also across runs', async () => {
    await service.start({
      ...caller,
      reason: 'Backfill the history lost in the crash',
      symbols: symbols('AAPL', 'AXP', 'AAPL')
    });
    await service.start({
      ...caller,
      reason: 'Backfill the history lost in the crash',
      symbols: symbols('MSFT')
    });

    await service.whenIdle();

    expect(maxInFlight).toBe(1);
    expect(
      dataGatheringService.gatherSymbol.mock.calls.map(([{ symbol }]) => {
        return symbol;
      })
    ).toEqual(['AAPL', 'AXP', 'MSFT']);

    const { runs } = await service.getStatus();

    expect(runs).toHaveLength(2);
    expect(runs[1]).toMatchObject({
      auditId: 'audit-1',
      counts: { done: 2 },
      status: 'finished'
    });
    expect(runs[1].items[0]).toMatchObject({
      firstDate: '2020-01-02',
      fromDate: '2020-01-02',
      lastDate: '2026-11-27',
      rows: 1_200,
      status: 'done',
      symbol: 'AAPL'
    });

    expect(journal.record).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ symbols: symbols('AAPL', 'AXP') }),
        dryRun: false,
        path: 'gather-symbol-history',
        reason: 'Backfill the history lost in the crash'
      })
    );
  });

  it('gathers from the start date instead of the first activity', async () => {
    await service.start({
      ...caller,
      reason: 'Longer history for the analysis of C1',
      startDate: '2015-01-02',
      symbols: symbols('AAPL')
    });

    await service.whenIdle();

    expect(dataGatheringService.gatherSymbol).toHaveBeenCalledWith({
      dataSource: DataSource.YAHOO,
      date: new Date('2015-01-02T00:00:00.000Z'),
      symbol: 'AAPL'
    });
    expect((await service.getStatus()).runs[0].startDate).toBe('2015-01-02');
  });

  it('marks the symbols which it cannot gather', async () => {
    dataGatheringService.gatherSymbol.mockImplementation(async ({ symbol }) => {
      return symbol === 'AXP' ? [] : undefined;
    });

    await service.start({
      ...caller,
      reason: 'Backfill the history lost in the crash',
      symbols: symbols('AXP', 'NOPE', 'OLD')
    });

    await service.whenIdle();

    const [run] = (await service.getStatus()).runs;

    expect(
      run.items.map(({ status, symbol }) => {
        return `${symbol}: ${status}`;
      })
    ).toEqual([
      'AXP: not-gatherable',
      'NOPE: not-gatherable',
      'OLD: not-gatherable'
    ]);
    expect(dataGatheringService.gatherSymbol).toHaveBeenCalledTimes(1);
  });

  it('tells a lost job, a partial history and a retry apart', async () => {
    coverageBySymbol.AAPL = { count: 0 };
    coverageBySymbol.AXP = {
      count: 30,
      max: new Date('2026-11-27T00:00:00Z'),
      min: new Date('2026-10-01T00:00:00Z')
    };
    jobStates['YAHOO-MSFT-2020-01-02'] = {
      attemptsMade: 1,
      states: ['delayed']
    };

    await service.start({
      ...caller,
      reason: 'Backfill the history lost in the crash',
      symbols: symbols('AAPL', 'AXP', 'MSFT')
    });

    await service.whenIdle();

    const [run] = (await service.getStatus()).runs;

    expect(
      run.items.map(({ status }) => {
        return status;
      })
    ).toEqual(['failed', 'partial', 'retrying']);
    expect(run.items[1].message).toBe(
      'The data provider has prices from 2026-10-01 on, but the gather started at 2020-01-02'
    );
  });

  it('times out a job which does not end', async () => {
    jobStates['YAHOO-AAPL-2020-01-02'] = {
      attemptsMade: 0,
      states: new Array(100).fill('active')
    };

    await service.start({
      ...caller,
      reason: 'Backfill the history lost in the crash',
      symbols: symbols('AAPL')
    });

    await service.whenIdle();

    expect((await service.getStatus()).runs[0].items[0].status).toBe('timeout');
  });

  it('waits until the queue is idle', async () => {
    service.timing.capacityCheckIntervalMs = 1;
    service.timing.maxCapacityWaitMs = 10;

    jobCounts
      .mockResolvedValueOnce({ active: 1, waiting: 3 })
      .mockResolvedValueOnce({ active: 1, waiting: 0 });

    await service.start({
      ...caller,
      reason: 'Backfill the history lost in the crash',
      symbols: symbols('AAPL')
    });

    await service.whenIdle();

    expect(jobCounts.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect((await service.getStatus()).runs[0].items[0].status).toBe('done');
  });

  it('stops the remaining symbols while the memory stays short', async () => {
    service.timing.capacityCheckIntervalMs = 1;
    service.timing.maxCapacityWaitMs = 3;

    memory.mockResolvedValue({ hostAvailableMb: 150 });

    await service.start({
      ...caller,
      reason: 'Backfill the history lost in the crash',
      symbols: symbols('AAPL', 'AXP')
    });

    await service.whenIdle();

    const { memory: memoryOfStatus, runs } = await service.getStatus();

    expect(dataGatheringService.gatherSymbol).not.toHaveBeenCalled();
    expect(runs[0]).toMatchObject({
      counts: { stopped: 2 },
      status: 'finished'
    });
    expect(runs[0].items[0].message).toBe(
      'Stopped before the start: The host has 150 MB of memory available (at least 400 MB). Gather the symbols again later.'
    );
    expect(memoryOfStatus.pressure).toHaveLength(1);
  });

  it('gathers nothing in the dry run', async () => {
    coverageBySymbol.AAPL = {
      count: 5,
      max: new Date('2026-11-27T00:00:00Z'),
      min: new Date('2026-11-23T00:00:00Z')
    };

    const preview = await service.preview({
      ...caller,
      symbols: symbols('AAPL', 'NOPE')
    });

    expect(dataGatheringService.gatherSymbol).not.toHaveBeenCalled();
    expect(preview).toMatchObject({
      dryRun: true,
      items: [
        {
          firstDate: '2026-11-23',
          rows: 5,
          status: 'would-gather',
          symbol: 'AAPL'
        },
        { status: 'not-gatherable', symbol: 'NOPE' }
      ],
      memory: { pressure: [] }
    });
    expect(journal.record).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true, path: 'gather-symbol-history' })
    );
  });

  it('refuses too many symbols and an unknown run', async () => {
    await expect(
      service.start({
        ...caller,
        reason: 'Backfill the history lost in the crash',
        symbols: Array.from({ length: 51 }, (_, index) => {
          return { dataSource: DataSource.YAHOO, symbol: `S${index}` };
        })
      })
    ).rejects.toThrow(CallerFacingError);

    await expect(
      service.getStatus({ runId: '00000000-0000-4000-8000-000000000000' })
    ).rejects.toThrow(CallerFacingError);
  });
});
