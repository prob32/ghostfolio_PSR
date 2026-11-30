/**
 * Fork (prob32/ghostfolio_PSR): words, numbers and chart rows of the Factors
 * tab, without Angular, so that they can be tested on their own. Every value
 * is a share or a loading; the tab never shows an amount of money.
 */
import {
  PAT_FACTOR_BLOCKS,
  PAT_FACTOR_HOLDING_BLOCKS,
  PAT_FACTOR_T_STAT_THRESHOLD
} from '@ghostfolio/common/pat/factors';
import type {
  PatFactorBlock,
  PatFactorBlockView,
  PatFactorHoldingBlock,
  PatFactorHoldingView,
  PatFactorKey,
  PatFactorView,
  PatGuardrailMetric,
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

/** The neutral ink, e.g. for the share of the money next to its risk */
export const NEUTRAL_SERIES = 0;

/** Series of the before and after of a ticket: the after is the total */
export const IMPACT_SERIES = {
  AFTER: BLOCK_SERIES.TOTAL,
  NOW: NEUTRAL_SERIES
} as const;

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
  /**
   * For a guardrail whose data covers under COVERAGE_SHOWN_BELOW of the
   * money it measures on either side: e.g. "covers 60%", else null
   */
  coverageAfter: string | null;
  coverageBefore: string | null;
  /**
   * For a guardrail: 1 better (down for a limit, up for a goal), -1 worse,
   * 0 no change; null for a measure without a goal, or when withheld
   */
  direction: -1 | 0 | 1 | null;
  id: string;
  label: string;
  /**
   * The data of a guardrail covers shares of the money before and after
   * which differ by more than COVERAGE_SHIFT_MAXIMUM, so the two readings
   * measure different money: the change is not shown, nor called better
   * or worse
   */
  withheld: boolean;
}

/**
 * Largest change of a guardrail's coverage between before and after which
 * still compares like with like, e.g. 0.01 is a point of the money
 */
const COVERAGE_SHIFT_MAXIMUM = 0.01;

/** Coverage below this shows, as the main view rounds it to 100% above */
const COVERAGE_SHOWN_BELOW = 0.995;

interface ChangeFormat {
  digits: number;
  scale: number;
  unit: string;
}

const LOADING_CHANGE: ChangeFormat = { digits: 2, scale: 1, unit: '' };

const SHARE_CHANGE: ChangeFormat = { digits: 1, scale: 100, unit: ' pts' };

/** How each metric of a guardrail reads, in one place */
const GUARDRAIL_FORMATS: Record<
  PatGuardrailMetric,
  {
    change: ChangeFormat;
    detail?: (guardrail: PatGuardrailView) => string | null;
    format: (value: number) => string;
    /** Names what was measured, e.g. the sector which a limit reads */
    subject?: (guardrail: PatGuardrailView) => string | undefined;
  }
> = {
  EXPENSE_RATIO: {
    change: { digits: 3, scale: 100, unit: ' pts' },
    format: (value) => {
      return formatShare(value, 2);
    }
  },
  GROUP_SHARE: { change: SHARE_CHANGE, format: formatShare },
  LARGEST_POSITION: {
    change: SHARE_CHANGE,
    detail: ({ largestSymbol }) => {
      return largestSymbol ?? null;
    },
    format: formatShare,
    subject: ({ largestSymbol }) => {
      return largestSymbol;
    }
  },
  NON_US_SHARE: { change: SHARE_CHANGE, format: formatShare },
  SECTOR_VS_BENCHMARK: {
    change: { digits: 2, scale: 1, unit: 'x' },
    detail: ({ benchmarkShare, sector, sectorShare }) => {
      return sectorShare === undefined || benchmarkShare === undefined
        ? null
        : `${sector}: ${formatShare(sectorShare)} vs ${formatShare(
            benchmarkShare
          )} of the benchmark`;
    },
    format: (value) => {
      return `${value.toFixed(2)}x the benchmark`;
    },
    subject: ({ sector }) => {
      return sector;
    }
  }
};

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

export function getBlockView(
  view: PatFactorView,
  block: PatFactorBlock
): PatFactorBlockView | undefined {
  return view.blocks.find((item) => {
    return item.block === block;
  });
}

/** The parts which hold invested money, in their fixed order */
export function getHoldingBlocks(view: PatFactorView): PatFactorHoldingBlock[] {
  return PAT_FACTOR_HOLDING_BLOCKS.filter((block) => {
    return (getBlockView(view, block)?.shareOfInvested ?? 0) > 0;
  });
}

/** Grouped rows: each tilt with a bar for Iron Gate, your money and total */
export function getLeanRows(view: PatFactorView): PatBarRow[] {
  return TILT_KEYS.map((factor) => {
    return {
      ...getLeanRowLabels(factor),
      bars: view.blocks.flatMap<PatBar>((block) => {
        if (block.exposure === null) {
          return [];
        }

        return [
          getLeanBar({
            factor,
            name: BLOCK_LABELS[block.block],
            series: BLOCK_SERIES[block.block],
            suffix:
              block.push === null
                ? ''
                : `; adds ${formatLoading(block.push[factor])} to the total`,
            value: block.exposure[factor]
          })
        ];
      })
    };
  });
}

/** What each part adds to the total's lean; the bars add up to the total */
export function getPushRows(view: PatFactorView): PatBarRow[] {
  const total = getBlockView(view, 'TOTAL');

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
 * How far the lean of the own money has to move to move the total's lean by
 * 0.10, the lever of the completion portfolio. The leans weigh the scored
 * money, so the share is that of the scored money.
 */
export function getLeverText(view: PatFactorView) {
  const own = getBlockView(view, 'OWN');
  const total = getBlockView(view, 'TOTAL');

  if (!own || !total || !(total.coverage > 0) || !view.ironGateConfigured) {
    return null;
  }

  const share = (own.shareOfInvested * own.coverage) / total.coverage;

  if (!(share > 0)) {
    return null;
  }

  return `Your money is ${formatShare(share)} of the scored money, so moving the total's lean by 0.10 takes a change of ${(
    0.1 / share
  ).toFixed(2)} in the lean of your money.`;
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

  const rows = getHoldingBlocks(view)
    .flatMap((block) => {
      return getBlockView(view, block) ?? [];
    })
    .map<PatBarRow>((block) => {
      return {
        bars: [
          {
            label: formatShare(block.shareOfInvested),
            series: NEUTRAL_SERIES,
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
            series: NEUTRAL_SERIES,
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
  return PAT_FACTOR_BLOCKS.filter((block) => {
    return blocks.includes(block);
  }).map((block) => {
    return { label: BLOCK_LABELS[block], series: BLOCK_SERIES[block] };
  });
}

/** Legend of the chart of money and risk */
export function getRiskLegend(view: PatFactorView): PatLegendItem[] {
  return [
    { label: 'Share of money', series: NEUTRAL_SERIES },
    ...getHoldingBlocks(view).map((block) => {
      return {
        label: `Share of risk: ${BLOCK_LABELS[block]}`,
        series: BLOCK_SERIES[block]
      };
    })
  ];
}

/**
 * The notices of a ticket's legs, then those of the after view, then one
 * for each guardrail whose change the table withholds as its coverage moves
 */
export function getImpactNotices(impact: PatTicketImpact) {
  const withheld = impact.before.guardrails.flatMap((guardrail) => {
    const shift = getCoverageShift(
      guardrail,
      findGuardrail(impact.after, guardrail.id)
    );

    return shift?.withheld
      ? [
          `${guardrail.label}: its data covers ${formatShare(
            shift.before,
            0
          )} of the money it measures now and ${formatShare(
            shift.after,
            0
          )} after, so the table shows no change and does not call it better or worse.`
        ]
      : [];
  });

  return [
    ...new Set([...impact.notices, ...impact.after.notices, ...withheld])
  ];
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
  const before = getBlockView(impact.before, 'TOTAL')?.exposure;
  const after = getBlockView(impact.after, 'TOTAL')?.exposure;

  if (!before || !after) {
    return [];
  }

  return TILT_KEYS.map((factor) => {
    return {
      ...getLeanRowLabels(factor),
      bars: [
        getLeanBar({
          factor,
          name: 'Now',
          series: IMPACT_SERIES.NOW,
          value: before[factor]
        }),
        getLeanBar({
          factor,
          name: 'After',
          series: IMPACT_SERIES.AFTER,
          value: after[factor]
        })
      ]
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
        guardrail.coverage !== null && guardrail.coverage < COVERAGE_SHOWN_BELOW
          ? `covers ${formatShare(guardrail.coverage, 0)} of the money`
          : null,
      detail: GUARDRAIL_FORMATS[guardrail.metric].detail?.(guardrail) ?? null,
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
 * The guardrails, then the beta and the leans of the total and of your
 * money, before and after a ticket. The guardrails come first, as they say
 * whether the ticket moves the portfolio the way the framework wants.
 */
export function getImpactRows(impact: PatTicketImpact): PatImpactRow[] {
  const rows: PatImpactRow[] = [];

  for (const guardrail of impact.before.guardrails) {
    const after = findGuardrail(impact.after, guardrail.id);
    const valueAfter = after?.value ?? null;
    const delta =
      guardrail.value === null || valueAfter === null
        ? null
        : valueAfter - guardrail.value;

    // Names what each side measured, e.g. the sector which a limit reads,
    // as the orders can change it
    const { subject } = GUARDRAIL_FORMATS[guardrail.metric];
    const named = (text: string, view: PatGuardrailView | undefined) => {
      const name = view ? subject?.(view) : undefined;

      return name ? `${text} (${name})` : text;
    };

    const shift = getCoverageShift(guardrail, after);
    const shown =
      shift && Math.min(shift.before, shift.after) < COVERAGE_SHOWN_BELOW;
    const withheld = shift?.withheld ?? false;

    rows.push({
      withheld,
      after: named(formatGuardrailValue(guardrail, valueAfter), after),
      before: named(
        formatGuardrailValue(guardrail, guardrail.value),
        guardrail
      ),
      // The two readings of a withheld change measure different money
      change: formatChange(
        withheld ? null : delta,
        GUARDRAIL_FORMATS[guardrail.metric].change
      ),
      coverageAfter: shown ? `covers ${formatShare(shift.after, 0)}` : null,
      coverageBefore: shown ? `covers ${formatShare(shift.before, 0)}` : null,
      direction: withheld
        ? null
        : delta === null || Math.abs(delta) < 1e-9
          ? 0
          : delta > 0 === (guardrail.comparison === 'AT_LEAST')
            ? 1
            : -1,
      id: `guardrail-${guardrail.id}`,
      label: guardrail.label
    });
  }

  for (const block of ['TOTAL', 'OWN'] as const) {
    const before = getBlockView(impact.before, block);
    const after = getBlockView(impact.after, block);

    for (const factor of ['mkt' as const, ...TILT_KEYS]) {
      const valueBefore = before?.exposure?.[factor] ?? null;
      const valueAfter = after?.exposure?.[factor] ?? null;
      // A beta reads as a number, e.g. 1.03; a tilt as a signed lean
      const format = factor === 'mkt' ? formatBeta : formatLoading;

      rows.push({
        after: format(valueAfter),
        before: format(valueBefore),
        change: formatChange(
          valueBefore === null || valueAfter === null
            ? null
            : valueAfter - valueBefore,
          LOADING_CHANGE
        ),
        coverageAfter: null,
        coverageBefore: null,
        direction: null,
        id: `${block}-${factor}`,
        label: `${FACTOR_LABELS[factor].name}${
          factor === 'mkt' ? '' : ' lean'
        }, ${BLOCK_LABELS[block].toLowerCase()}`,
        withheld: false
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
          SHARE_CHANGE
        ),
        coverageAfter: null,
        coverageBefore: null,
        direction: null,
        id: `${block}-share`,
        label: `${BLOCK_LABELS[block]}, share of invested money`,
        withheld: false
      });
    }
  }

  return rows;
}

function findGuardrail(view: PatFactorView, id: string) {
  return view.guardrails.find((guardrail) => {
    return guardrail.id === id;
  });
}

/**
 * The coverage of a guardrail before and after a ticket, and whether it
 * moves too far to compare the two readings; undefined when a side has no
 * coverage, e.g. the fees of a part without funds
 */
function getCoverageShift(
  guardrailBefore: PatGuardrailView,
  guardrailAfter: PatGuardrailView | undefined
) {
  const after = guardrailAfter?.coverage;
  const before = guardrailBefore.coverage;

  if (
    before === null ||
    before === undefined ||
    after === null ||
    after === undefined
  ) {
    return undefined;
  }

  return {
    after,
    before,
    withheld: Math.abs(after - before) > COVERAGE_SHIFT_MAXIMUM
  };
}

export function formatGuardrailValue(
  guardrail: Pick<PatGuardrailView, 'metric'>,
  value: number | null | undefined
) {
  if (value === null || value === undefined) {
    return '–';
  }

  return GUARDRAIL_FORMATS[guardrail.metric].format(value);
}

/** e.g. 1.03 */
function formatBeta(value: number | null | undefined) {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '–'
    : value.toFixed(2);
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
  { digits, scale, unit }: ChangeFormat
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

/** A bar of a lean, with the words for the side it leans to */
function getLeanBar({
  factor,
  name,
  series,
  suffix = '',
  value
}: {
  factor: PatFactorKey;
  name: string;
  series: PatBar['series'];
  suffix?: string;
  value: number;
}): PatBar {
  const label = FACTOR_LABELS[factor];

  return {
    series,
    value,
    label: formatLoading(value),
    tooltip: `${name}: ${formatLoading(value)}, leans to ${
      value >= 0 ? label.above : label.below
    }${suffix}`
  };
}

/** The name of a factor and the words at the two ends of its row */
function getLeanRowLabels(factor: PatFactorKey) {
  const label = FACTOR_LABELS[factor];

  return {
    id: factor,
    label: label.name,
    sublabel: `${label.poles[0]} ← → ${label.poles[1]}`
  };
}
