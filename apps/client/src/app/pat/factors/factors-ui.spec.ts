import type {
  PatFactorHoldingView,
  PatFactorLoadings,
  PatFactorView,
  PatGuardrailView
} from '@ghostfolio/common/pat/factors';
import { DataSource } from '@ghostfolio/prisma/enums';

import {
  formatLoading,
  formatShare,
  getBarGeometry,
  getDivergingDomain,
  getDriverRows,
  getGuardrailRows,
  getImpactBarRows,
  getImpactNotices,
  getImpactRows,
  getLeanRows,
  getLeverText,
  getPushRows,
  getRiskLegend,
  getRiskRows,
  getShareDomain,
  getTiles
} from './factors-ui';

function loadings(values: Partial<PatFactorLoadings>): PatFactorLoadings {
  return { cma: 0, hml: 0, mkt: 1, rmw: 0, smb: 0, ...values };
}

function holding({
  block = 'OWN',
  hml,
  riskShare = null,
  symbol,
  tHml = 3,
  weight
}: {
  block?: PatFactorHoldingView['block'];
  hml: number | null;
  riskShare?: number | null;
  symbol: string;
  tHml?: number;
  weight: number;
}): PatFactorHoldingView {
  return {
    block,
    riskShare,
    symbol,
    weight,
    dataSource: DataSource.YAHOO,
    name: symbol,
    score:
      hml === null
        ? null
        : {
            frequency: 'DAILY',
            loadings: loadings({ hml, mkt: 1.1 }),
            periods: 750,
            proxyShare: null,
            r2: 0.9,
            region: 'US',
            tStats: loadings({ hml: tHml })
          }
  };
}

function guardrail(
  values: Partial<PatGuardrailView> &
    Pick<PatGuardrailView, 'comparison' | 'metric' | 'target'>
): PatGuardrailView {
  return {
    coverage: 1,
    id: values.metric.toLowerCase(),
    label: values.metric,
    scope: 'TOTAL',
    source: 'framework v1',
    status: 'MET',
    value: null,
    ...values
  };
}

// Iron Gate 80% leaning to growth, your money 20% leaning to value
const VIEW: PatFactorView = {
  blocks: [
    {
      block: 'IRON_GATE',
      coverage: 1,
      exposure: loadings({ hml: -0.2, mkt: 1.05 }),
      push: loadings({ hml: -0.16, mkt: 0.84 }),
      riskShare: 0.85,
      shareOfInvested: 0.8,
      volatility: 0.18
    },
    {
      block: 'OWN',
      coverage: 1,
      exposure: loadings({ hml: 0.3, mkt: 0.95 }),
      push: loadings({ hml: 0.06, mkt: 0.19 }),
      riskShare: 0.15,
      shareOfInvested: 0.2,
      volatility: 0.16
    },
    {
      block: 'TOTAL',
      coverage: 1,
      exposure: loadings({ hml: -0.1, mkt: 1.03 }),
      push: null,
      riskShare: 1,
      shareOfInvested: 1,
      volatility: 0.17
    }
  ],
  cashShare: 0.05,
  computedAt: '2026-11-30T12:00:00.000Z',
  guardrails: [],
  holdings: [
    holding({
      block: 'IRON_GATE',
      hml: -0.2,
      riskShare: 0.85,
      symbol: 'AAPL',
      weight: 0.8
    }),
    holding({
      hml: 0.3,
      riskShare: 0.1,
      symbol: 'DFAS',
      tHml: 1.2,
      weight: 0.15
    }),
    holding({ hml: null, symbol: 'NEW', weight: 0.05 })
  ],
  ironGateConfigured: true,
  model: null,
  notices: [],
  risk: {
    correlationOwnToIronGate: 0.9,
    coverage: 1,
    diversificationRatio: 1.1,
    method: 'test',
    volatility: 0.17
  }
};

describe('formatting', () => {
  it('signs loadings and turns fractions into percentages', () => {
    expect(formatLoading(0.184)).toBe('+0.18');
    expect(formatLoading(-0.1)).toBe('-0.10');
    expect(formatLoading(-0.001)).toBe('0.00');
    expect(formatLoading(null)).toBe('–');
    expect(formatShare(0.0981)).toBe('9.8%');
    expect(formatShare(undefined)).toBe('–');
  });
});

describe('bar geometry', () => {
  it('keeps the domain symmetric with room for the labels', () => {
    expect(getDivergingDomain([-0.2, 0.3])).toEqual([-0.42, 0.42]);
    // Small contributions get a domain of their own size
    expect(getDivergingDomain([-0.094, 0.025])).toEqual([-0.14, 0.14]);
    expect(getDivergingDomain([0])).toEqual([-0.1, 0.1]);
    expect(getShareDomain([0.847])).toEqual([0, 1.2]);
  });

  it('draws a bar from the zero line to its value', () => {
    expect(getBarGeometry(-0.25, [-0.5, 0.5])).toEqual({
      left: 25,
      width: 25,
      zero: 50
    });
    expect(getBarGeometry(2, [-0.5, 0.5])).toEqual({
      left: 50,
      width: 50,
      zero: 50
    });
  });
});

describe('getLeanRows', () => {
  it('gives each tilt a bar per part which has a score', () => {
    const view: PatFactorView = {
      ...VIEW,
      blocks: VIEW.blocks.map((block) => {
        return block.block === 'IRON_GATE'
          ? { ...block, exposure: null, push: null }
          : block;
      })
    };
    const [value] = getLeanRows(view);

    expect(value.id).toBe('hml');
    expect(
      value.bars.map(({ label, series }) => {
        return [label, series];
      })
    ).toEqual([
      ['+0.30', 2],
      ['-0.10', 3]
    ]);
    expect(value.bars[0].tooltip).toBe(
      'Your money: +0.30, leans to value; adds +0.06 to the total'
    );
  });
});

describe('getPushRows', () => {
  it('splits the total into what each part adds', () => {
    const [row] = getPushRows(VIEW);

    expect(
      row.bars.reduce((sum, { value }) => {
        return sum + value;
      }, 0)
    ).toBeCloseTo(-0.1);
    expect(row.sublabel).toBe('total -0.10');
  });
});

describe('getLeverText', () => {
  it('says how far your money has to lean to move the total', () => {
    expect(getLeverText(VIEW)).toBe(
      "Your money is 20.0% of the scored money, so moving the total's lean by 0.10 takes a change of 0.50 in the lean of your money."
    );
    expect(getLeverText({ ...VIEW, ironGateConfigured: false })).toBeNull();
  });
});

describe('getDriverRows', () => {
  it('ranks the scored holdings by what they add to the total', () => {
    const rows = getDriverRows({ factor: 'hml', view: VIEW });

    expect(
      rows.map(({ label }) => {
        return label;
      })
    ).toEqual(['AAPL', 'DFAS']);
    // Weighted over the scored 95%, so the bars add up to the total's lean
    expect(rows[0].bars[0].value).toBeCloseTo((0.8 / 0.95) * -0.2);
    expect(rows[1].bars[0].weak).toBe(true);
    expect(rows[0].bars[0].weak).toBe(false);
  });

  it('measures beta above 1', () => {
    const [row] = getDriverRows({ factor: 'mkt', view: VIEW });

    expect(row.bars[0].value).toBeCloseTo((0.8 / 0.95) * 0.1);
  });
});

describe('getRiskRows', () => {
  it('pairs the share of money with the share of risk', () => {
    const rows = getRiskRows({ view: VIEW });

    expect(
      rows.map(({ id }) => {
        return id;
      })
    ).toEqual(['IRON_GATE', 'OWN', 'IRON_GATE-AAPL', 'OWN-DFAS']);
    expect(
      rows[0].bars.map(({ value }) => {
        return value;
      })
    ).toEqual([0.8, 0.85]);
    expect(getRiskRows({ view: { ...VIEW, risk: null } })).toEqual([]);
  });

  it('leaves out a part which holds nothing', () => {
    const view: PatFactorView = {
      ...VIEW,
      blocks: VIEW.blocks.map((block) => {
        return block.block === 'IRON_GATE'
          ? { ...block, riskShare: 0, shareOfInvested: 0 }
          : block;
      }),
      ironGateConfigured: false
    };

    expect(getRiskRows({ view })[0].id).toBe('OWN');
    expect(
      getRiskLegend(view).map(({ label }) => {
        return label;
      })
    ).toEqual(['Share of money', 'Share of risk: Your money']);
  });
});

describe('getTiles', () => {
  it('shows beta, volatility and the shares', () => {
    expect(
      getTiles(VIEW).map(({ value }) => {
        return value;
      })
    ).toEqual(['1.03', '17.0%', '20.0%', '5.0%']);
    expect(getTiles({ ...VIEW, risk: null })[1].value).toBe('–');
  });
});

describe('getGuardrailRows', () => {
  it('places value, target and baseline on one scale', () => {
    const [row] = getGuardrailRows({
      ...VIEW,
      guardrails: [
        guardrail({
          baseline: 0.043,
          baselineDate: '2026-11-29',
          comparison: 'AT_LEAST',
          metric: 'NON_US_SHARE',
          status: 'MISSED',
          target: 0.1,
          value: 0.05
        })
      ]
    });

    expect(row).toMatchObject({
      baselineText: '4.3% on Nov 29, 2026',
      statusText: 'Not met',
      targetPosition: 80,
      targetText: 'at least 10.0%',
      valuePosition: 40,
      valueText: '5.0%'
    });
  });
});

describe('getImpactRows', () => {
  it('tells whether a ticket moves a guardrail toward its goal', () => {
    const before: PatFactorView = {
      ...VIEW,
      guardrails: [
        guardrail({
          comparison: 'AT_MOST',
          metric: 'GROUP_SHARE',
          target: 0.5,
          value: 0.58
        }),
        guardrail({
          comparison: 'AT_LEAST',
          metric: 'NON_US_SHARE',
          target: 0.1,
          value: 0.04
        })
      ]
    };
    const after: PatFactorView = {
      ...before,
      blocks: before.blocks.map((block) => {
        return block.block === 'TOTAL'
          ? { ...block, exposure: loadings({ hml: -0.05 }) }
          : block;
      }),
      guardrails: [
        { ...before.guardrails[0], value: 0.6 },
        { ...before.guardrails[1], value: 0.06 }
      ]
    };
    const impact = {
      after,
      before,
      notices: [],
      ticketKey: 'T-2026-001',
      ticketRevision: 1
    };
    const rows = getImpactRows(impact);

    expect(
      rows.find(({ id }) => {
        return id === 'TOTAL-hml';
      })
    ).toMatchObject({ after: '-0.05', before: '-0.10', change: '+0.05' });
    expect(
      rows.find(({ id }) => {
        return id === 'TOTAL-share';
      })
    ).toBeUndefined();
    expect(
      rows
        .filter(({ id }) => {
          return id.startsWith('guardrail-');
        })
        .map(({ change, direction }) => {
          return [change, direction];
        })
    ).toEqual([
      ['+2.0 pts', -1],
      ['+2.0 pts', 1]
    ]);
    // A change which the digits round to 0 is not shown as 0.00
    expect(
      rows.find(({ id }) => {
        return id === 'OWN-hml';
      })?.change
    ).toBe('none');
    // The beta reads as a number, not as a lean
    expect(
      rows.find(({ id }) => {
        return id === 'TOTAL-mkt';
      })
    ).toMatchObject({
      after: '1.00',
      before: '1.03',
      change: '-0.03',
      label: 'Market beta, total'
    });
    expect(getImpactBarRows(impact)[0].bars).toMatchObject([
      { label: '-0.10', series: 0 },
      { label: '-0.05', series: 3 }
    ]);
  });

  it('names the sector of each reading, which the orders can change', () => {
    const sector = guardrail({
      comparison: 'AT_MOST',
      metric: 'SECTOR_VS_BENCHMARK',
      sector: 'Utilities',
      target: 2,
      value: 3
    });
    const rowAfter = (after: typeof sector) => {
      return getImpactRows({
        after: { ...VIEW, guardrails: [after] },
        before: { ...VIEW, guardrails: [sector] },
        notices: [],
        ticketKey: 'T-2026-001',
        ticketRevision: 1
      })[0];
    };

    expect(rowAfter({ ...sector, sector: 'Energy', value: 1.5 })).toMatchObject(
      {
        after: '1.50x the benchmark (Energy)',
        before: '3.00x the benchmark (Utilities)',
        direction: 1
      }
    );
    expect(rowAfter({ ...sector, value: 2.5 })).toMatchObject({
      after: '2.50x the benchmark (Utilities)',
      before: '3.00x the benchmark (Utilities)',
      direction: 1
    });
  });

  describe('coverage of a guardrail', () => {
    const nonUs = guardrail({
      comparison: 'AT_LEAST',
      metric: 'NON_US_SHARE',
      target: 0.1,
      value: 0.04
    });
    const impactOf = (after: Partial<PatGuardrailView>) => {
      return {
        after: { ...VIEW, guardrails: [{ ...nonUs, ...after }] },
        before: { ...VIEW, guardrails: [nonUs] },
        notices: [],
        ticketKey: 'T-2026-001',
        ticketRevision: 1
      };
    };

    it('shows the coverage of both sides when one covers less', () => {
      expect(
        getImpactRows(impactOf({ coverage: 0.996, value: 0.05 }))[0]
      ).toMatchObject({ coverageAfter: null, coverageBefore: null });
      expect(
        getImpactRows(impactOf({ coverage: 0.992, value: 0.05 }))[0]
      ).toMatchObject({
        coverageAfter: 'covers 99%',
        coverageBefore: 'covers 100%',
        // A shift under a point still compares like with like
        direction: 1,
        withheld: false
      });
    });

    it('calls no change better or worse when the coverage moves', () => {
      // e.g. the bought funds have no countries
      const impact = impactOf({ coverage: 0.6, value: 0.001 });

      expect(getImpactRows(impact)[0]).toMatchObject({
        // The two readings measure different money, so no change is shown
        change: '–',
        coverageAfter: 'covers 60%',
        coverageBefore: 'covers 100%',
        direction: null,
        withheld: true
      });
      expect(getImpactNotices(impact)).toEqual([
        'NON_US_SHARE: its data covers 100% of the money it measures now and 60% after, so the table shows no change and does not call it better or worse.'
      ]);
    });

    it('withholds nothing when no side has a coverage', () => {
      const fee = guardrail({
        comparison: 'AT_MOST',
        coverage: null,
        metric: 'EXPENSE_RATIO',
        target: 0.0025,
        value: null
      });

      expect(
        getImpactRows({
          after: { ...VIEW, guardrails: [{ ...fee, value: 0.002 }] },
          before: { ...VIEW, guardrails: [fee] },
          notices: [],
          ticketKey: 'T-2026-001',
          ticketRevision: 1
        })[0]
      ).toMatchObject({
        coverageAfter: null,
        coverageBefore: null,
        withheld: false
      });
    });
  });

  it('adds the notices of the after view, once each', () => {
    expect(
      getImpactNotices({
        after: { ...VIEW, notices: ['No factor score for NEW', 'shared'] },
        before: { ...VIEW, notices: ['shared'] },
        notices: ['Buy NEW: no price', 'shared'],
        ticketKey: 'T-2026-001',
        ticketRevision: 1
      })
    ).toEqual(['Buy NEW: no price', 'shared', 'No factor score for NEW']);
  });
});
