/**
 * Fork (prob32/ghostfolio_PSR): fund look-through. Yahoo knows no countries
 * of many ETFs, e.g. those of Dimensional, which leaves the regions of the
 * portfolio mostly unknown. Every fund files its full portfolio with the SEC
 * (form N-PORT), with the country of each holding. Once a month this service
 * reads the latest filing of each held fund and writes its countries and
 * largest holdings into the asset profile overrides of Ghostfolio.
 *
 * - It only reads public data of the SEC and writes nothing but overrides.
 * - A fund which the SEC's list of tickers lacks, e.g. the new ETF class of
 *   a mutual fund, is found by its ticker in its latest prospectus.
 * - It never replaces an override made by hand: it only replaces one which
 *   is empty or still holds exactly what it wrote the last time.
 * - It reads the large filing of a fund only if a newer one is out.
 */
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';

import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { AssetSubClass, DataSource, Prisma } from '@prisma/client';
import { CronJob } from 'cron';
import { format, subDays } from 'date-fns';

import {
  FundLookThroughConfig,
  getFundLookThroughConfig
} from './fund-look-through.config';
import {
  findFundSeries,
  findSeriesInHeader,
  FundSeries,
  getFilingHeaderUrl,
  getLookThroughHash,
  getNportFilings,
  isNonEmptyArray,
  NportFiling,
  parseFilingHeaderSeries,
  parseFullTextSearchHits,
  parseFundTickers,
  parseNportPortfolio
} from './fund-look-through.helper';
import { SecEdgarClientService } from './sec-edgar-client.service';

export const FUND_LOOK_THROUGH_CRON_JOB_NAME = 'pat-fund-look-through';

export type FundLookThroughStatus =
  | 'FAILED'
  | 'MANUAL_OVERRIDE'
  | 'NO_DATA'
  | 'NO_FILING'
  | 'UNCHANGED'
  | 'UPDATED';

export interface FundLookThroughResult {
  countries?: number;
  holdings?: number;
  reportDate?: string;
  status: FundLookThroughStatus;
  symbol: string;
}

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers_mf.json';

const FULL_TEXT_SEARCH_URL = 'https://efts.sec.gov/LATEST/search-index';

/** Prospectuses read per fund at most to find its series */
const MAX_PROSPECTUSES_PER_FUND = 5;

/** A fund files N-PORT at least every quarter, 60 days after its end */
const FILING_LOOKBACK_IN_DAYS = 200;

/** Headers read per trust at most, as a trust files one per series */
const MAX_HEADERS_PER_TRUST = 250;

/** A refresh on startup only if the last one is older than this */
const REFRESH_AGE_IN_DAYS = 25;

const MAX_ERROR_LENGTH = 300;

const STARTUP_DELAY_IN_MILLISECONDS = 120_000;

type SeriesFiling = NportFiling & { seriesId: string };

function getErrorMessage(error: unknown) {
  return (error as Error)?.message ?? String(error);
}

@Injectable()
export class FundLookThroughService implements OnApplicationBootstrap {
  private isRunning = false;
  private readonly logger = new Logger(FundLookThroughService.name);

  public constructor(
    private readonly prismaService: PrismaService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly secEdgarClientService: SecEdgarClientService
  ) {}

  public onApplicationBootstrap() {
    const config = getFundLookThroughConfig();

    if (!config.enabled) {
      this.logger.log('Fund look-through is off: SEC_USER_AGENT is not set');

      return;
    }

    try {
      const job = CronJob.from({
        cronTime: config.cron,
        onTick: () => {
          void this.runRefresh();
        },
        timeZone: 'UTC'
      });

      this.schedulerRegistry.addCronJob(FUND_LOOK_THROUGH_CRON_JOB_NAME, job);
      job.start();
    } catch (error) {
      this.logger.error(
        `Fund look-through is off, FUND_LOOK_THROUGH_CRON is invalid: ${getErrorMessage(error)}`
      );

      return;
    }

    setTimeout(() => {
      void this.runRefreshIfStale();
    }, STARTUP_DELAY_IN_MILLISECONDS).unref();
  }

  public async getStatus() {
    const config = getFundLookThroughConfig();

    const funds = await this.prismaService.patFundLookThrough.findMany({
      orderBy: { symbol: 'asc' },
      select: {
        checkedAt: true,
        countries: true,
        error: true,
        holdings: true,
        reportDate: true,
        status: true,
        symbol: true
      }
    });

    return { funds, enabled: config.enabled, isRunning: this.isRunning };
  }

  public async refresh(): Promise<FundLookThroughResult[]> {
    const config = getFundLookThroughConfig();

    if (!config.enabled) {
      throw new Error('Fund look-through is off: SEC_USER_AGENT is not set');
    }

    if (this.isRunning) {
      throw new Error('A refresh of the fund look-through is already running');
    }

    this.isRunning = true;

    try {
      return await this.refreshFunds(config);
    } finally {
      this.isRunning = false;
    }
  }

  private async refreshFunds({ userAgent }: FundLookThroughConfig) {
    const funds = await this.prismaService.symbolProfile.findMany({
      orderBy: { symbol: 'asc' },
      select: { id: true, symbol: true },
      where: {
        activities: { some: {} },
        assetSubClass: { in: [AssetSubClass.ETF, AssetSubClass.MUTUALFUND] },
        dataSource: DataSource.YAHOO
      }
    });

    if (funds.length === 0) {
      return [];
    }

    const tickers = parseFundTickers(
      await this.secEdgarClientService.getJson(TICKERS_URL, userAgent)
    );

    const seriesBySymbol = new Map(
      funds.map(({ symbol }) => {
        return [symbol, findFundSeries(tickers, symbol)];
      })
    );

    for (const [symbol, series] of seriesBySymbol) {
      if (!series) {
        seriesBySymbol.set(
          symbol,
          await this.findSeriesByProspectus({ symbol, userAgent })
        );
      }
    }

    const { errorsBySymbol, filingsBySymbol } = await this.findLatestFilings({
      seriesBySymbol,
      userAgent
    });

    const results: FundLookThroughResult[] = [];

    for (const { id, symbol } of funds) {
      const filing = filingsBySymbol.get(symbol);

      try {
        if (errorsBySymbol.has(symbol)) {
          throw new Error(errorsBySymbol.get(symbol));
        }

        results.push(
          filing
            ? await this.refreshFund({
                filing,
                symbol,
                userAgent,
                symbolProfileId: id
              })
            : await this.recordFailure({
                symbol,
                status: 'NO_FILING',
                symbolProfileId: id
              })
        );
      } catch (error) {
        results.push(
          await this.recordFailure({
            symbol,
            error: getErrorMessage(error),
            status: 'FAILED',
            symbolProfileId: id
          })
        );
      }
    }

    this.logger.log(
      `Fund look-through: ${results
        .map(({ status, symbol }) => {
          return `${symbol} ${status}`;
        })
        .join(', ')}`
    );

    return results;
  }

  /**
   * The series of a fund which the list of tickers lacks, e.g. the new ETF
   * class of a mutual fund, from the header of its latest prospectus, which
   * the full-text search of EDGAR finds by its ticker
   */
  private async findSeriesByProspectus({
    symbol,
    userAgent
  }: {
    symbol: string;
    userAgent: string;
  }): Promise<FundSeries | undefined> {
    try {
      const hits = parseFullTextSearchHits(
        await this.secEdgarClientService.getJson(
          `${FULL_TEXT_SEARCH_URL}?q=${encodeURIComponent(`"${symbol}"`)}&forms=485BPOS,497,497K`,
          userAgent
        )
      ).slice(0, MAX_PROSPECTUSES_PER_FUND);

      for (const hit of hits) {
        const seriesId = findSeriesInHeader(
          parseFilingHeaderSeries(
            await this.secEdgarClientService.getText(
              getFilingHeaderUrl(hit),
              userAgent
            )
          ),
          symbol
        );

        if (seriesId) {
          this.logger.log(
            `Fund look-through: ${symbol} is series ${seriesId} of CIK ${hit.cik}`
          );

          return { seriesId, cik: hit.cik, classId: '' };
        }
      }
    } catch (error) {
      this.logger.warn(
        `Could not search the prospectuses of ${symbol}: ${getErrorMessage(error)}`
      );
    }

    return undefined;
  }

  /**
   * The latest N-PORT filing of each fund. A trust (one CIK) files one per
   * series, which only the header of a filing names, hence the headers are
   * read, the newest first, until no fund waits for this trust any more. A
   * fund which the list of tickers lacks waits for every trust and is matched
   * by the tickers of the classes in the header. A trust which cannot be read
   * fails only its own funds.
   */
  private async findLatestFilings({
    seriesBySymbol,
    userAgent
  }: {
    seriesBySymbol: Map<string, FundSeries | undefined>;
    userAgent: string;
  }) {
    const errorsBySymbol = new Map<string, string>();
    const filingsBySymbol = new Map<string, SeriesFiling>();
    const since = format(
      subDays(new Date(), FILING_LOOKBACK_IN_DAYS),
      'yyyy-MM-dd'
    );

    const ciks = [
      ...new Set(
        [...seriesBySymbol.values()].filter(Boolean).map(({ cik }) => {
          return cik;
        })
      )
    ];

    for (const cik of ciks) {
      const getWaitingSymbols = () => {
        return [...seriesBySymbol.entries()]
          .filter(([symbol, series]) => {
            return (
              !filingsBySymbol.has(symbol) && (!series || series.cik === cik)
            );
          })
          .map(([symbol]) => {
            return symbol;
          });
      };

      try {
        const submissions = await this.secEdgarClientService.getJson(
          `https://data.sec.gov/submissions/CIK${cik.padStart(10, '0')}.json`,
          userAgent
        );

        const filings = getNportFilings({ cik, since, submissions }).slice(
          0,
          MAX_HEADERS_PER_TRUST
        );

        for (const filing of filings) {
          const waitingSymbols = getWaitingSymbols();

          if (waitingSymbols.length === 0) {
            break;
          }

          const tickersBySeries = parseFilingHeaderSeries(
            await this.secEdgarClientService.getText(
              filing.headerUrl,
              userAgent
            )
          );

          for (const symbol of waitingSymbols) {
            const series = seriesBySymbol.get(symbol);

            for (const [seriesId, classTickers] of tickersBySeries) {
              if (
                series
                  ? series.seriesId === seriesId
                  : classTickers.includes(symbol.toUpperCase())
              ) {
                filingsBySymbol.set(symbol, { ...filing, seriesId });

                break;
              }
            }
          }
        }
      } catch (error) {
        const message = `Could not read the filings of CIK ${cik}: ${getErrorMessage(error)}`;

        this.logger.warn(message);

        for (const [symbol, series] of seriesBySymbol) {
          if (series?.cik === cik && !filingsBySymbol.has(symbol)) {
            errorsBySymbol.set(symbol, message);
          }
        }
      }
    }

    return { errorsBySymbol, filingsBySymbol };
  }

  private async refreshFund({
    filing,
    symbol,
    symbolProfileId,
    userAgent
  }: {
    filing: SeriesFiling;
    symbol: string;
    symbolProfileId: string;
    userAgent: string;
  }): Promise<FundLookThroughResult> {
    const [override, previous] = await Promise.all([
      this.prismaService.assetProfileOverrides.findUnique({
        select: { countries: true, holdings: true },
        where: { symbolProfileId }
      }),
      this.prismaService.patFundLookThrough.findUnique({
        where: { symbolProfileId }
      })
    ]);

    const isOverrideEmpty =
      !isNonEmptyArray(override?.countries) &&
      !isNonEmptyArray(override?.holdings);

    const isOverrideOurs =
      !isOverrideEmpty &&
      Boolean(previous?.writtenHash) &&
      previous.writtenHash ===
        getLookThroughHash({
          countries: override.countries,
          holdings: override.holdings
        });

    if (!isOverrideEmpty && !isOverrideOurs) {
      return this.record({
        filing,
        symbol,
        symbolProfileId,
        status: 'MANUAL_OVERRIDE',
        writtenHash: previous?.writtenHash
      });
    }

    if (isOverrideOurs && previous.accessionNumber === filing.accessionNumber) {
      return this.record({
        filing,
        symbol,
        symbolProfileId,
        countries: previous.countries,
        holdings: previous.holdings,
        reportDate: previous.reportDate,
        status: 'UNCHANGED',
        writtenHash: previous.writtenHash
      });
    }

    const portfolio = parseNportPortfolio(
      await this.secEdgarClientService.getText(
        filing.primaryDocumentUrl,
        userAgent
      )
    );

    if (portfolio.seriesId && portfolio.seriesId !== filing.seriesId) {
      throw new Error(
        `The filing is of series ${portfolio.seriesId}, not ${filing.seriesId}`
      );
    }

    if (portfolio.countries.length === 0) {
      return this.record({
        filing,
        symbol,
        symbolProfileId,
        reportDate: portfolio.reportDate,
        status: 'NO_DATA',
        writtenHash: previous?.writtenHash
      });
    }

    const data = {
      countries: portfolio.countries as unknown as Prisma.InputJsonArray,
      holdings: portfolio.holdings as unknown as Prisma.InputJsonArray
    };

    const result: FundLookThroughResult = {
      symbol,
      countries: portfolio.countries.length,
      holdings: portfolio.holdings.length,
      reportDate: portfolio.reportDate,
      status: 'UPDATED'
    };

    // The override and the hash of it are written together or not at all
    await this.prismaService.$transaction([
      this.prismaService.assetProfileOverrides.upsert({
        create: { ...data, symbolProfileId },
        update: data,
        where: { symbolProfileId }
      }),
      this.upsertRecord({
        ...result,
        filing,
        symbolProfileId,
        writtenHash: getLookThroughHash(portfolio)
      })
    ]);

    return result;
  }

  private async record(
    record: FundLookThroughResult & {
      filing: SeriesFiling;
      symbolProfileId: string;
      writtenHash?: string;
    }
  ): Promise<FundLookThroughResult> {
    await this.upsertRecord(record);

    const { countries = 0, holdings = 0, reportDate, status, symbol } = record;

    return { countries, holdings, reportDate, status, symbol };
  }

  /**
   * Records a fund without a usable filing. The rest of the record stays as
   * it was, above all the hash, so that the override stays recognized.
   */
  private async recordFailure({
    error,
    status,
    symbol,
    symbolProfileId
  }: {
    error?: string;
    status: Extract<FundLookThroughStatus, 'FAILED' | 'NO_FILING'>;
    symbol: string;
    symbolProfileId: string;
  }): Promise<FundLookThroughResult> {
    const data = {
      status,
      symbol,
      checkedAt: new Date(),
      error: error?.slice(0, MAX_ERROR_LENGTH) ?? null
    };

    const { countries, holdings, reportDate } =
      await this.prismaService.patFundLookThrough.upsert({
        create: { ...data, symbolProfileId },
        update: data,
        where: { symbolProfileId }
      });

    return {
      countries,
      holdings,
      status,
      symbol,
      reportDate: reportDate ?? undefined
    };
  }

  private upsertRecord({
    countries = 0,
    filing,
    holdings = 0,
    reportDate,
    status,
    symbol,
    symbolProfileId,
    writtenHash
  }: FundLookThroughResult & {
    filing: SeriesFiling;
    symbolProfileId: string;
    writtenHash?: string;
  }) {
    const data = {
      countries,
      holdings,
      status,
      symbol,
      accessionNumber: filing.accessionNumber,
      checkedAt: new Date(),
      error: null,
      reportDate: reportDate ?? null,
      seriesId: filing.seriesId,
      writtenHash: writtenHash ?? null
    };

    return this.prismaService.patFundLookThrough.upsert({
      create: { ...data, symbolProfileId },
      update: data,
      where: { symbolProfileId }
    });
  }

  private async runRefresh() {
    try {
      await this.refresh();
    } catch (error) {
      this.logger.error(`Fund look-through failed: ${getErrorMessage(error)}`);
    }
  }

  private async runRefreshIfStale() {
    try {
      const lastChecked = await this.prismaService.patFundLookThrough.findFirst(
        {
          orderBy: { checkedAt: 'desc' },
          select: { checkedAt: true }
        }
      );

      if (
        !lastChecked ||
        lastChecked.checkedAt < subDays(new Date(), REFRESH_AGE_IN_DAYS)
      ) {
        await this.runRefresh();
      }
    } catch (error) {
      this.logger.warn(
        `Could not check the age of the fund look-through: ${getErrorMessage(error)}`
      );
    }
  }
}
