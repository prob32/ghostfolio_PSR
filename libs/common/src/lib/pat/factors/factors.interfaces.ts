/**
 * Fork (prob32/ghostfolio_PSR): the factor model which Claude publishes once
 * a month, and the view of the Factors tab which the API works out from it
 * and the live holdings. Shares are fractions (0.1 is 10%); every value in
 * the view is a share, never an amount of money.
 */
import { DataSource } from '@ghostfolio/prisma/enums';

import {
  PAT_FACTOR_BLOCKS,
  PAT_FACTOR_FREQUENCIES,
  PAT_FACTOR_HOLDING_BLOCKS,
  PAT_FACTOR_KEYS,
  PAT_FACTOR_REGIONS,
  PAT_GUARDRAIL_COMPARISONS,
  PAT_GUARDRAIL_METRICS
} from './factors.constants';

export type PatFactorBlock = (typeof PAT_FACTOR_BLOCKS)[number];

export type PatFactorFrequency = (typeof PAT_FACTOR_FREQUENCIES)[number];

export type PatFactorHoldingBlock = (typeof PAT_FACTOR_HOLDING_BLOCKS)[number];

export type PatFactorKey = (typeof PAT_FACTOR_KEYS)[number];

export type PatFactorLoadings = Record<PatFactorKey, number>;

export type PatFactorRegion = (typeof PAT_FACTOR_REGIONS)[number];

export type PatGuardrailComparison = (typeof PAT_GUARDRAIL_COMPARISONS)[number];

export type PatGuardrailMetric = (typeof PAT_GUARDRAIL_METRICS)[number];

/** The loadings of one symbol on the factors of its own market */
export interface PatFactorScore {
  /** e.g. Developed ex-US value, for the funds which a plan considers */
  category?: string;
  dataSource: DataSource;
  /**
   * Annual expense ratio of a fund as a fraction, e.g. 0.0023 for 0.23%;
   * null or left out for a stock
   */
  expenseRatio?: number | null;
  frequency: PatFactorFrequency;
  loadings: PatFactorLoadings;
  name?: string;
  /** Number of returns in the regression, e.g. 36 months */
  periods: number;
  /** Share of the window filled from a proxy, e.g. a mutual fund of the ETF */
  proxyShare?: number;
  r2: number;
  region: PatFactorRegion;
  symbol: string;
  /** Newey-West t-stats of the loadings */
  tStats: PatFactorLoadings;
}

export interface PatFactorCovariance {
  /**
   * Annualized covariance of the returns, the lower triangle row by row:
   * (0,0), (1,0), (1,1), (2,0), (2,1), (2,2), ...
   */
  lowerTriangle: number[];
  /** e.g. daily returns of 3 years to 2026-11-27, annualized by 252 */
  method: string;
  /** Symbol of each row, each one of the scores */
  symbols: string[];
}

export interface PatFactorBenchmarkSector {
  name: string;
  /** Share of the benchmark, 0 to 1 */
  weight: number;
}

export interface PatFactorBenchmark {
  /** e.g. S&P 500 (SPY), Yahoo sector weights of 2026-11-27 */
  label: string;
  /** Named as Ghostfolio names the sectors of a holding, e.g. Healthcare */
  sectors: PatFactorBenchmarkSector[];
}

/** A limit or goal of the strategy framework, e.g. no name over 10% */
export interface PatGuardrail {
  /** Value at baselineDate, e.g. the value when the framework was written */
  baseline?: number;
  baselineDate?: string;
  comparison: PatGuardrailComparison;
  id: string;
  label: string;
  metric: PatGuardrailMetric;
  /** Part of the portfolio which is measured, TOTAL unless given */
  scope?: PatFactorBlock;
  /**
   * For SECTOR_VS_BENCHMARK, e.g. Healthcare; without it, the sector with
   * the largest ratio counts, and the view names it here
   */
  sector?: string;
  /** e.g. strategy framework v1, section 2 */
  source: string;
  /** For GROUP_SHARE, e.g. the mega-caps of Iron Gate */
  symbols?: string[];
  target: number;
}

/** Body of PUT /api/v1/pat/factors/models/:key */
export interface PatFactorModelPayload {
  /** When the model was worked out, e.g. the time of the ledger snapshot */
  asOf: string;
  benchmark?: PatFactorBenchmark;
  /** Symbols which count as cash, e.g. a money market fund like SWVXX */
  cashLikeSymbols?: string[];
  covariance?: PatFactorCovariance;
  /** Last day of the factor returns in the regressions */
  factorEnd: string;
  factorStart: string;
  guardrails?: PatGuardrail[];
  /** How the loadings were worked out */
  method: string;
  scores: PatFactorScore[];
  /** e.g. the script and run which made the model */
  source: string;
}

export interface PatFactorModelSummary {
  asOf: string;
  factorEnd: string;
  factorStart: string;
  hasCovariance: boolean;
  /** asOf is more than PAT_FACTOR_MODEL_STALE_AFTER_DAYS ago */
  isStale: boolean;
  key: string;
  method: string;
  /** When it was published, or last replaced */
  publishedAt: string;
  scoreCount: number;
  sha256: string;
  source: string;
}

export interface PatFactorModel extends PatFactorModelSummary {
  payload: PatFactorModelPayload;
}

export interface PatFactorModelsResponse {
  models: PatFactorModelSummary[];
}

export interface PatFactorModelUpsertResponse {
  changed: boolean;
  created: boolean;
  key: string;
  sha256: string;
}

export interface PatFactorBlockView {
  block: PatFactorBlock;
  /** Share of the block's invested money which has a score */
  coverage: number;
  /** Loadings of the block, weighted by value; null without a score */
  exposure: PatFactorLoadings | null;
  /**
   * What the block adds to the exposure of the total, i.e. its loadings
   * times its share of the total; null for TOTAL
   */
  push: PatFactorLoadings | null;
  /** Share of the total's variance; null without a covariance */
  riskShare: number | null;
  /** Share of the total's invested money */
  shareOfInvested: number;
  /** Annualized volatility of the block on its own, e.g. 0.15 */
  volatility: number | null;
}

export interface PatFactorHoldingScore {
  frequency: PatFactorFrequency;
  loadings: PatFactorLoadings;
  periods: number;
  proxyShare: number | null;
  r2: number;
  region: PatFactorRegion;
  tStats: PatFactorLoadings;
}

export interface PatFactorHoldingView {
  block: PatFactorHoldingBlock;
  dataSource: DataSource;
  name: string;
  /** Share of the total's variance; null without a covariance */
  riskShare: number | null;
  score: PatFactorHoldingScore | null;
  symbol: string;
  /** Share of the total's invested money */
  weight: number;
}

export interface PatRiskView {
  /** Share of the invested money which the covariance covers */
  coverage: number;
  /** Correlation of the own money with Iron Gate; null if one is empty */
  correlationOwnToIronGate: number | null;
  /** Weighted volatility of the holdings over that of the total */
  diversificationRatio: number;
  method: string;
  /** Annualized volatility of the invested money, e.g. 0.17 */
  volatility: number;
}

export interface PatGuardrailView extends PatGuardrail {
  /** Share of the measured money which the value covers */
  coverage: number | null;
  /** For SECTOR_VS_BENCHMARK: the sector's share of the benchmark */
  benchmarkShare?: number;
  /** For LARGEST_POSITION: the symbol of the largest single name */
  largestSymbol?: string;
  scope: PatFactorBlock;
  /** For SECTOR_VS_BENCHMARK: the sector's share of the measured money */
  sectorShare?: number;
  status: 'MET' | 'MISSED' | 'NO_DATA';
  value: number | null;
}

/** GET /api/v1/pat/factors */
export interface PatFactorView {
  blocks: PatFactorBlockView[];
  /** Share of the total value in cash and cash-like funds */
  cashShare: number;
  computedAt: string;
  guardrails: PatGuardrailView[];
  holdings: PatFactorHoldingView[];
  /** PAT_IRON_GATE_ACCOUNT_IDS is set */
  ironGateConfigured: boolean;
  model: PatFactorModelSummary | null;
  /** What the view leaves out or assumes, in plain words */
  notices: string[];
  risk: PatRiskView | null;
}

/** GET /api/v1/pat/factors/tickets/:key: the portfolio before and after */
export interface PatTicketImpact {
  after: PatFactorView;
  before: PatFactorView;
  /** What the after view assumes, e.g. a price of a symbol not held */
  notices: string[];
  ticketKey: string;
  ticketRevision: number;
}
