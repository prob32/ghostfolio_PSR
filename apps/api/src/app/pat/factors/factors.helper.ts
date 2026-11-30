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
import {
  PAT_FACTOR_BLOCKS,
  PAT_FACTOR_KEYS,
  PAT_FACTOR_MODEL_STALE_AFTER_DAYS
} from '@ghostfolio/common/pat/factors';
import type {
  PatFactorBlock,
  PatFactorBlockView,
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

export type PatHoldingBlock = Exclude<PatFactorBlock, 'TOTAL'>;

/** A holding of one part of the portfolio, as Ghostfolio gives it */
export interface PatFactorPosition {
  assetSubClass?: string | null;
  block: PatHoldingBlock;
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

const FUND_ASSET_SUB_CLASSES = new Set(['ETF', 'MUTUALFUND']);

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export function getScoreKey({
  dataSource,
  symbol
}: {
  dataSource: DataSource | string;
  symbol: string;
}) {
  return `${dataSource}|${symbol}`;
}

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
      return [getScoreKey(score), score];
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
    return scores.has(getScoreKey(position));
  });
  const scoredValue = sumValues(scored);

  const risk = getRisk({ invested, payload, scores });

  const blocks = PAT_FACTOR_BLOCKS.map<PatFactorBlockView>((block) => {
    const members =
      block === 'TOTAL'
        ? invested
        : invested.filter((position) => {
            return position.block === block;
          });
    const membersScored = members.filter((position) => {
      return scores.has(getScoreKey(position));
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
      push:
        block === 'TOTAL' || scoredValue === 0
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
    const score = scores.get(getScoreKey(position));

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
      return !scores.has(getScoreKey(position));
    });

    if (unscored.length > 0) {
      notices.push(
        `No factor score for ${formatSymbols(unscored)} (${formatShare(
          sumValues(unscored) / investedValue
        )} of invested money); the leans leave them out.`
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
 * buy is paid from the cash of its part of the portfolio and a sale adds to
 * it. Cash which a buy would take below 0 is assumed to be new money.
 */
export function applyValueChanges({
  changes,
  positions
}: {
  changes: (Pick<
    PatFactorPosition,
    'block' | 'dataSource' | 'symbol' | 'value'
  > & {
    profile?: Partial<
      Pick<
        PatFactorPosition,
        'assetSubClass' | 'countries' | 'name' | 'sectors'
      >
    >;
  })[];
  positions: PatFactorPosition[];
}): { notices: string[]; positions: PatFactorPosition[] } {
  const notices: string[] = [];
  const result = positions.map((position) => {
    return { ...position };
  });

  const cashChangeByBlock = new Map<PatHoldingBlock, number>();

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

    cashChangeByBlock.set(
      change.block,
      (cashChangeByBlock.get(change.block) ?? 0) - applied
    );
  }

  for (const [block, cashChange] of cashChangeByBlock) {
    const cashPositions = result.filter((position) => {
      return position.block === block && position.isCash;
    });
    const cash = sumValues(cashPositions);
    const newCash = cash + cashChange;

    if (newCash < 0) {
      notices.push(
        'The buys cost more than the cash on hand; the after view assumes new money for the difference.'
      );
    }

    const target = Math.max(newCash, 0);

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
    } else {
      // Scales the cash of every currency alike
      for (const position of cashPositions) {
        position.value = cash > 0 ? (position.value / cash) * target : 0;
      }

      if (cash === 0) {
        cashPositions[0].value = target;
      }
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
  const members =
    scope === 'TOTAL'
      ? invested
      : invested.filter(({ block }) => {
          return block === scope;
        });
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

      for (const { symbol, value: positionValue } of members) {
        valueBySymbol.set(
          symbol,
          (valueBySymbol.get(symbol) ?? 0) + positionValue
        );
      }

      const [largestSymbol, largestValue] = [...valueBySymbol].sort((a, b) => {
        return b[1] - a[1] || a[0].localeCompare(b[0]);
      })[0];

      view.coverage = 1;
      view.largestSymbol = largestSymbol;
      view.value = largestValue / value;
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
      let covered = 0;
      let nonUs = 0;

      for (const position of members) {
        const total = position.countries.reduce((sum, { weight }) => {
          return sum + weight;
        }, 0);

        if (total > 0) {
          covered += position.value;
          nonUs +=
            (position.value *
              position.countries
                .filter(({ code }) => {
                  return code?.toUpperCase() !== 'US';
                })
                .reduce((sum, { weight }) => {
                  return sum + weight;
                }, 0)) /
            total;
        }
      }

      view.coverage = covered / value;
      view.value = covered > 0 ? nonUs / covered : null;
      break;
    }
    case 'SECTOR_VS_BENCHMARK': {
      const sector = guardrail.sector?.toLowerCase();
      const benchmarkShare = payload.benchmark?.sectors.find(({ name }) => {
        return name.toLowerCase() === sector;
      })?.weight;
      let covered = 0;
      let inSector = 0;

      for (const position of members) {
        const total = position.sectors.reduce((sum, { weight }) => {
          return sum + weight;
        }, 0);

        if (total > 0) {
          covered += position.value;
          inSector +=
            (position.value *
              position.sectors
                .filter(({ name }) => {
                  return name?.toLowerCase() === sector;
                })
                .reduce((sum, { weight }) => {
                  return sum + weight;
                }, 0)) /
            total;
        }
      }

      view.coverage = covered / value;

      if (covered > 0) {
        view.sectorShare = inSector / covered;
      }

      if (benchmarkShare !== undefined) {
        view.benchmarkShare = benchmarkShare;
      }

      view.value =
        covered > 0 && benchmarkShare > 0
          ? inSector / covered / benchmarkShare
          : null;
      break;
    }
    case 'EXPENSE_RATIO': {
      const funds = members.filter(({ assetSubClass, dataSource, symbol }) => {
        return (
          FUND_ASSET_SUB_CLASSES.has(assetSubClass ?? '') ||
          scores.get(getScoreKey({ dataSource, symbol }))?.expenseRatio !==
            undefined
        );
      });
      const withRatio = funds.filter((position) => {
        return scores.get(getScoreKey(position))?.expenseRatio !== undefined;
      });
      const fundsValue = sumValues(funds);
      const withRatioValue = sumValues(withRatio);

      view.coverage = fundsValue > 0 ? withRatioValue / fundsValue : null;
      view.value =
        withRatioValue > 0
          ? withRatio.reduce((sum, position) => {
              return (
                sum +
                position.value * scores.get(getScoreKey(position)).expenseRatio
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
      scores.has(getScoreKey(position)) && indexBySymbol.has(position.symbol)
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
  const blockWeights: Partial<Record<PatHoldingBlock, number[]>> = {};

  for (const block of ['IRON_GATE', 'OWN'] as const) {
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
    const score = scores.get(getScoreKey(position));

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

function sumValues(positions: Pick<PatFactorPosition, 'value'>[]) {
  return positions.reduce((sum, { value }) => {
    return sum + value;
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
      if (!guardrail.sector) {
        problems.push(`guardrail ${guardrail.id} needs a sector`);
      }

      if (!payload.benchmark) {
        problems.push(`guardrail ${guardrail.id} needs a benchmark`);
      }
    }
  }

  return problems;
}

/** Gives the sha256 of a model, the same for the same content */
export function getFactorModelSha256(payload: PatFactorModelPayload) {
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

/** JSON with the keys of each object sorted; arrays keep their order */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value
      .map((item) => {
        return stableStringify(item);
      })
      .join(',')}]`;
  }

  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .filter((key) => {
        return (value as Record<string, unknown>)[key] !== undefined;
      })
      .sort()
      .map((key) => {
        return `${JSON.stringify(key)}:${stableStringify(
          (value as Record<string, unknown>)[key]
        )}`;
      })
      .join(',')}}`;
  }

  return JSON.stringify(value);
}
