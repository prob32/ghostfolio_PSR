/**
 * Fork (prob32/ghostfolio_PSR): words, numbers and chart rows of the Factors
 * tab, without Angular, so that they can be tested on their own. Every value
 * is a share or a loading; the tab never shows an amount of money.
 */
import { PAT_FACTOR_T_STAT_THRESHOLD } from '@ghostfolio/common/pat/factors';
import type {
  PatFactorBlock,
  PatFactorHoldingView,
  PatFactorKey,
  PatFactorView,
  PatGuardrailView,
  PatTicketImpact
} from '@ghostfolio/common/pat/factors';

export interface PatFactorLabel {
  /** What a loading above 0 means */
  above: string;
  /** What a loading below 0 means */
  below: string;
  /** One line on what the factor measures */
  description: string;
  name: string;
  /** Words at the two ends of a row of a chart, below 0 then above 0 */
  poles: [string, string];
}

export const FACTOR_LABELS: Record<PatFactorKey, PatFactorLabel> = {
  cma: {
    above: 'conservative investors',
    below: 'fast-expanding firms',
    description:
      'Firms which invest little in new assets against firms which grow their assets fast',
    name: 'Investment',
    poles: ['aggressive', 'conservative']
  },
  hml: {
    above: 'value',
    below: 'growth',
    description:
      'Cheap stocks (high book value per price) against expensive growth stocks',
    name: 'Value',
    poles: ['growth', 'value']
  },
  mkt: {
    above: 'swings more than the market',
    below: 'swings less than the market',
    description: 'How far the money moves when the whole market moves 1%',
    name: 'Market beta',
    poles: ['calmer', 'swingier']
  },
  rmw: {
    above: 'robust profits',
    below: 'weak profits',
    description:
      'Firms with robust operating profits against firms with weak ones',
    name: 'Profitability',
    poles: ['weak', 'robust']
  },
  smb: {
    above: 'small companies',
    below: 'large companies',
    description: 'Small companies against large ones',
    name: 'Size',
    poles: ['large', 'small']
  }
};

/** The tilts, in the order of the charts; the market beta is shown apart */
export const TILT_KEYS: PatFactorKey[] = ['hml', 'smb', 'rmw', 'cma'];

/** The factors which the drivers chart can show, tilts first */
export const DRIVER_FACTOR_OPTIONS: { label: string; value: PatFactorKey }[] = [
  ...TILT_KEYS,
  'mkt' as const
].map((factor) => {
  return { label: FACTOR_LABELS[factor].name, value: factor };
});

export const BLOCK_LABELS: Record<PatFactorBlock, string> = {
  IRON_GATE: 'Iron Gate',
  OWN: 'Your money',
  TOTAL: 'Total'
};

/** Fixed series slot of each part, so a part keeps its color everywhere */
export const BLOCK_SERIES: Record<PatFactorBlock, 1 | 2 | 3> = {
  IRON_GATE: 1,
  OWN: 2,
  TOTAL: 3
};

export const REGION_LABELS = {
  DEVELOPED_EX_US: 'Developed ex US factors',
  EMERGING: 'Emerging factors',
  US: 'US factors'
};

export interface PatBar {
  /** Words shown at the end of the bar, e.g. +0.18 */
  label: string;
  /** Series slot 1 to 3, or 0 for the neutral ink */
  series: 0 | 1 | 2 | 3;
  tooltip: string;
  value: number;
  /** Drawn faint, e.g. a loading which is not clearly different from 0 */
  weak?: boolean;
}

export interface PatBarRow {
  bars: PatBar[];
  id: string;
  label: string;
  sublabel?: string;
}

type RiskHolding = PatFactorHoldingView & { riskShare: number };

type ScoredHolding = PatFactorHoldingView & {
  score: NonNullable<PatFactorHoldingView['score']>;
};

export interface PatLegendItem {
  label: string;
  series: PatBar['series'];
}

export interface PatTile {
  detail: string;
  id: string;
  label: string;
  value: string;
}

export interface PatGuardrailRow {
  /** Where the baseline, the value and the target sit on a 0 to 100 scale */
  baselinePosition: number | null;
  baselineText: string | null;
  coverageText: string | null;
  detail: string | null;
  id: string;
  label: string;
  source: string;
  status: PatGuardrailView['status'];
  statusText: string;
  targetPosition: number;
  targetText: string;
  valuePosition: number | null;
  valueText: string;
}

export interface PatImpactRow {
  after: string;
  before: string;
  change: string;
  /** -1 away from the goal, 0 none, 1 toward it, null without a goal */
  direction: -1 | 0 | 1 | null;
  id: string;
  label: string;
}

/** Room past the longest bar for its label, as a multiple of its length */
const LABEL_ROOM = 1.4;

/** e.g. +0.18 or -0.10 */
export function formatLoading(value: number | null | undefined, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '–';
  }

  const rounded = Number(value.toFixed(digits));

  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}`;
}

/** e.g. 9.8% */
export function formatShare(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '–';
  }

  return `${(value * 100).toFixed(digits)}%`;
}

/**
 * A symmetric domain around 0 which holds every value with room for its
 * label, rounded up to a step which suits the size of the values, so that
 * small contributions (e.g. 0.05) get bars as long as large leans (0.5)
 */
export function getDivergingDomain(values: number[]): [number, number] {
  const bound = getRoundedBound(
    Math.max(
      0,
      ...values.map((value) => {
        return Math.abs(value);
      })
    ) * LABEL_ROOM
  );

  return [-bound, bound];
}

/** A domain from 0 which holds every value with room for its label */
export function getShareDomain(values: number[]): [number, number] {
  return [0, getRoundedBound(Math.max(0, ...values) * LABEL_ROOM)];
}

/** Left edge and width of a bar from 0 to value, in percent of the plot */
export function getBarGeometry(
  value: number,
  [minimum, maximum]: [number, number]
) {
  const span = maximum - minimum;
  const zero = ((0 - minimum) / span) * 100;
  const end =
    ((Math.min(Math.max(value, minimum), maximum) - minimum) / span) * 100;

  return { left: Math.min(zero, end), width: Math.abs(end - zero), zero };
}

/** Grouped rows: each tilt with a bar for Iron Gate, your money and total */
export function getLeanRows(view: PatFactorView): PatBarRow[] {
  return TILT_KEYS.map((factor) => {
    const label = FACTOR_LABELS[factor];

    return {
      bars: view.blocks.flatMap<PatBar>((block) => {
        if (block.exposure === null) {
          return [];
        }

        const value = block.exposure[factor];
        const push =
          block.push === null
            ? ''
            : `; adds ${formatLoading(block.push[factor])} to the total`;

        return [
          {
            value,
            label: formatLoading(value),
            series: BLOCK_SERIES[block.block],
            tooltip: `${BLOCK_LABELS[block.block]}: ${formatLoading(value)}, leans to ${
              value >= 0 ? label.above : label.below
            }${push}`
          }
        ];
      }),
      id: factor,
      label: label.name,
      sublabel: `${label.poles[0]} ← → ${label.poles[1]}`
    };
  });
}

/** What each part adds to the total's lean; the bars add up to the total */
export function getPushRows(view: PatFactorView): PatBarRow[] {
  const total = view.blocks.find(({ block }) => {
    return block === 'TOTAL';
  });

  return TILT_KEYS.map((factor) => {
    return {
      bars: view.blocks.flatMap<PatBar>((block) => {
        if (block.push === null) {
          return [];
        }

        const value = block.push[factor];

        return [
          {
            value,
            label: formatLoading(value),
            series: BLOCK_SERIES[block.block],
            tooltip: `${BLOCK_LABELS[block.block]} adds ${formatLoading(value)} of the total's ${formatLoading(
              total?.exposure?.[factor]
            )}`
          }
        ];
      }),
      id: factor,
      label: FACTOR_LABELS[factor].name,
      sublabel: `total ${formatLoading(total?.exposure?.[factor])}`
    };
  });
}

/**
 * How much loading the own money would need to move the total by 0.10, the
 * lever of the completion portfolio
 */
export function getLeverText(view: PatFactorView) {
  const own = view.blocks.find(({ block }) => {
    return block === 'OWN';
  });

  if (!own || !(own.shareOfInvested > 0) || !view.ironGateConfigured) {
    return null;
  }

  return `Your money is ${formatShare(own.shareOfInvested)} of invested money, so moving the total's lean by 0.10 takes a lean of ${(
    0.1 / own.shareOfInvested
  ).toFixed(2)} on your money alone.`;
}

/** The holdings which move the total's loading on a factor most */
export function getDriverRows({
  count = 8,
  factor,
  view
}: {
  count?: number;
  factor: PatFactorKey;
  view: PatFactorView;
}): PatBarRow[] {
  const scored = view.holdings.filter((holding): holding is ScoredHolding => {
    return holding.score !== null;
  });
  const scoredWeight = scored.reduce((sum, { weight }) => {
    return sum + weight;
  }, 0);

  if (scoredWeight <= 0) {
    return [];
  }

  // What a holding adds to the total's loading, which is weighted over the
  // scored money; for beta, what it adds to the total's beta above 1
  const contribution = (holding: ScoredHolding) => {
    const loading = holding.score.loadings[factor];

    return (
      (holding.weight / scoredWeight) *
      (factor === 'mkt' ? loading - 1 : loading)
    );
  };

  return scored
    .map((holding) => {
      return { holding, value: contribution(holding) };
    })
    .sort((a, b) => {
      return (
        Math.abs(b.value) - Math.abs(a.value) ||
        a.holding.symbol.localeCompare(b.holding.symbol)
      );
    })
    .slice(0, count)
    .map(({ holding, value }) => {
      const loading = holding.score.loadings[factor];
      const tStat = holding.score.tStats[factor];
      const weak = Math.abs(tStat) < PAT_FACTOR_T_STAT_THRESHOLD;

      return {
        bars: [
          {
            value,
            weak,
            label: formatLoading(value, 3),
            series: BLOCK_SERIES[holding.block],
            tooltip: `${holding.symbol}: ${formatShare(holding.weight)} of invested money, loading ${formatLoading(
              loading
            )} (t ${tStat.toFixed(1)}${weak ? ', not clearly different from 0' : ''}) on ${
              REGION_LABELS[holding.score.region]
            }; adds ${formatLoading(value, 3)} to the total`
          }
        ],
        id: `${holding.block}-${holding.symbol}`,
        label: holding.symbol,
        sublabel: `${BLOCK_LABELS[holding.block]} · ${formatShare(holding.weight)}`
      };
    });
}

/** Share of the money next to share of the risk, per part and holding */
export function getRiskRows({
  count = 8,
  view
}: {
  count?: number;
  view: PatFactorView;
}): PatBarRow[] {
  if (!view.risk) {
    return [];
  }

  const rows: PatBarRow[] = view.blocks
    .filter(({ block }) => {
      return block !== 'TOTAL';
    })
    .map((block) => {
      return {
        bars: [
          {
            label: formatShare(block.shareOfInvested),
            series: 0,
            tooltip: `${BLOCK_LABELS[block.block]}: ${formatShare(block.shareOfInvested)} of invested money`,
            value: block.shareOfInvested
          },
          {
            label: formatShare(block.riskShare),
            series: BLOCK_SERIES[block.block],
            tooltip: `${BLOCK_LABELS[block.block]}: ${formatShare(block.riskShare)} of the risk${
              block.volatility === null
                ? ''
                : `; ${formatShare(block.volatility)} volatility on its own`
            }`,
            value: block.riskShare ?? 0
          }
        ],
        id: block.block,
        label: BLOCK_LABELS[block.block]
      };
    });

  const holdings = view.holdings
    .filter((holding): holding is RiskHolding => {
      return holding.riskShare !== null;
    })
    .sort((a, b) => {
      return b.riskShare - a.riskShare || a.symbol.localeCompare(b.symbol);
    })
    .slice(0, count)
    .map<PatBarRow>((holding) => {
      return {
        bars: [
          {
            label: formatShare(holding.weight),
            series: 0,
            tooltip: `${holding.symbol}: ${formatShare(holding.weight)} of invested money`,
            value: holding.weight
          },
          {
            label: formatShare(holding.riskShare),
            series: BLOCK_SERIES[holding.block],
            tooltip: `${holding.symbol}: ${formatShare(holding.riskShare)} of the risk`,
            value: holding.riskShare
          }
        ],
        id: `${holding.block}-${holding.symbol}`,
        label: holding.symbol,
        sublabel: BLOCK_LABELS[holding.block]
      };
    });

  return [...rows, ...holdings];
}

/** Legend of the parts which have bars, in their fixed order */
export function getBlockLegend(blocks: PatFactorBlock[]): PatLegendItem[] {
  return (['IRON_GATE', 'OWN', 'TOTAL'] as const)
    .filter((block) => {
      return blocks.includes(block);
    })
    .map((block) => {
      return { label: BLOCK_LABELS[block], series: BLOCK_SERIES[block] };
    });
}

/** The headline numbers above the charts */
export function getTiles(view: PatFactorView): PatTile[] {
  const byBlock = new Map(
    view.blocks.map((block) => {
      return [block.block, block];
    })
  );
  const beta = (block: PatFactorBlock) => {
    const exposure = byBlock.get(block)?.exposure;

    return exposure ? exposure.mkt.toFixed(2) : '–';
  };

  return [
    {
      detail: view.ironGateConfigured
        ? `Iron Gate ${beta('IRON_GATE')} · your money ${beta('OWN')}`
        : 'of all invested money',
      id: 'beta',
      label: 'Market beta',
      value: beta('TOTAL')
    },
    {
      detail: view.risk
        ? `diversification ratio ${view.risk.diversificationRatio.toFixed(2)}`
        : 'needs the covariance of the scores',
      id: 'volatility',
      label: 'Volatility a year',
      value: formatShare(view.risk?.volatility)
    },
    {
      detail: view.ironGateConfigured
        ? `of invested money; Iron Gate ${formatShare(
            byBlock.get('IRON_GATE')?.shareOfInvested
          )}`
        : 'of invested money',
      id: 'own',
      label: 'Your money',
      value: formatShare(byBlock.get('OWN')?.shareOfInvested)
    },
    {
      detail: 'of all money, left out of the leans',
      id: 'cash',
      label: 'Cash',
      value: formatShare(view.cashShare)
    }
  ];
}

/** One or two sentences under the chart of money and risk */
export function getRiskSummary(view: PatFactorView) {
  if (!view.risk) {
    return null;
  }

  const sentences: string[] = [];
  const { correlationOwnToIronGate, diversificationRatio } = view.risk;

  if (correlationOwnToIronGate !== null) {
    sentences.push(
      `Your money and Iron Gate move together at a correlation of ${correlationOwnToIronGate.toFixed(
        2
      )}; the lower it is, the more your money offsets Iron Gate.`
    );
  }

  sentences.push(
    `On their own, the holdings swing ${diversificationRatio.toFixed(
      2
    )} times as much as the total does (weighted by size); diversification cancels the difference.`
  );

  return sentences.join(' ');
}

/** The total's tilts now and after the orders of a ticket */
export function getImpactBarRows(impact: PatTicketImpact): PatBarRow[] {
  const total = (view: PatFactorView) => {
    return view.blocks.find(({ block }) => {
      return block === 'TOTAL';
    })?.exposure;
  };
  const before = total(impact.before);
  const after = total(impact.after);

  if (!before || !after) {
    return [];
  }

  return TILT_KEYS.map((factor) => {
    const label = FACTOR_LABELS[factor];
    const bar = (name: string, value: number, series: 0 | 3): PatBar => {
      return {
        series,
        value,
        label: formatLoading(value),
        tooltip: `${name}: ${formatLoading(value)}, leans to ${
          value >= 0 ? label.above : label.below
        }`
      };
    };

    return {
      bars: [bar('Now', before[factor], 0), bar('After', after[factor], 3)],
      id: factor,
      label: label.name,
      sublabel: `${label.poles[0]} ← → ${label.poles[1]}`
    };
  });
}

export function getGuardrailRows(view: PatFactorView): PatGuardrailRow[] {
  return view.guardrails.map((guardrail) => {
    const format = (value: number | null | undefined) => {
      return formatGuardrailValue(guardrail, value);
    };

    // The scale runs from 0 to well past the larger of target and value
    const scaleMaximum =
      Math.max(
        guardrail.target,
        guardrail.value ?? 0,
        guardrail.baseline ?? 0
      ) * 1.25 || 1;
    const position = (value: number | null | undefined) => {
      return value === null || value === undefined
        ? null
        : Math.min((value / scaleMaximum) * 100, 100);
    };

    return {
      baselinePosition: position(guardrail.baseline),
      baselineText:
        guardrail.baseline === undefined
          ? null
          : `${format(guardrail.baseline)}${
              guardrail.baselineDate
                ? ` on ${formatDate(guardrail.baselineDate)}`
                : ''
            }`,
      coverageText:
        guardrail.coverage !== null && guardrail.coverage < 0.995
          ? `covers ${formatShare(guardrail.coverage, 0)} of the money`
          : null,
      detail: getGuardrailDetail(guardrail),
      id: guardrail.id,
      label: guardrail.label,
      source: guardrail.source,
      status: guardrail.status,
      statusText:
        guardrail.status === 'MET'
          ? 'Met'
          : guardrail.status === 'MISSED'
            ? 'Not met'
            : 'No data',
      targetPosition: position(guardrail.target) ?? 0,
      targetText: `${guardrail.comparison === 'AT_MOST' ? 'at most' : 'at least'} ${format(
        guardrail.target
      )}`,
      valuePosition: position(guardrail.value),
      valueText: format(guardrail.value)
    };
  });
}

/**
 * The guardrails, then the leans of the total and of your money, before and
 * after a ticket. The guardrails come first, as they say whether the ticket
 * moves the portfolio toward the framework.
 */
export function getImpactRows(impact: PatTicketImpact): PatImpactRow[] {
  const rows: PatImpactRow[] = [];

  for (const guardrail of impact.before.guardrails) {
    const after = impact.after.guardrails.find(({ id }) => {
      return id === guardrail.id;
    });
    const valueAfter = after?.value ?? null;
    const delta =
      guardrail.value === null || valueAfter === null
        ? null
        : valueAfter - guardrail.value;

    rows.push({
      after: formatGuardrailValue(guardrail, valueAfter),
      before: formatGuardrailValue(guardrail, guardrail.value),
      change: formatChange(
        delta,
        guardrail.metric === 'SECTOR_VS_BENCHMARK'
          ? { digits: 2, scale: 1, unit: 'x' }
          : {
              digits: guardrail.metric === 'EXPENSE_RATIO' ? 3 : 1,
              scale: 100,
              unit: ' pts'
            }
      ),
      direction:
        delta === null || Math.abs(delta) < 1e-9
          ? 0
          : delta > 0 === (guardrail.comparison === 'AT_LEAST')
            ? 1
            : -1,
      id: `guardrail-${guardrail.id}`,
      label: guardrail.label
    });
  }

  for (const block of ['TOTAL', 'OWN'] as const) {
    const before = impact.before.blocks.find((item) => {
      return item.block === block;
    });
    const after = impact.after.blocks.find((item) => {
      return item.block === block;
    });

    for (const factor of TILT_KEYS) {
      const valueBefore = before?.exposure?.[factor] ?? null;
      const valueAfter = after?.exposure?.[factor] ?? null;

      rows.push({
        after: formatLoading(valueAfter),
        before: formatLoading(valueBefore),
        change: formatChange(
          valueBefore === null || valueAfter === null
            ? null
            : valueAfter - valueBefore,
          { digits: 2, scale: 1, unit: '' }
        ),
        direction: null,
        id: `${block}-${factor}`,
        label: `${FACTOR_LABELS[factor].name} lean, ${BLOCK_LABELS[
          block
        ].toLowerCase()}`
      });
    }

    // The total's share is always 100%
    if (block === 'OWN') {
      rows.push({
        after: formatShare(after?.shareOfInvested),
        before: formatShare(before?.shareOfInvested),
        change: formatChange(
          before && after
            ? after.shareOfInvested - before.shareOfInvested
            : null,
          { digits: 1, scale: 100, unit: ' pts' }
        ),
        direction: null,
        id: `${block}-share`,
        label: `${BLOCK_LABELS[block]}, share of invested money`
      });
    }
  }

  return rows;
}

export function formatGuardrailValue(
  guardrail: Pick<PatGuardrailView, 'metric'>,
  value: number | null | undefined
) {
  if (value === null || value === undefined) {
    return '–';
  }

  switch (guardrail.metric) {
    case 'SECTOR_VS_BENCHMARK':
      return `${value.toFixed(2)}x the benchmark`;
    case 'EXPENSE_RATIO':
      return formatShare(value, 2);
    default:
      return formatShare(value);
  }
}

/** Rounds up to a fifth of a power of ten, e.g. 0.127 to 0.14 */
function getRoundedBound(value: number) {
  if (!(value > 0) || !Number.isFinite(value)) {
    return 0.1;
  }

  const step = 10 ** Math.floor(Math.log10(value)) / 5;

  return Number((Math.ceil(value / step - 1e-9) * step).toPrecision(6));
}

function formatDate(value: string) {
  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-US', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
        year: 'numeric'
      });
}

/**
 * e.g. +0.02, -1.5 pts, or "under 0.01" for a change which the digits
 * would round to 0
 */
function formatChange(
  delta: number | null,
  { digits, scale, unit }: { digits: number; scale: number; unit: string }
) {
  if (delta === null || !Number.isFinite(delta)) {
    return '–';
  }

  if (Math.abs(delta) < 1e-9) {
    return 'none';
  }

  const value = delta * scale;
  const smallest = 10 ** -digits;

  if (Math.abs(value) < smallest / 2) {
    return `under ${smallest.toFixed(digits)}${unit}`;
  }

  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}${unit}`;
}

function getGuardrailDetail(guardrail: PatGuardrailView) {
  switch (guardrail.metric) {
    case 'LARGEST_POSITION':
      return guardrail.largestSymbol ?? null;
    case 'SECTOR_VS_BENCHMARK':
      return guardrail.sectorShare === undefined ||
        guardrail.benchmarkShare === undefined
        ? null
        : `${guardrail.sector}: ${formatShare(guardrail.sectorShare)} vs ${formatShare(
            guardrail.benchmarkShare
          )} of the benchmark`;
    default:
      return null;
  }
}
