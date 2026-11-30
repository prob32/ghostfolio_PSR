/**
 * Fork (prob32/ghostfolio_PSR): the arithmetic of the Factors tab, without
 * I/O, so that it can be tested on its own.
 *
 * - A part of the portfolio (Iron Gate, the own money, the total) loads on a
 *   factor with the value-weighted loadings of its holdings. Only holdings
 *   with a score count; the coverage says how much of the money that is.
 * - The push of a part is what it adds to the total's loading. The pushes of
 *   Iron Gate and the own money add up to the total.
 * - The risk is the Euler split of the variance, w_i (Σw)_i / w'Σw, on the
 *   covariance of the model.
 * - Cash and cash-like funds (e.g. a money market fund) are left out of the
 *   invested money and only show as the cash share.
 *
 * Every result is a share; the values of the positions never leave here.
 */
import { getAssetProfileIdentifier } from '@ghostfolio/common/helper';
import {
  PAT_FACTOR_BLOCKS,
  PAT_FACTOR_HOLDING_BLOCKS,
  PAT_FACTOR_KEYS,
  PAT_FACTOR_MODEL_STALE_AFTER_DAYS
} from '@ghostfolio/common/pat/factors';
import type {
  PatFactorBlock,
  PatFactorBlockView,
  PatFactorHoldingBlock,
  PatFactorHoldingView,
  PatFactorLoadings,
  PatFactorModelPayload,
  PatFactorModelSummary,
  PatFactorScore,
  PatFactorView,
  PatGuardrail,
  PatGuardrailView,
  PatRiskView
} from '@ghostfolio/common/pat/factors';
import type { PatTicketSizing } from '@ghostfolio/common/pat/research';
import { DataSource } from '@ghostfolio/prisma/enums';

import { createHash } from 'node:crypto';

import { stableStringify } from '../api/pat-api.helper';

/** A holding of one part of the portfolio, as Ghostfolio gives it */
export interface PatFactorPosition {
  assetSubClass?: string | null;
  block: PatFactorHoldingBlock;
  /** Weights are fractions which add up to 1 */
  countries: { code: string; weight: number }[];
  dataSource: DataSource;
  isCash: boolean;
  name: string;
  sectors: { name: string; weight: number }[];
  symbol: string;
  /** In the base currency of the user */
  value: number;
}

export interface PatFactorModelInput {
  payload: PatFactorModelPayload;
  summary: PatFactorModelSummary;
}

/** A change of value of a holding in an account, e.g. a leg of a ticket */
export interface PatValueChange extends Pick<
  PatFactorPosition,
  'block' | 'dataSource' | 'symbol' | 'value'
> {
  accountId: string;
  /** The profile of a symbol which the part does not hold yet */
  profile?: Partial<
    Pick<PatFactorPosition, 'assetSubClass' | 'countries' | 'name' | 'sectors'>
  >;
}

/** Values below this, in the base currency, count as nothing */
export const VALUE_EPSILON = 0.005;

const FUND_ASSET_SUB_CLASSES = new Set(['ETF', 'MUTUALFUND']);

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export function isFactorModelStale({
  asOf,
  now
}: {
  asOf: Date | string;
  now: Date;
}) {
  return (
    now.getTime() - new Date(asOf).getTime() >
    PAT_FACTOR_MODEL_STALE_AFTER_DAYS * MILLISECONDS_PER_DAY
  );
}

/**
 * Gives the covariance of row i and column j from the lower triangle, or
 * undefined if the triangle is too short
 */
export function getCovariance(lowerTriangle: number[], i: number, j: number) {
  const [row, column] = i >= j ? [i, j] : [j, i];

  return lowerTriangle[(row * (row + 1)) / 2 + column];
}

/** Number of values in the lower triangle of an n x n matrix */
export function getLowerTriangleLength(n: number) {
  return (n * (n + 1)) / 2;
}

export function buildFactorView({
  computedAt,
  ironGateConfigured,
  model,
  positions
}: {
  computedAt: Date;
  ironGateConfigured: boolean;
  model: PatFactorModelInput | null;
  positions: PatFactorPosition[];
}): PatFactorView {
  const notices: string[] = [];
  const payload = model?.payload;

  const cashLikeSymbols = new Set(payload?.cashLikeSymbols ?? []);
  const scores = new Map<string, PatFactorScore>(
    (payload?.scores ?? []).map((score) => {
      return [getAssetProfileIdentifier(score), score];
    })
  );

  let cashValue = 0;
  let totalValue = 0;
  const invested: PatFactorPosition[] = [];

  for (const position of mergePositions(positions)) {
    if (!(position.value > 0)) {
      continue;
    }

    totalValue += position.value;

    if (position.isCash || cashLikeSymbols.has(position.symbol)) {
      cashValue += position.value;
    } else {
      invested.push(position);
    }
  }

  invested.sort((a, b) => {
    return b.value - a.value || a.symbol.localeCompare(b.symbol);
  });

  const investedValue = sumValues(invested);
  const scored = invested.filter((position) => {
    return scores.has(getAssetProfileIdentifier(position));
  });
  const scoredValue = sumValues(scored);

  const risk = getRisk({ invested, payload, scores });

  const blocks = PAT_FACTOR_BLOCKS.map<PatFactorBlockView>((block) => {
    const members = getBlockMembers(invested, block);
    const membersScored = members.filter((position) => {
      return scores.has(getAssetProfileIdentifier(position));
    });
    const value = sumValues(members);
    const valueScored = sumValues(membersScored);

    return {
      block,
      coverage: value > 0 ? valueScored / value : 0,
      exposure:
        valueScored > 0
          ? getWeightedLoadings({
              positions: membersScored,
              scores,
              value: valueScored
            })
          : null,
      // A part without a scored holding adds nothing it could show
      push:
        block === 'TOTAL' || valueScored === 0
          ? null
          : getWeightedLoadings({
              positions: membersScored,
              scores,
              value: scoredValue
            }),
      riskShare: risk ? (risk.blocks[block]?.riskShare ?? 0) : null,
      shareOfInvested: investedValue > 0 ? value / investedValue : 0,
      volatility: risk ? (risk.blocks[block]?.volatility ?? null) : null
    };
  });

  const holdings = invested.map<PatFactorHoldingView>((position) => {
    const score = scores.get(getAssetProfileIdentifier(position));

    return {
      block: position.block,
      dataSource: position.dataSource,
      name: score?.name ?? position.name,
      riskShare: risk
        ? (risk.positions.get(getPositionKey(position)) ?? null)
        : null,
      score: score
        ? {
            frequency: score.frequency,
            loadings: pickLoadings(score.loadings),
            periods: score.periods,
            proxyShare: score.proxyShare ?? null,
            r2: score.r2,
            region: score.region,
            tStats: pickLoadings(score.tStats)
          }
        : null,
      symbol: position.symbol,
      weight: investedValue > 0 ? position.value / investedValue : 0
    };
  });

  const guardrails = (payload?.guardrails ?? []).map((guardrail) => {
    return getGuardrailView({ guardrail, invested, payload, scores });
  });

  if (!model) {
    notices.push(
      'No factor scores are published yet, so the leans and the risk are empty.'
    );
  } else if (model.summary.isStale) {
    notices.push(
      `The factor scores date from ${model.summary.asOf.slice(0, 10)}, more than ${PAT_FACTOR_MODEL_STALE_AFTER_DAYS} days ago.`
    );
  }

  if (!ironGateConfigured) {
    notices.push(
      'PAT_IRON_GATE_ACCOUNT_IDS is not set, so every account counts as your own money.'
    );
  }

  if (model && investedValue > 0) {
    const unscored = invested.filter((position) => {
      return !scores.has(getAssetProfileIdentifier(position));
    });

    if (unscored.length > 0) {
      notices.push(
        `No factor score for ${formatSymbols(unscored)} (${formatShare(
          sumValues(unscored) / investedValue
        )} of invested money); the leans leave them out.`
      );
    }

    notices.push(
      ...getBreakdownNotices({ invested, investedValue, payload, scores })
    );

    const unmatchedSectors = getUnmatchedSectors({ invested, payload });

    if (unmatchedSectors.length > 0) {
      notices.push(
        `The benchmark has no weight for ${unmatchedSectors.join(', ')}, so no sector guardrail compares ${
          unmatchedSectors.length === 1 ? 'it' : 'them'
        }.`
      );
    }

    if (risk && risk.view.coverage < 1) {
      notices.push(
        `The risk covers ${formatShare(risk.view.coverage)} of invested money; the rest has no covariance.`
      );
    }
  }

  return {
    blocks,
    guardrails,
    holdings,
    ironGateConfigured,
    notices,
    cashShare: totalValue > 0 ? cashValue / totalValue : 0,
    computedAt: computedAt.toISOString(),
    model: model?.summary ?? null,
    risk: risk?.view ?? null
  };
}

/** Change of value of the position which a leg of a ticket brings */
export function getLegValueChange({
  action,
  amountInBaseCurrency,
  position,
  priceInBaseCurrency,
  sizing
}: {
  action: 'BUY' | 'SELL';
  /** For AMOUNT: the amount, converted from the account's currency */
  amountInBaseCurrency?: number;
  /** The position in the leg's account, if any */
  position?: { quantity: number; value: number };
  priceInBaseCurrency?: number;
  sizing: PatTicketSizing;
}): { notice?: string; value: number | null } {
  if (action === 'SELL') {
    const available = Math.max(position?.value ?? 0, 0);
    const quantity = position?.quantity ?? 0;

    if (available === 0) {
      return { notice: 'nothing held to sell', value: 0 };
    }

    switch (sizing.type) {
      case 'ALL':
        return { value: -available };
      case 'FRACTION':
        return { value: -available * clamp(sizing.value ?? 0, 0, 1) };
      case 'SHARES':
        return quantity > 0
          ? { value: -available * clamp((sizing.value ?? 0) / quantity, 0, 1) }
          : { notice: 'no share count held', value: null };
      case 'AMOUNT':
        return amountInBaseCurrency === undefined
          ? { notice: 'the amount could not be converted', value: null }
          : { value: -Math.min(available, Math.max(amountInBaseCurrency, 0)) };
    }
  }

  switch (sizing.type) {
    case 'SHARES':
      return priceInBaseCurrency === undefined
        ? { notice: 'no price', value: null }
        : { value: Math.max(sizing.value ?? 0, 0) * priceInBaseCurrency };
    case 'AMOUNT':
      return amountInBaseCurrency === undefined
        ? { notice: 'the amount could not be converted', value: null }
        : { value: Math.max(amountInBaseCurrency, 0) };
    default:
      // ALL and FRACTION are refused for a buy when a ticket is published
      return { notice: `a buy cannot be sized as ${sizing.type}`, value: null };
  }
}

/**
 * Applies changes of value, e.g. the legs of a ticket, to the positions. A
 * buy is paid from the cash of its account and a sale adds to it. Where the
 * buys of an account cost more than its cash, the difference is assumed to
 * be new money. A cash-like fund (e.g. SWVXX) pays for a buy only when a leg
 * sells it, as at the broker.
 */
export function applyValueChanges({
  cashByAccount,
  changes,
  positions
}: {
  /** Cash of each account of a change, in the base currency */
  cashByAccount: Map<string, number>;
  changes: PatValueChange[];
  positions: PatFactorPosition[];
}): { notices: string[]; positions: PatFactorPosition[] } {
  const notices: string[] = [];
  const result = positions.map((position) => {
    return { ...position };
  });

  const accounts = new Map<
    string,
    { block: PatFactorHoldingBlock; cashChange: number; symbols: Set<string> }
  >();

  for (const change of changes) {
    const position = result.find(({ block, dataSource, isCash, symbol }) => {
      return (
        !isCash &&
        block === change.block &&
        dataSource === change.dataSource &&
        symbol === change.symbol
      );
    });

    let applied = change.value;

    if (position) {
      const value = Math.max(position.value + change.value, 0);

      applied = value - position.value;
      position.value = value;
    } else if (change.value > 0) {
      result.push({
        assetSubClass: change.profile?.assetSubClass ?? null,
        block: change.block,
        countries: change.profile?.countries ?? [],
        dataSource: change.dataSource,
        isCash: false,
        name: change.profile?.name ?? change.symbol,
        sectors: change.profile?.sectors ?? [],
        symbol: change.symbol,
        value: change.value
      });
    } else {
      applied = 0;
    }

    const account = accounts.get(change.accountId) ?? {
      block: change.block,
      cashChange: 0,
      symbols: new Set<string>()
    };

    account.cashChange -= applied;

    if (applied > 0) {
      account.symbols.add(change.symbol);
    }

    accounts.set(change.accountId, account);
  }

  const cashChangeByBlock = new Map<PatFactorHoldingBlock, number>();

  for (const [accountId, { block, cashChange, symbols }] of accounts) {
    const cash = Math.max(cashByAccount.get(accountId) ?? 0, 0);

    if (cash + cashChange < -VALUE_EPSILON) {
      notices.push(
        `The buys of ${[...symbols].join(', ')} cost more than the cash of their account; the after view assumes new money for the difference.`
      );
    }

    // The cash of an account goes down to 0, not below
    cashChangeByBlock.set(
      block,
      (cashChangeByBlock.get(block) ?? 0) + Math.max(cashChange, -cash)
    );
  }

  for (const [block, cashChange] of cashChangeByBlock) {
    const cashPositions = result.filter((position) => {
      return position.block === block && position.isCash;
    });
    const cash = sumValues(cashPositions);
    const target = Math.max(cash + cashChange, 0);

    if (cashPositions.length === 0) {
      if (target > 0) {
        result.push({
          block,
          countries: [],
          dataSource: DataSource.MANUAL,
          isCash: true,
          name: 'Cash',
          sectors: [],
          symbol: 'CASH',
          value: target
        });
      }
    } else if (cash > 0) {
      // Scales the cash of every currency alike
      for (const position of cashPositions) {
        position.value = (position.value / cash) * target;
      }
    } else {
      cashPositions[0].value = target;
    }
  }

  return { notices, positions: result };
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), maximum);
}

function formatShare(share: number) {
  return `${(share * 100).toFixed(1)}%`;
}

function formatSymbols(positions: PatFactorPosition[]) {
  const symbols = [
    ...new Set(
      positions.map(({ symbol }) => {
        return symbol;
      })
    )
  ];

  return symbols.length > 5
    ? `${symbols.slice(0, 5).join(', ')} and ${symbols.length - 5} more`
    : symbols.join(', ');
}

/**
 * Sectors of the holdings which the benchmark does not weigh, e.g. a name
 * spelled another way, when a guardrail compares sectors
 */
function getUnmatchedSectors({
  invested,
  payload
}: {
  invested: PatFactorPosition[];
  payload: PatFactorModelPayload;
}) {
  if (
    !payload.guardrails?.some(({ metric }) => {
      return metric === 'SECTOR_VS_BENCHMARK';
    })
  ) {
    return [];
  }

  const weighed = getWeighedSectors(payload);

  return [
    ...new Set(
      invested.flatMap(({ sectors }) => {
        return sectors
          .filter(({ name, weight }) => {
            return (
              weight > 0 &&
              !!name &&
              !weighed.some((sector) => {
                return isSameSector(sector.name, name);
              })
            );
          })
          .map(({ name }) => {
            return name;
          });
      })
    )
  ].sort();
}

/** The sectors of the benchmark with a weight, which a guardrail can read */
function getWeighedSectors(payload: PatFactorModelPayload) {
  return (payload.benchmark?.sectors ?? []).filter(({ weight }) => {
    return weight > 0;
  });
}

/** Sector names match whatever their case, e.g. "Technology" and "technology" */
function isSameSector(a: string | null | undefined, b: string) {
  return a?.toLowerCase() === b.toLowerCase();
}

/** The positions of a part, or every position for TOTAL */
function getBlockMembers(
  positions: PatFactorPosition[],
  block: PatFactorBlock
) {
  return block === 'TOTAL'
    ? positions
    : positions.filter((position) => {
        return position.block === block;
      });
}

/**
 * Share of the money which matches, over the positions whose share is
 * known; covered is the value of those positions
 */
function getCoveredShare({
  positions,
  shareOf
}: {
  positions: PatFactorPosition[];
  /** Share of a position which matches, or null if it is unknown */
  shareOf: (position: PatFactorPosition) => number | null;
}) {
  let covered = 0;
  let matched = 0;

  for (const position of positions) {
    const share = shareOf(position);

    if (share !== null) {
      covered += position.value;
      matched += position.value * share;
    }
  }

  return { covered, share: covered > 0 ? matched / covered : null };
}

/** Share of the items of a breakdown which match, or null without items */
function getItemShare<T extends { weight: number }>(
  items: T[],
  isMatch: (item: T) => boolean
) {
  return hasBreakdown(items)
    ? sumWeights(items.filter(isMatch)) / sumWeights(items)
    : null;
}

/**
 * Share of a holding outside the US, by its countries or, without them
 * (e.g. an ETF which Yahoo gives no countries of), by the market of its
 * factor score: US is inside, developed ex US and emerging are outside;
 * null if neither is known
 */
function getNonUsShare(
  position: PatFactorPosition,
  scores: Map<string, PatFactorScore>
) {
  const share = getItemShare(position.countries, ({ code }) => {
    return code?.toUpperCase() !== 'US';
  });

  if (share !== null) {
    return share;
  }

  const region = scores.get(getAssetProfileIdentifier(position))?.region;

  return region ? (region === 'US' ? 0 : 1) : null;
}

/**
 * Names the holdings which a guardrail reads without the breakdown it
 * needs: those without countries, read by the market of their score or
 * left out of the share outside the US, and those without sectors, left
 * out of the sector guardrails
 */
function getBreakdownNotices({
  invested,
  investedValue,
  payload,
  scores
}: {
  invested: PatFactorPosition[];
  investedValue: number;
  payload: PatFactorModelPayload;
  scores: Map<string, PatFactorScore>;
}) {
  const notices: string[] = [];
  const shareOfInvested = (positions: PatFactorPosition[]) => {
    return formatShare(sumValues(positions) / investedValue);
  };

  const withoutCountries = getReadBy({
    invested,
    payload,
    metric: 'NON_US_SHARE'
  }).filter(({ countries }) => {
    return !hasBreakdown(countries);
  });
  const byRegion = withoutCountries.filter((position) => {
    return scores.has(getAssetProfileIdentifier(position));
  });
  const unknown = withoutCountries.filter((position) => {
    return !scores.has(getAssetProfileIdentifier(position));
  });

  if (byRegion.length > 0) {
    notices.push(
      `No countries for ${formatSymbols(byRegion)} (${shareOfInvested(
        byRegion
      )} of invested money); the non-US share counts each by the market of its factor score.`
    );
  }

  if (unknown.length > 0) {
    notices.push(
      `No countries and no factor score for ${formatSymbols(unknown)} (${shareOfInvested(
        unknown
      )} of invested money); the non-US share leaves them out.`
    );
  }

  const withoutSectors = getReadBy({
    invested,
    payload,
    metric: 'SECTOR_VS_BENCHMARK'
  }).filter(({ sectors }) => {
    return !hasBreakdown(sectors);
  });

  if (withoutSectors.length > 0) {
    notices.push(
      `No sectors for ${formatSymbols(withoutSectors)} (${shareOfInvested(
        withoutSectors
      )} of invested money); the sector guardrails leave them out.`
    );
  }

  return notices;
}

/** The holdings which some guardrail of the metric reads, by its scope */
function getReadBy({
  invested,
  metric,
  payload
}: {
  invested: PatFactorPosition[];
  metric: PatGuardrail['metric'];
  payload: PatFactorModelPayload;
}) {
  const scopes = new Set(
    (payload.guardrails ?? [])
      .filter((guardrail) => {
        return guardrail.metric === metric;
      })
      .map(({ scope }) => {
        return scope ?? 'TOTAL';
      })
  );

  if (scopes.size === 0) {
    return [];
  }

  return scopes.has('TOTAL')
    ? invested
    : invested.filter(({ block }) => {
        return scopes.has(block);
      });
}

/** A breakdown (countries or sectors) with some weight to share out */
function hasBreakdown(items: { weight: number }[]) {
  return sumWeights(items) > 0;
}

function getGuardrailView({
  guardrail,
  invested,
  payload,
  scores
}: {
  guardrail: PatGuardrail;
  invested: PatFactorPosition[];
  payload: PatFactorModelPayload;
  scores: Map<string, PatFactorScore>;
}): PatGuardrailView {
  const scope = guardrail.scope ?? 'TOTAL';
  const members = getBlockMembers(invested, scope);
  const value = sumValues(members);

  const view: PatGuardrailView = {
    ...guardrail,
    scope,
    coverage: null,
    status: 'NO_DATA',
    value: null
  };

  if (value <= 0) {
    return view;
  }

  switch (guardrail.metric) {
    case 'LARGEST_POSITION': {
      const valueBySymbol = new Map<string, number>();

      for (const position of members) {
        if (isSingleName(position, scores)) {
          valueBySymbol.set(
            position.symbol,
            (valueBySymbol.get(position.symbol) ?? 0) + position.value
          );
        }
      }

      const [largest] = [...valueBySymbol].sort((a, b) => {
        return b[1] - a[1] || a[0].localeCompare(b[0]);
      });

      view.coverage = 1;
      view.value = largest ? largest[1] / value : 0;

      if (largest) {
        view.largestSymbol = largest[0];
      }

      break;
    }
    case 'GROUP_SHARE': {
      const symbols = new Set(guardrail.symbols ?? []);

      view.coverage = 1;
      view.value =
        sumValues(
          members.filter(({ symbol }) => {
            return symbols.has(symbol);
          })
        ) / value;
      break;
    }
    case 'NON_US_SHARE': {
      const { covered, share } = getCoveredShare({
        positions: members,
        shareOf: (position) => {
          return getNonUsShare(position, scores);
        }
      });

      view.coverage = covered / value;
      view.value = share;
      break;
    }
    case 'SECTOR_VS_BENCHMARK': {
      // Without a sector, a limit reads the sector furthest above its
      // benchmark weight and a goal the one furthest below
      const order = guardrail.comparison === 'AT_MOST' ? -1 : 1;
      const [reading] = getWeighedSectors(payload)
        .filter(({ name }) => {
          return !guardrail.sector || isSameSector(name, guardrail.sector);
        })
        .flatMap(({ name, weight }) => {
          const { share } = getCoveredShare({
            positions: members,
            shareOf: ({ sectors }) => {
              return getItemShare(sectors, (sector) => {
                return isSameSector(sector.name, name);
              });
            }
          });

          return share === null
            ? []
            : [{ name, share, benchmarkShare: weight, ratio: share / weight }];
        })
        .sort((a, b) => {
          return order * (a.ratio - b.ratio) || a.name.localeCompare(b.name);
        });

      view.coverage =
        getCoveredShare({
          positions: members,
          shareOf: ({ sectors }) => {
            return getItemShare(sectors, () => {
              return true;
            });
          }
        }).covered / value;

      if (reading) {
        view.benchmarkShare = reading.benchmarkShare;
        view.sector = reading.name;
        view.sectorShare = reading.share;
        view.value = reading.ratio;
      }

      break;
    }
    case 'EXPENSE_RATIO': {
      const funds = members.filter((position) => {
        return isFund(position, scores);
      });
      const withRatio = funds.filter((position) => {
        return getExpenseRatio(position, scores) !== undefined;
      });
      const fundsValue = sumValues(funds);
      const withRatioValue = sumValues(withRatio);

      view.coverage = fundsValue > 0 ? withRatioValue / fundsValue : null;
      view.value =
        withRatioValue > 0
          ? withRatio.reduce((sum, position) => {
              return (
                sum + position.value * (getExpenseRatio(position, scores) ?? 0)
              );
            }, 0) / withRatioValue
          : null;
      break;
    }
  }

  if (view.value !== null) {
    view.status = (
      guardrail.comparison === 'AT_MOST'
        ? view.value <= guardrail.target
        : view.value >= guardrail.target
    )
      ? 'MET'
      : 'MISSED';
  }

  return view;
}

function getPositionKey({
  block,
  dataSource,
  symbol
}: Pick<PatFactorPosition, 'block' | 'dataSource' | 'symbol'>) {
  return `${block}|${dataSource}|${symbol}`;
}

function getRisk({
  invested,
  payload,
  scores
}: {
  invested: PatFactorPosition[];
  payload?: PatFactorModelPayload;
  scores: Map<string, PatFactorScore>;
}):
  | {
      blocks: Partial<
        Record<PatFactorBlock, { riskShare: number; volatility: number | null }>
      >;
      positions: Map<string, number>;
      view: PatRiskView;
    }
  | undefined {
  const covariance = payload?.covariance;

  if (!covariance) {
    return undefined;
  }

  const n = covariance.symbols.length;

  if (
    n === 0 ||
    covariance.lowerTriangle.length !== getLowerTriangleLength(n)
  ) {
    return undefined;
  }

  const indexBySymbol = new Map(
    covariance.symbols.map((symbol, index) => {
      return [symbol, index];
    })
  );

  const covered = invested.filter((position) => {
    return (
      scores.has(getAssetProfileIdentifier(position)) &&
      indexBySymbol.has(position.symbol)
    );
  });
  const coveredValue = sumValues(covered);
  const investedValue = sumValues(invested);

  if (coveredValue <= 0) {
    return undefined;
  }

  const getWeights = (positions: PatFactorPosition[]) => {
    const total = sumValues(positions);
    const weights = new Array<number>(n).fill(0);

    for (const position of positions) {
      weights[indexBySymbol.get(position.symbol)] += position.value / total;
    }

    return weights;
  };

  const multiply = (weights: number[]) => {
    return weights.map((_, i) => {
      let sum = 0;

      for (let j = 0; j < n; j++) {
        sum += getCovariance(covariance.lowerTriangle, i, j) * weights[j];
      }

      return sum;
    });
  };

  const dot = (a: number[], b: number[]) => {
    return a.reduce((sum, value, i) => {
      return sum + value * b[i];
    }, 0);
  };

  const weights = getWeights(covered);
  const marginal = multiply(weights);
  const variance = dot(weights, marginal);

  if (!(variance > 0)) {
    return undefined;
  }

  const valueBySymbol = new Map<string, number>();

  for (const position of covered) {
    valueBySymbol.set(
      position.symbol,
      (valueBySymbol.get(position.symbol) ?? 0) + position.value
    );
  }

  const positions = new Map<string, number>();

  for (const position of covered) {
    const i = indexBySymbol.get(position.symbol);
    const shareOfSymbol = position.value / valueBySymbol.get(position.symbol);

    positions.set(
      getPositionKey(position),
      ((weights[i] * marginal[i]) / variance) * shareOfSymbol
    );
  }

  const blocks: Partial<
    Record<PatFactorBlock, { riskShare: number; volatility: number | null }>
  > = { TOTAL: { riskShare: 1, volatility: Math.sqrt(variance) } };
  const blockWeights: Partial<Record<PatFactorHoldingBlock, number[]>> = {};

  for (const block of PAT_FACTOR_HOLDING_BLOCKS) {
    const members = covered.filter((position) => {
      return position.block === block;
    });

    if (sumValues(members) <= 0) {
      blocks[block] = { riskShare: 0, volatility: null };
      continue;
    }

    blockWeights[block] = getWeights(members);

    blocks[block] = {
      riskShare: members.reduce((sum, position) => {
        return sum + positions.get(getPositionKey(position));
      }, 0),
      volatility: Math.sqrt(
        dot(blockWeights[block], multiply(blockWeights[block]))
      )
    };
  }

  const ironGateVolatility = blocks.IRON_GATE?.volatility;
  const ownVolatility = blocks.OWN?.volatility;

  const correlationOwnToIronGate =
    ironGateVolatility && ownVolatility
      ? dot(blockWeights.OWN, multiply(blockWeights.IRON_GATE)) /
        (ironGateVolatility * ownVolatility)
      : null;

  const weightedVolatility = weights.reduce((sum, weight, i) => {
    return (
      sum +
      weight *
        Math.sqrt(Math.max(getCovariance(covariance.lowerTriangle, i, i), 0))
    );
  }, 0);

  return {
    blocks,
    positions,
    view: {
      correlationOwnToIronGate,
      coverage: investedValue > 0 ? coveredValue / investedValue : 0,
      diversificationRatio: weightedVolatility / Math.sqrt(variance),
      method: covariance.method,
      volatility: Math.sqrt(variance)
    }
  };
}

function getWeightedLoadings({
  positions,
  scores,
  value
}: {
  positions: PatFactorPosition[];
  scores: Map<string, PatFactorScore>;
  value: number;
}): PatFactorLoadings {
  const loadings = Object.fromEntries(
    PAT_FACTOR_KEYS.map((key) => {
      return [key, 0];
    })
  ) as PatFactorLoadings;

  for (const position of positions) {
    const score = scores.get(getAssetProfileIdentifier(position));

    for (const key of PAT_FACTOR_KEYS) {
      loadings[key] += (position.value / value) * score.loadings[key];
    }
  }

  return loadings;
}

/** Adds up the values of the same holding of the same part */
function mergePositions(positions: PatFactorPosition[]) {
  const merged = new Map<string, PatFactorPosition>();

  for (const position of positions) {
    const key = `${getPositionKey(position)}|${position.isCash}`;
    const existing = merged.get(key);

    if (existing) {
      existing.value += position.value;
    } else {
      merged.set(key, { ...position });
    }
  }

  return [...merged.values()];
}

function pickLoadings(loadings: PatFactorLoadings): PatFactorLoadings {
  return Object.fromEntries(
    PAT_FACTOR_KEYS.map((key) => {
      return [key, loadings[key]];
    })
  ) as PatFactorLoadings;
}

/** The expense ratio of a score; a null in the model counts as none */
function getExpenseRatio(
  position: PatFactorPosition,
  scores: Map<string, PatFactorScore>
) {
  return (
    scores.get(getAssetProfileIdentifier(position))?.expenseRatio ?? undefined
  );
}

/** A fund by its profile, or by the expense ratio of its score */
function isFund(
  position: PatFactorPosition,
  scores: Map<string, PatFactorScore>
) {
  return (
    FUND_ASSET_SUB_CLASSES.has(position.assetSubClass ?? '') ||
    getExpenseRatio(position, scores) !== undefined
  );
}

/** A single name: a stock held directly, not a fund of many names */
function isSingleName(
  position: PatFactorPosition,
  scores: Map<string, PatFactorScore>
) {
  return position.assetSubClass === 'STOCK' && !isFund(position, scores);
}

function sumValues(positions: Pick<PatFactorPosition, 'value'>[]) {
  return positions.reduce((sum, { value }) => {
    return sum + value;
  }, 0);
}

function sumWeights(items: { weight: number }[]) {
  return items.reduce((sum, { weight }) => {
    return sum + weight;
  }, 0);
}

/**
 * Gives what is wrong with a model across its fields, which the validation
 * of the body cannot see; empty if nothing
 */
export function getFactorModelProblems(payload: PatFactorModelPayload) {
  const problems: string[] = [];

  if (new Date(payload.factorStart) >= new Date(payload.factorEnd)) {
    problems.push('factorStart must be before factorEnd');
  }

  const symbols = new Set<string>();

  for (const { symbol } of payload.scores) {
    if (symbols.has(symbol)) {
      problems.push(`scores name ${symbol} more than once`);
    }

    symbols.add(symbol);
  }

  if (payload.covariance) {
    const { lowerTriangle, symbols: covarianceSymbols } = payload.covariance;
    const n = covarianceSymbols.length;

    if (new Set(covarianceSymbols).size !== n) {
      problems.push('covariance.symbols name a symbol more than once');
    }

    for (const symbol of covarianceSymbols) {
      if (!symbols.has(symbol)) {
        problems.push(`covariance.symbols names ${symbol}, which has no score`);
      }
    }

    if (lowerTriangle.length !== getLowerTriangleLength(n)) {
      problems.push(
        `covariance.lowerTriangle needs ${getLowerTriangleLength(n)} values for ${n} symbols, not ${lowerTriangle.length}`
      );
    } else {
      for (let i = 0; i < n; i++) {
        if (!(getCovariance(lowerTriangle, i, i) > 0)) {
          problems.push(
            `covariance of ${covarianceSymbols[i]} with itself must be above 0`
          );
        }
      }
    }
  }

  const guardrailIds = new Set<string>();

  for (const guardrail of payload.guardrails ?? []) {
    if (guardrailIds.has(guardrail.id)) {
      problems.push(`guardrails name ${guardrail.id} more than once`);
    }

    guardrailIds.add(guardrail.id);

    if (guardrail.metric === 'GROUP_SHARE' && !guardrail.symbols?.length) {
      problems.push(`guardrail ${guardrail.id} needs symbols`);
    }

    if (guardrail.metric === 'SECTOR_VS_BENCHMARK') {
      const { sector } = guardrail;

      if (!payload.benchmark) {
        problems.push(`guardrail ${guardrail.id} needs a benchmark`);
      } else if (
        sector &&
        !getWeighedSectors(payload).some(({ name }) => {
          return isSameSector(name, sector);
        })
      ) {
        problems.push(
          `guardrail ${guardrail.id} names ${guardrail.sector}, which the benchmark does not weigh`
        );
      }
    }
  }

  return problems;
}

/** Gives the sha256 of a model, the same for the same content */
export function getFactorModelSha256(payload: PatFactorModelPayload) {
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}
