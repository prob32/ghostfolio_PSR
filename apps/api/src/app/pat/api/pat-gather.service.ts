/**
 * Fork (prob32/ghostfolio_PSR): gathers the historical market data of the
 * given symbols one at a time. "Gather All Historical Market Data" enqueued
 * every symbol at once and ran Ghostfolio out of memory on a server which has
 * to keep Home Assistant up. Hence this service
 *
 * - runs a single worker for all callers, so that at most one gather of this
 *   service is in the queue at any time,
 * - waits until the data gathering queue has no job in progress or waiting,
 *   e.g. of the nightly gather, before it enqueues the next symbol,
 * - checks the heap of Ghostfolio, the memory of its container and the memory
 *   which the host has available before each symbol, waits while they are
 *   short and stops the remaining symbols if they stay short,
 * - waits for each job to end and checks the stored market data afterwards,
 *   so that a lost job shows as failed instead of as done, and
 * - pauses a few seconds between two symbols.
 *
 * The runs are kept in memory, hence a restart forgets them. Gathering a
 * symbol again is harmless, as it overwrites the same prices.
 */
import { CallerFacingError } from '@ghostfolio/api/errors/caller-facing.error';
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import { DataGatheringService } from '@ghostfolio/api/services/queues/data-gathering/data-gathering.service';
import { DATA_GATHERING_QUEUE } from '@ghostfolio/common/config';

import { InjectQueue } from '@nestjs/bull';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DataSource } from '@prisma/client';
import { Queue } from 'bull';
import { randomUUID } from 'node:crypto';

import { PatApiJournalService } from './pat-api-journal.service';
import { PatApiConfig } from './pat-api.config';
import { MAX_SYMBOLS_PER_RUN, PAT_API_CONFIG } from './pat-api.constants';
import { getMemoryPressureReasons, MemorySnapshot } from './pat-api.helper';
import { PatMemoryProbeService } from './pat-memory-probe.service';

/** Symbols which may wait in all runs together */
const MAX_QUEUED_SYMBOLS = 200;

/** Finished runs which the status keeps */
const MAX_RUNS_KEPT = 20;

/** Days by which the first price may follow the start of the gather */
const TOLERANCE_OF_FIRST_DATE_IN_DAYS = 7;

export type GatherItemStatus =
  | 'done'
  | 'failed'
  | 'not-gatherable'
  | 'partial'
  | 'queued'
  | 'retrying'
  | 'running'
  | 'stopped'
  | 'timeout';

export interface GatherItem {
  dataSource: DataSource;
  finishedAt?: string;
  /** First date of the stored market data */
  firstDate?: string;
  /** Date from which the gather asked the data provider for prices */
  fromDate?: string;
  /** Last date of the stored market data */
  lastDate?: string;
  message?: string;
  /** Days of stored market data */
  rows?: number;
  startedAt?: string;
  status: GatherItemStatus;
  symbol: string;
}

export interface GatherRun {
  accessAlias: string;
  auditId?: string;
  createdAt: string;
  finishedAt?: string;
  id: string;
  items: GatherItem[];
  reason: string;
  /** Date from which the history is gathered instead of the first activity */
  startDate?: string;
  status: 'finished' | 'queued' | 'running';
}

export interface GatherTiming {
  /** Pause between two checks of the memory and of the queue */
  capacityCheckIntervalMs: number;
  /** Pause between two symbols */
  cooldownMs: number;
  /** Pause between two checks of the state of a job */
  jobPollIntervalMs: number;
  /** Time after which the worker stops waiting for a job */
  jobTimeoutMs: number;
  /** Time after which the worker stops waiting for memory or the queue */
  maxCapacityWaitMs: number;
}

export const DEFAULT_GATHER_TIMING: GatherTiming = {
  capacityCheckIntervalMs: 15_000,
  cooldownMs: 5_000,
  jobPollIntervalMs: 2_000,
  // A job of the queue times out after 5 minutes
  jobTimeoutMs: 6 * 60_000,
  maxCapacityWaitMs: 10 * 60_000
};

@Injectable()
export class PatGatherService {
  public timing: GatherTiming = { ...DEFAULT_GATHER_TIMING };

  private currentItem?: GatherItem;
  private isWorking = false;
  private readonly logger = new Logger(PatGatherService.name);
  private readonly runs: GatherRun[] = [];
  private worker?: Promise<void>;

  public constructor(
    @Inject(PAT_API_CONFIG) private readonly config: PatApiConfig,
    private readonly dataGatheringService: DataGatheringService,
    @InjectQueue(DATA_GATHERING_QUEUE)
    private readonly dataGatheringQueue: Queue,
    private readonly memoryProbeService: PatMemoryProbeService,
    private readonly patApiJournalService: PatApiJournalService,
    private readonly prismaService: PrismaService
  ) {}

  /**
   * Gives what a run would gather: the asset profile and the stored market
   * data of each symbol, the memory and the queue
   */
  public async preview({
    accessAlias,
    startDate,
    symbols,
    userId
  }: {
    accessAlias: string;
    startDate?: string;
    symbols: { dataSource: DataSource; symbol: string }[];
    userId: string;
  }) {
    const items = await this.getItems(symbols);

    const auditId = await this.patApiJournalService.record({
      accessAlias,
      userId,
      body: { startDate, symbols: getUniqueSymbols(symbols) },
      dryRun: true,
      method: 'POST',
      path: 'gather-symbol-history'
    });

    const coverage = await Promise.all(
      items.map(async (item) => {
        return item.status === 'queued'
          ? {
              ...item,
              ...(await this.getCoverage(item)),
              status: 'would-gather'
            }
          : item;
      })
    );

    return {
      auditId,
      startDate,
      dryRun: true,
      fromDate:
        startDate ??
        'the date of the first activity of each symbol, as Ghostfolio gathers it',
      items: coverage,
      ...(await this.getCapacity()),
      next: 'Call again with dryRun false and a reason to gather the symbols marked would-gather, one at a time.'
    };
  }

  public async start({
    accessAlias,
    reason,
    startDate,
    symbols,
    userId
  }: {
    accessAlias: string;
    reason: string;
    startDate?: string;
    symbols: { dataSource: DataSource; symbol: string }[];
    userId: string;
  }) {
    const items = await this.getItems(symbols);

    const queuedSymbols =
      this.runs.flatMap(({ items: itemsOfRun }) => {
        return itemsOfRun.filter(({ status }) => {
          return status === 'queued';
        });
      }).length +
      items.filter(({ status }) => {
        return status === 'queued';
      }).length;

    if (queuedSymbols > MAX_QUEUED_SYMBOLS) {
      throw new CallerFacingError(
        `At most ${MAX_QUEUED_SYMBOLS} symbols may wait at once. Wait for the running gathers to finish.`
      );
    }

    const run: GatherRun = {
      accessAlias,
      items,
      reason,
      startDate,
      createdAt: new Date().toISOString(),
      id: randomUUID(),
      status: 'queued'
    };

    run.auditId = await this.patApiJournalService.record({
      accessAlias,
      reason,
      userId,
      body: { startDate, runId: run.id, symbols: getUniqueSymbols(symbols) },
      dryRun: false,
      method: 'POST',
      path: 'gather-symbol-history'
    });

    this.runs.push(run);
    this.updateRunStatus(run);
    this.removeOldRuns();
    this.startWorker();

    return {
      ...this.toOutput(run),
      next: 'The symbols are gathered one at a time in the background. Follow the run with get-gather-status.'
    };
  }

  public async getStatus({ runId }: { runId?: string } = {}) {
    const runs = runId
      ? this.runs.filter(({ id }) => {
          return id === runId;
        })
      : this.runs.slice(-5).reverse();

    if (runId && runs.length === 0) {
      throw new CallerFacingError(
        'The run is unknown. A restart of Ghostfolio forgets the runs; gather the symbols again.'
      );
    }

    return {
      ...(await this.getCapacity()),
      runs: runs.map((run) => {
        return this.toOutput(run);
      }),
      worker: {
        busy: this.isWorking,
        current: this.currentItem
          ? `${this.currentItem.symbol} (${this.currentItem.dataSource})`
          : undefined
      }
    };
  }

  /**
   * Resolves when the worker has no symbol left, for tests
   */
  public async whenIdle() {
    while (this.isWorking) {
      await this.worker;
    }
  }

  protected async sleep(milliseconds: number) {
    await new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
  }

  private async gatherItem(item: GatherItem, { startDate }: GatherRun) {
    item.startedAt = new Date().toISOString();

    const capacity = await this.waitForCapacity(item);

    if (!capacity.isAvailable) {
      this.stopQueuedItems(
        `Stopped before the start: ${capacity.reason}. Gather the symbols again later.`
      );

      return;
    }

    item.message = undefined;
    item.status = 'running';

    this.logger.log(
      `Gathering the historical market data of ${item.symbol} (${item.dataSource})`
    );

    const jobs = await this.dataGatheringService.gatherSymbol({
      dataSource: item.dataSource,
      date: startDate ? new Date(`${startDate}T00:00:00.000Z`) : undefined,
      symbol: item.symbol
    });

    const [job] = jobs ?? [];

    if (!job) {
      item.status = 'not-gatherable';
      item.message =
        'Ghostfolio gathers no history of this symbol, e.g. because its data source has none';

      return;
    }

    const fromDate = job.data?.date ? new Date(job.data.date) : undefined;

    if (fromDate && !isNaN(fromDate.getTime())) {
      item.fromDate = toDateString(fromDate);
    }

    const outcome = await this.waitForJob(job.id);

    Object.assign(item, await this.getCoverage(item));

    if (outcome === 'retrying') {
      item.status = 'retrying';
      item.message =
        'The data provider failed. The queue tries again after 1, 3, 7, 15 and 31 minutes; check the coverage later.';
    } else if (outcome === 'timeout') {
      item.status = 'timeout';
      item.message =
        'The job did not end within 6 minutes. It may still finish; check the coverage later.';
    } else if (!item.rows) {
      item.status = 'failed';
      item.message = 'No market data of the symbol is stored after the job';
    } else if (
      item.fromDate &&
      item.firstDate &&
      daysBetween(item.fromDate, item.firstDate) >
        TOLERANCE_OF_FIRST_DATE_IN_DAYS
    ) {
      item.status = 'partial';
      item.message = `The data provider has prices from ${item.firstDate} on, but the gather started at ${item.fromDate}`;
    } else {
      item.status = 'done';
    }
  }

  private async getCapacity() {
    const memory = await this.memoryProbeService.read();

    return {
      memory: {
        ...roundSnapshot(memory),
        pressure: getMemoryPressureReasons(memory, this.config.gather)
      },
      queue: await this.dataGatheringQueue.getJobCounts()
    };
  }

  private async getCoverage({
    dataSource,
    symbol
  }: Pick<GatherItem, 'dataSource' | 'symbol'>) {
    const { _count, _max, _min } =
      await this.prismaService.marketData.aggregate({
        _count: { _all: true },
        _max: { date: true },
        _min: { date: true },
        where: { dataSource, symbol }
      });

    return {
      firstDate: _min.date ? toDateString(_min.date) : undefined,
      lastDate: _max.date ? toDateString(_max.date) : undefined,
      rows: _count._all
    };
  }

  /**
   * Gives an item per unique symbol: queued if Ghostfolio has an active asset
   * profile of it, otherwise not gatherable
   */
  private async getItems(
    symbols: { dataSource: DataSource; symbol: string }[]
  ): Promise<GatherItem[]> {
    const uniqueSymbols = getUniqueSymbols(symbols);

    if (uniqueSymbols.length > MAX_SYMBOLS_PER_RUN) {
      throw new CallerFacingError(
        `A run gathers at most ${MAX_SYMBOLS_PER_RUN} symbols`
      );
    }

    const assetProfiles = await this.prismaService.symbolProfile.findMany({
      select: { dataSource: true, isActive: true, symbol: true },
      where: {
        OR: uniqueSymbols.map(({ dataSource, symbol }) => {
          return { dataSource, symbol };
        })
      }
    });

    return uniqueSymbols.map(({ dataSource, symbol }) => {
      const assetProfile = assetProfiles.find((profile) => {
        return profile.dataSource === dataSource && profile.symbol === symbol;
      });

      if (!assetProfile) {
        return {
          dataSource,
          symbol,
          message:
            'Ghostfolio has no asset profile of the symbol. Create one with POST /v1/admin/profile-data/:dataSource/:symbol first.',
          status: 'not-gatherable'
        };
      }

      if (!assetProfile.isActive) {
        return {
          dataSource,
          symbol,
          message: 'The asset profile of the symbol is inactive',
          status: 'not-gatherable'
        };
      }

      return { dataSource, symbol, status: 'queued' };
    });
  }

  private getNextItem() {
    for (const run of this.runs) {
      const item = run.items.find(({ status }) => {
        return status === 'queued';
      });

      if (item) {
        return { item, run };
      }
    }

    return undefined;
  }

  private removeOldRuns() {
    while (this.runs.length > MAX_RUNS_KEPT) {
      const index = this.runs.findIndex(({ status }) => {
        return status === 'finished';
      });

      if (index < 0) {
        return;
      }

      this.runs.splice(index, 1);
    }
  }

  private startWorker() {
    if (this.isWorking) {
      return;
    }

    this.isWorking = true;

    this.worker = this.work().finally(() => {
      this.currentItem = undefined;
      this.isWorking = false;
      this.worker = undefined;
    });
  }

  private stopQueuedItems(message: string) {
    for (const run of this.runs) {
      for (const item of run.items) {
        if (item.status === 'queued' || item.status === 'running') {
          item.finishedAt = new Date().toISOString();
          item.message = message;
          item.status = 'stopped';
        }
      }

      this.updateRunStatus(run);
    }
  }

  private toOutput({
    accessAlias,
    auditId,
    createdAt,
    finishedAt,
    id,
    items,
    reason,
    startDate,
    status
  }: GatherRun) {
    const counts: Partial<Record<GatherItemStatus, number>> = {};

    for (const item of items) {
      counts[item.status] = (counts[item.status] ?? 0) + 1;
    }

    return {
      accessAlias,
      auditId,
      counts,
      createdAt,
      finishedAt,
      id,
      reason,
      startDate,
      status,
      items: items.map((item) => {
        return { ...item };
      })
    };
  }

  private updateRunStatus(run: GatherRun) {
    const hasOpenItems = run.items.some(({ status }) => {
      return status === 'queued' || status === 'running';
    });

    const hasStartedItems = run.items.some(({ status }) => {
      return status !== 'queued' && status !== 'not-gatherable';
    });

    if (!hasOpenItems) {
      run.finishedAt ??= new Date().toISOString();
      run.status = 'finished';
    } else {
      run.status = hasStartedItems ? 'running' : 'queued';
    }
  }

  private async waitForCapacity(item: GatherItem) {
    const maxChecks = Math.max(
      1,
      Math.ceil(
        this.timing.maxCapacityWaitMs /
          Math.max(this.timing.capacityCheckIntervalMs, 1)
      )
    );

    let reason = '';

    for (let check = 0; check < maxChecks; check++) {
      const memoryPressure = getMemoryPressureReasons(
        await this.memoryProbeService.read(),
        this.config.gather
      );

      const { active = 0, waiting = 0 } =
        await this.dataGatheringQueue.getJobCounts();

      if (memoryPressure.length === 0 && active + waiting === 0) {
        return { isAvailable: true };
      }

      reason =
        memoryPressure.length > 0
          ? memoryPressure.join('; ')
          : `the data gathering queue has ${active + waiting} jobs in progress or waiting`;

      item.message = `Waiting: ${reason}`;

      await this.sleep(this.timing.capacityCheckIntervalMs);
    }

    return { isAvailable: false, reason };
  }

  /**
   * Waits until the job is gone from the queue, which removes a job once it
   * completes or fails for the last time
   */
  private async waitForJob(jobId: number | string) {
    const maxPolls = Math.max(
      1,
      Math.ceil(
        this.timing.jobTimeoutMs / Math.max(this.timing.jobPollIntervalMs, 1)
      )
    );

    for (let poll = 0; poll < maxPolls; poll++) {
      const job = await this.dataGatheringQueue.getJob(jobId);

      if (!job) {
        return 'ended' as const;
      }

      const state = await job.getState();

      if (state === 'completed' || state === 'failed') {
        return 'ended' as const;
      }

      if (state === 'delayed' && job.attemptsMade > 0) {
        return 'retrying' as const;
      }

      await this.sleep(this.timing.jobPollIntervalMs);
    }

    return 'timeout' as const;
  }

  private async work() {
    for (let next = this.getNextItem(); next; next = this.getNextItem()) {
      const { item, run } = next;

      this.currentItem = item;
      run.status = 'running';

      try {
        await this.gatherItem(item, run);
      } catch (error) {
        this.logger.error(
          `Could not gather ${item.symbol} (${item.dataSource}): ${error?.message}`
        );

        item.message = 'The gather failed with an error of the application';
        item.status = 'failed';
      }

      item.finishedAt ??= new Date().toISOString();
      this.updateRunStatus(run);

      if (this.getNextItem()) {
        await this.sleep(this.timing.cooldownMs);
      }
    }
  }
}

function daysBetween(fromDate: string, toDate: string) {
  return (
    (new Date(toDate).getTime() - new Date(fromDate).getTime()) /
    (24 * 60 * 60 * 1000)
  );
}

function getUniqueSymbols(
  symbols: { dataSource: DataSource; symbol: string }[]
) {
  const seen = new Set<string>();

  return symbols.filter(({ dataSource, symbol }) => {
    const key = `${dataSource}:${symbol}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);

    return true;
  });
}

function roundSnapshot(snapshot: MemorySnapshot) {
  return Object.fromEntries(
    Object.entries(snapshot).map(([key, value]) => {
      return [key, Math.round(value)];
    })
  ) as MemorySnapshot;
}

function toDateString(date: Date) {
  return date.toISOString().slice(0, 10);
}
