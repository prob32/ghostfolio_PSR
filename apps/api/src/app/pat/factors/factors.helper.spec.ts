import type {
  PatFactorLoadings,
  PatFactorModelPayload,
  PatFactorModelSummary,
  PatFactorScore
} from '@ghostfolio/common/pat/factors';
import { DataSource } from '@ghostfolio/prisma/enums';

import {
  applyValueChanges,
  buildFactorView,
  getCovariance,
  getFactorModelProblems,
  getFactorModelSha256,
  getLegValueChange,
  isFactorModelStale,
  PatFactorPosition
} from './factors.helper';

const NOW = new Date('2026-11-30T12:00:00Z');

function loadings(values: Partial<PatFactorLoadings>): PatFactorLoadings {
  return { cma: 0, hml: 0, mkt: 1, rmw: 0, smb: 0, ...values };
}

function score(
  symbol: string,
  values: Partial<PatFactorLoadings>,
  extra: Partial<PatFactorScore> = {}
): PatFactorScore {
  return {
    symbol,
    dataSource: DataSource.YAHOO,
    frequency: 'DAILY',
    loadings: loadings(values),
    periods: 750,
    r2: 0.5,
    region: 'US',
    tStats: loadings({ cma: 1, hml: 3, mkt: 10, rmw: 1, smb: 1 }),
    ...extra
  };
}

function position(
  symbol: string,
  block: PatFactorPosition['block'],
  value: number,
  extra: Partial<PatFactorPosition> = {}
): PatFactorPosition {
  return {
    block,
    symbol,
    value,
    assetSubClass: 'STOCK',
    countries: [{ code: 'US', weight: 1 }],
    dataSource: DataSource.YAHOO,
    isCash: false,
    name: symbol,
    sectors: [{ name: 'Technology', weight: 1 }],
    ...extra
  };
}

function model(payload: Partial<PatFactorModelPayload> = {}) {
  const fullPayload: PatFactorModelPayload = {
    asOf: '2026-11-29T03:40:02Z',
    factorEnd: '2026-09-30',
    factorStart: '2023-10-02',
    method: 'OLS',
    scores: [
      score('AAA', { hml: -0.4, mkt: 1.2, rmw: 0.5 }),
      score('BBB', { hml: 0.2, mkt: 1, smb: -0.2 }),
      score(
        'FUND',
        { hml: 0.3, mkt: 0.9, smb: 0.6 },
        { expenseRatio: 0.003, region: 'DEVELOPED_EX_US' }
      )
    ],
    source: 'test',
    ...payload
  };

  const summary: PatFactorModelSummary = {
    asOf: fullPayload.asOf,
    factorEnd: fullPayload.factorEnd,
    factorStart: fullPayload.factorStart,
    hasCovariance: !!fullPayload.covariance,
    isStale: false,
    key: 'FR-TEST',
    method: fullPayload.method,
    publishedAt: fullPayload.asOf,
    scoreCount: fullPayload.scores.length,
    sha256: 'x',
    source: fullPayload.source
  };

  return { summary, payload: fullPayload };
}

const POSITIONS = [
  position('AAA', 'IRON_GATE', 600),
  position('BBB', 'IRON_GATE', 200),
  position('FUND', 'OWN', 200, {
    assetSubClass: 'ETF',
    countries: [
      { code: 'JP', weight: 0.6 },
      { code: 'US', weight: 0.4 }
    ],
    sectors: [
      { name: 'Healthcare', weight: 0.5 },
      { name: 'Energy', weight: 0.5 }
    ]
  }),
  position('USD', 'OWN', 150, { assetSubClass: 'CASH', isCash: true }),
  position('SWVXX', 'OWN', 50, { assetSubClass: 'MUTUALFUND' })
];

describe('buildFactorView', () => {
  it('weights the loadings of each part and splits the total into pushes', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({ cashLikeSymbols: ['SWVXX'] }),
      positions: POSITIONS
    });

    const [ironGate, own, total] = view.blocks;

    expect(view.cashShare).toBeCloseTo(200 / 1200);
    expect(ironGate.shareOfInvested).toBeCloseTo(0.8);
    expect(own.shareOfInvested).toBeCloseTo(0.2);
    expect(ironGate.exposure.hml).toBeCloseTo(0.75 * -0.4 + 0.25 * 0.2);
    expect(own.exposure.smb).toBeCloseTo(0.6);
    expect(total.exposure.hml).toBeCloseTo(0.6 * -0.4 + 0.2 * 0.2 + 0.2 * 0.3);

    for (const key of ['cma', 'hml', 'mkt', 'rmw', 'smb'] as const) {
      expect(ironGate.push[key] + own.push[key]).toBeCloseTo(
        total.exposure[key]
      );
    }

    expect(total.push).toBeNull();
    expect(total.coverage).toBe(1);
    expect(view.holdings.map(({ symbol }) => symbol)).toEqual([
      'AAA',
      'BBB',
      'FUND'
    ]);
    expect(view.holdings[0].weight).toBeCloseTo(0.6);
    expect(view.risk).toBeNull();
    expect(view.notices).toEqual([]);
  });

  it('leaves unscored holdings out of the leans and says so', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model(),
      positions: [...POSITIONS, position('NEW', 'OWN', 200)]
    });

    const own = view.blocks[1];

    expect(own.coverage).toBeCloseTo(200 / 450);
    expect(own.exposure.smb).toBeCloseTo(0.6);
    expect(view.notices.join(' ')).toContain('No factor score for NEW');
    // SWVXX is not cash-like in this model, so it counts and is unscored
    expect(view.notices.join(' ')).toContain('SWVXX');
  });

  it('gives an empty part no lean and no push', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: false,
      model: model({ cashLikeSymbols: ['SWVXX'] }),
      positions: POSITIONS.map((item) => {
        return { ...item, block: 'OWN' as const };
      })
    });

    const [ironGate, own] = view.blocks;

    expect(ironGate.exposure).toBeNull();
    expect(ironGate.push).toBeNull();
    expect(ironGate.shareOfInvested).toBe(0);
    expect(own.push.hml).toBeCloseTo(view.blocks[2].exposure.hml);
  });

  it('says what is missing without a model or Iron Gate accounts', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: false,
      model: null,
      positions: POSITIONS
    });

    expect(view.blocks[2].exposure).toBeNull();
    expect(view.blocks[2].shareOfInvested).toBe(1);
    expect(view.model).toBeNull();
    expect(view.notices).toHaveLength(2);
  });

  it('splits the variance by holding and part', () => {
    // AAA and FUND: volatilities 20% and 10%, correlation 0.5
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({
        covariance: {
          lowerTriangle: [0.04, 0.01, 0.01],
          method: 'test',
          symbols: ['AAA', 'FUND']
        }
      }),
      positions: [
        position('AAA', 'IRON_GATE', 500),
        position('FUND', 'OWN', 500)
      ]
    });

    // w = (0.5, 0.5): variance 0.25 * 0.04 + 0.25 * 0.01 + 2 * 0.25 * 0.01
    const variance = 0.01 + 0.0025 + 0.005;

    expect(view.risk.volatility).toBeCloseTo(Math.sqrt(variance));
    expect(view.risk.correlationOwnToIronGate).toBeCloseTo(0.5);
    expect(view.risk.diversificationRatio).toBeCloseTo(
      (0.5 * 0.2 + 0.5 * 0.1) / Math.sqrt(variance)
    );
    expect(view.blocks[0].riskShare).toBeCloseTo(
      (0.5 * (0.5 * 0.04 + 0.5 * 0.01)) / variance
    );
    expect(view.blocks[0].riskShare + view.blocks[1].riskShare).toBeCloseTo(1);
    expect(view.blocks[0].volatility).toBeCloseTo(0.2);
    expect(view.holdings[0].riskShare).toBeCloseTo(view.blocks[0].riskShare);
    expect(view.risk.coverage).toBe(1);
  });

  it('measures the guardrails', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({
        benchmark: {
          label: 'S&P 500',
          sectors: [
            { name: 'Healthcare', weight: 0.1 },
            { name: 'Energy', weight: 0.04 }
          ]
        },
        cashLikeSymbols: ['SWVXX'],
        guardrails: [
          {
            comparison: 'AT_MOST',
            id: 'largest',
            label: 'Largest name',
            metric: 'LARGEST_POSITION',
            source: 'framework',
            target: 0.1
          },
          {
            comparison: 'AT_MOST',
            id: 'largest-own',
            label: 'Largest name of your money',
            metric: 'LARGEST_POSITION',
            scope: 'OWN',
            source: 'framework',
            target: 0.1
          },
          {
            comparison: 'AT_MOST',
            id: 'mega',
            label: 'Mega-caps',
            metric: 'GROUP_SHARE',
            source: 'framework',
            symbols: ['AAA', 'BBB'],
            target: 0.5
          },
          {
            comparison: 'AT_LEAST',
            id: 'non-us',
            label: 'Non-US',
            metric: 'NON_US_SHARE',
            source: 'FD-001',
            target: 0.1
          },
          {
            comparison: 'AT_LEAST',
            id: 'health',
            label: 'Healthcare',
            metric: 'SECTOR_VS_BENCHMARK',
            sector: 'healthcare',
            source: 'FD-001',
            target: 0.5
          },
          {
            comparison: 'AT_MOST',
            id: 'sector',
            label: 'No sector over 2x the S&P 500',
            metric: 'SECTOR_VS_BENCHMARK',
            scope: 'OWN',
            source: 'framework',
            target: 2
          },
          {
            comparison: 'AT_LEAST',
            id: 'sector-goal',
            label: 'Every sector at least half the S&P 500',
            metric: 'SECTOR_VS_BENCHMARK',
            scope: 'OWN',
            source: 'framework',
            target: 0.5
          },
          {
            comparison: 'AT_MOST',
            id: 'fee',
            label: 'Fee',
            metric: 'EXPENSE_RATIO',
            scope: 'OWN',
            source: 'framework',
            target: 0.0025
          }
        ]
      }),
      positions: POSITIONS
    });

    const byId = Object.fromEntries(
      view.guardrails.map((guardrail) => [guardrail.id, guardrail])
    );

    expect(byId.largest).toMatchObject({
      largestSymbol: 'AAA',
      status: 'MISSED'
    });
    expect(byId.largest.value).toBeCloseTo(0.6);
    // Your money holds only a fund, which is many names, not one
    expect(byId['largest-own']).toMatchObject({ status: 'MET', value: 0 });
    expect(byId['largest-own'].largestSymbol).toBeUndefined();
    expect(byId.mega.value).toBeCloseTo(0.8);
    expect(byId['non-us'].value).toBeCloseTo(0.2 * 0.6);
    expect(byId['non-us'].status).toBe('MET');
    expect(byId.health.sectorShare).toBeCloseTo(0.1);
    expect(byId.health.benchmarkShare).toBe(0.1);
    expect(byId.health.value).toBeCloseTo(1);
    expect(byId.health.status).toBe('MET');
    // Without a sector, the one furthest above its benchmark weight counts
    expect(byId.sector).toMatchObject({
      benchmarkShare: 0.04,
      sector: 'Energy',
      status: 'MISSED'
    });
    expect(byId.sector.value).toBeCloseTo(0.5 / 0.04);
    // A goal without a sector reads the sector furthest below its weight
    expect(byId['sector-goal']).toMatchObject({
      sector: 'Healthcare',
      status: 'MET'
    });
    expect(byId['sector-goal'].value).toBeCloseTo(0.5 / 0.1);
    expect(byId.fee.value).toBeCloseTo(0.003);
    expect(byId.fee.status).toBe('MISSED');
    expect(byId.fee.scope).toBe('OWN');
  });
});

describe('guardrail edge cases', () => {
  const guardrails: PatFactorModelPayload['guardrails'] = [
    {
      comparison: 'AT_MOST',
      id: 'largest',
      label: 'Largest name',
      metric: 'LARGEST_POSITION',
      source: 'framework',
      target: 0.1
    },
    {
      comparison: 'AT_MOST',
      id: 'sector',
      label: 'No sector over 2x',
      metric: 'SECTOR_VS_BENCHMARK',
      source: 'framework',
      target: 2
    }
  ];
  const benchmark = {
    label: 'S&P 500',
    sectors: [{ name: 'Technology', weight: 0.3 }]
  };

  it('names no sector when no holding has sectors', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({ benchmark, guardrails }),
      positions: [position('AAA', 'IRON_GATE', 100, { sectors: [] })]
    });

    expect(view.guardrails[1]).toMatchObject({
      coverage: 0,
      status: 'NO_DATA',
      value: null
    });
    expect(view.guardrails[1].sector).toBeUndefined();
  });

  it('counts a stock as a single name even with a null fee', () => {
    const { payload, summary } = model({ benchmark, guardrails });

    // e.g. a None which a Python publisher writes for a stock
    payload.scores[0].expenseRatio = null;

    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: { payload, summary },
      positions: [
        position('AAA', 'IRON_GATE', 700),
        position('BBB', 'IRON_GATE', 300, {
          sectors: [{ name: 'Information Technology', weight: 1 }]
        })
      ]
    });

    // Read as a fund, AAA would drop out and BBB would be the largest
    expect(view.guardrails[0]).toMatchObject({
      largestSymbol: 'AAA',
      value: 0.7
    });
    // A sector which the benchmark does not weigh is named, not dropped quietly
    expect(view.notices).toContain(
      'The benchmark has no weight for Information Technology, so no sector guardrail compares it.'
    );
  });

  it('counts only stocks as single names', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({
        benchmark,
        guardrails,
        scores: [score('AAA', {}), score('COIN', {}), score('NEW', {})]
      }),
      positions: [
        position('AAA', 'IRON_GATE', 200),
        // Neither a stock nor a fund, and no fee in the model
        position('COIN', 'IRON_GATE', 500, {
          assetSubClass: 'CRYPTOCURRENCY'
        }),
        // e.g. a buy of a symbol Ghostfolio has no profile of
        position('NEW', 'IRON_GATE', 300, { assetSubClass: null })
      ]
    });

    expect(view.guardrails[0]).toMatchObject({
      largestSymbol: 'AAA',
      value: 0.2
    });
  });
});

describe('non-US share of holdings without countries', () => {
  const guardrails: PatFactorModelPayload['guardrails'] = [
    {
      comparison: 'AT_LEAST',
      id: 'non-us',
      label: 'Non-US',
      metric: 'NON_US_SHARE',
      source: 'framework',
      target: 0.1
    }
  ];
  const scores = [
    score('AAA', {}),
    // e.g. an ETF which Yahoo gives no countries of
    score('UTIL', {}, { region: 'US' }),
    score('INTL', {}, { region: 'DEVELOPED_EX_US' }),
    score('EMRG', {}, { region: 'EMERGING' })
  ];
  const fund = (
    symbol: string,
    value: number,
    extra: Partial<PatFactorPosition> = {}
  ) => {
    return position(symbol, 'OWN', value, {
      assetSubClass: 'ETF',
      countries: [],
      ...extra
    });
  };

  it('reads a fund without countries by the market of its score', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({ guardrails, scores }),
      positions: [
        position('AAA', 'IRON_GATE', 600),
        fund('UTIL', 200),
        fund('INTL', 150),
        fund('EMRG', 50)
      ]
    });

    // Left out of the denominator, the funds would leave 0% of 600
    expect(view.guardrails[0].value).toBeCloseTo(0.2);
    expect(view.guardrails[0].coverage).toBeCloseTo(1);
    expect(view.notices).toContain(
      'No countries for UTIL, INTL, EMRG (40.0% of invested money); the non-US share counts each by the market of its factor score.'
    );
  });

  it('prefers the countries of a holding to the market of its score', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({ guardrails, scores }),
      positions: [
        position('AAA', 'IRON_GATE', 500),
        fund('INTL', 500, {
          countries: [
            { code: 'JP', weight: 0.5 },
            { code: 'US', weight: 0.5 }
          ]
        })
      ]
    });

    expect(view.guardrails[0].value).toBeCloseTo(0.25);
    expect(view.notices.join(' ')).not.toContain('No countries');
  });

  it('leaves out and names a holding with neither countries nor a score', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({ guardrails, scores }),
      positions: [
        position('AAA', 'IRON_GATE', 600),
        fund('INTL', 200),
        fund('NEW', 200)
      ]
    });

    expect(view.guardrails[0].value).toBeCloseTo(0.25);
    expect(view.guardrails[0].coverage).toBeCloseTo(0.8);
    expect(view.notices).toContain(
      'No countries and no factor score for NEW (20.0% of invested money); the non-US share leaves them out.'
    );
  });

  it('names only the holdings which a scoped guardrail reads', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({
        guardrails: [{ ...guardrails[0], scope: 'OWN' }],
        scores
      }),
      positions: [
        position('AAA', 'IRON_GATE', 600, { countries: [] }),
        fund('INTL', 400)
      ]
    });

    expect(view.guardrails[0].value).toBeCloseTo(1);
    expect(view.notices).toContain(
      'No countries for INTL (40.0% of invested money); the non-US share counts each by the market of its factor score.'
    );
    expect(view.notices.join(' ')).not.toContain('AAA');
  });

  it('names the holdings without sectors, which a sector guardrail leaves out', () => {
    const view = buildFactorView({
      computedAt: NOW,
      ironGateConfigured: true,
      model: model({
        benchmark: {
          label: 'S&P 500',
          sectors: [{ name: 'Technology', weight: 0.3 }]
        },
        guardrails: [
          {
            comparison: 'AT_MOST',
            id: 'sector',
            label: 'No sector over 2x',
            metric: 'SECTOR_VS_BENCHMARK',
            source: 'framework',
            target: 2
          }
        ],
        scores
      }),
      positions: [
        position('AAA', 'IRON_GATE', 750),
        fund('INTL', 250, { sectors: [] })
      ]
    });

    expect(view.guardrails[0].coverage).toBeCloseTo(0.75);
    expect(view.notices).toContain(
      'No sectors for INTL (25.0% of invested money); the sector guardrails leave them out.'
    );
  });

  it('keeps the share of a ticket which swaps funds for funds without countries', () => {
    // Sells the funds which have countries and buys ones which do not
    const before = [
      position('AAA', 'IRON_GATE', 900),
      fund('OLD1', 60, { countries: [{ code: 'TW', weight: 1 }] }),
      fund('OLD2', 40, {
        countries: [
          { code: 'US', weight: 0.5 },
          { code: 'GB', weight: 0.5 }
        ]
      })
    ];
    const { positions: after } = applyValueChanges({
      cashByAccount: new Map([['individual', 0]]),
      changes: [
        { ...change('OLD1', -60) },
        { ...change('OLD2', -40) },
        { ...change('EMRG', 60), profile: { assetSubClass: 'ETF' } },
        { ...change('INTL', 20), profile: { assetSubClass: 'ETF' } },
        { ...change('UTIL', 20), profile: { assetSubClass: 'ETF' } }
      ],
      positions: before
    });
    const nonUs = (positions: PatFactorPosition[]) => {
      return buildFactorView({
        positions,
        computedAt: NOW,
        ironGateConfigured: true,
        model: model({
          guardrails,
          scores: [...scores, score('OLD1', {}), score('OLD2', {})]
        })
      }).guardrails[0];
    };

    expect(nonUs(before).value).toBeCloseTo(0.08);
    // It read 0% before the fallback, as only the US stock had countries
    expect(nonUs(after).value).toBeCloseTo(0.08);
    expect(nonUs(after).coverage).toBeCloseTo(1);
  });

  function change(symbol: string, value: number) {
    return {
      symbol,
      value,
      accountId: 'individual',
      block: 'OWN' as const,
      dataSource: DataSource.YAHOO
    };
  }
});

describe('getLegValueChange', () => {
  const held = { quantity: 10, value: 1000 };

  it('sizes a sale from the position in the account', () => {
    expect(
      getLegValueChange({
        action: 'SELL',
        position: held,
        sizing: { type: 'ALL' }
      }).value
    ).toBe(-1000);
    expect(
      getLegValueChange({
        action: 'SELL',
        position: held,
        sizing: { type: 'FRACTION', value: 0.25 }
      }).value
    ).toBe(-250);
    expect(
      getLegValueChange({
        action: 'SELL',
        position: held,
        sizing: { type: 'SHARES', value: 20 }
      }).value
    ).toBe(-1000);
    expect(
      getLegValueChange({
        action: 'SELL',
        amountInBaseCurrency: 300,
        position: held,
        sizing: { type: 'AMOUNT', value: 300 }
      }).value
    ).toBe(-300);
    expect(
      getLegValueChange({ action: 'SELL', sizing: { type: 'ALL' } })
    ).toEqual({ notice: 'nothing held to sell', value: 0 });
  });

  it('sizes a buy by shares or amount', () => {
    expect(
      getLegValueChange({
        action: 'BUY',
        priceInBaseCurrency: 50,
        sizing: { type: 'SHARES', value: 3 }
      }).value
    ).toBe(150);
    expect(
      getLegValueChange({
        action: 'BUY',
        sizing: { type: 'SHARES', value: 3 }
      }).value
    ).toBeNull();
    expect(
      getLegValueChange({
        action: 'BUY',
        amountInBaseCurrency: 500,
        sizing: { type: 'AMOUNT', value: 500 }
      }).value
    ).toBe(500);
  });
});

describe('applyValueChanges', () => {
  it('moves the money between the holdings and the cash of the part', () => {
    const { notices, positions } = applyValueChanges({
      cashByAccount: new Map([['individual', 150]]),
      changes: [
        {
          accountId: 'individual',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          symbol: 'FUND',
          value: -200
        },
        {
          accountId: 'individual',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          profile: { countries: [{ code: 'BR', weight: 1 }], name: 'New' },
          symbol: 'NEW',
          value: 300
        }
      ],
      positions: POSITIONS
    });

    expect(notices).toEqual([]);
    expect(positions.find(({ symbol }) => symbol === 'FUND').value).toBe(0);
    expect(positions.find(({ symbol }) => symbol === 'NEW')).toMatchObject({
      block: 'OWN',
      countries: [{ code: 'BR', weight: 1 }],
      value: 300
    });
    expect(positions.find(({ symbol }) => symbol === 'USD').value).toBe(50);
    // The input is left as it was
    expect(POSITIONS.find(({ symbol }) => symbol === 'FUND').value).toBe(200);
  });

  it('assumes new money when the buys cost more than the cash', () => {
    const { notices, positions } = applyValueChanges({
      cashByAccount: new Map([['individual', 150]]),
      changes: [
        {
          accountId: 'individual',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          symbol: 'FUND',
          value: 400
        }
      ],
      positions: POSITIONS
    });

    expect(notices).toEqual([
      'The buys of FUND cost more than the cash of their account; the after view assumes new money for the difference.'
    ]);
    expect(positions.find(({ symbol }) => symbol === 'USD').value).toBe(0);
    expect(positions.find(({ symbol }) => symbol === 'FUND').value).toBe(600);
  });

  it('pays a buy from a sale of a cash-like fund in the same account', () => {
    const { notices, positions } = applyValueChanges({
      cashByAccount: new Map([['individual', 150]]),
      changes: [
        {
          accountId: 'individual',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          symbol: 'SWVXX',
          value: -50
        },
        {
          accountId: 'individual',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          symbol: 'FUND',
          value: 180
        }
      ],
      positions: POSITIONS
    });

    expect(notices).toEqual([]);
    expect(positions.find(({ symbol }) => symbol === 'SWVXX').value).toBe(0);
    expect(positions.find(({ symbol }) => symbol === 'USD').value).toBe(20);
  });

  it('does not pay a buy from a sale in another account', () => {
    const { notices } = applyValueChanges({
      cashByAccount: new Map([['individual', 0]]),
      changes: [
        {
          accountId: 'ira',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          symbol: 'FUND',
          value: -100
        },
        {
          accountId: 'individual',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          symbol: 'NEW',
          value: 100
        }
      ],
      positions: POSITIONS
    });

    expect(notices).toEqual([
      'The buys of NEW cost more than the cash of their account; the after view assumes new money for the difference.'
    ]);
  });

  it('pays a buy from the cash of its own account only', () => {
    // The 150 of cash sit in another account of the same part, e.g. an IRA
    const { notices, positions } = applyValueChanges({
      cashByAccount: new Map([
        ['individual', 0],
        ['ira', 150]
      ]),
      changes: [
        {
          accountId: 'individual',
          block: 'OWN',
          dataSource: DataSource.YAHOO,
          symbol: 'FUND',
          value: 100
        }
      ],
      positions: POSITIONS
    });

    expect(notices).toHaveLength(1);
    expect(positions.find(({ symbol }) => symbol === 'USD').value).toBe(150);
  });
});

describe('getFactorModelProblems', () => {
  it('accepts a sound model', () => {
    expect(
      getFactorModelProblems(
        model({
          covariance: {
            lowerTriangle: [0.04, 0.01, 0.01],
            method: 'test',
            symbols: ['AAA', 'FUND']
          }
        }).payload
      )
    ).toEqual([]);
  });

  it('finds what spans fields', () => {
    const { payload } = model({
      covariance: {
        lowerTriangle: [0.04, 0.01],
        method: 'test',
        symbols: ['AAA', 'ZZZ']
      },
      factorEnd: '2023-01-01',
      guardrails: [
        {
          comparison: 'AT_MOST',
          id: 'mega',
          label: 'Mega-caps',
          metric: 'GROUP_SHARE',
          source: 'framework',
          target: 0.5
        },
        {
          comparison: 'AT_LEAST',
          id: 'mega',
          label: 'Healthcare',
          metric: 'SECTOR_VS_BENCHMARK',
          source: 'framework',
          target: 0.5
        }
      ]
    });
    const { payload: withBenchmark } = model({
      benchmark: {
        label: 'S&P 500',
        sectors: [{ name: 'Energy', weight: 0.04 }]
      },
      guardrails: [
        {
          comparison: 'AT_LEAST',
          id: 'health',
          label: 'Healthcare',
          metric: 'SECTOR_VS_BENCHMARK',
          sector: 'Healthcare',
          source: 'framework',
          target: 0.5
        },
        {
          comparison: 'AT_MOST',
          id: 'sector',
          label: 'No sector over 2x',
          metric: 'SECTOR_VS_BENCHMARK',
          source: 'framework',
          target: 2
        }
      ]
    });

    payload.scores.push(score('AAA', {}));

    expect(getFactorModelProblems(payload)).toEqual([
      'factorStart must be before factorEnd',
      'scores name AAA more than once',
      'covariance.symbols names ZZZ, which has no score',
      'covariance.lowerTriangle needs 3 values for 2 symbols, not 2',
      'guardrail mega needs symbols',
      'guardrails name mega more than once',
      'guardrail mega needs a benchmark'
    ]);
    expect(getFactorModelProblems(withBenchmark)).toEqual([
      'guardrail health names Healthcare, which the benchmark does not weigh'
    ]);
  });
});

describe('helpers', () => {
  it('hashes the same content alike, whatever the order of the keys', () => {
    const { payload } = model();
    const reordered = JSON.parse(
      JSON.stringify(payload, Object.keys(payload).sort().reverse())
    );

    expect(getFactorModelSha256({ ...reordered, ...payload })).toBe(
      getFactorModelSha256(payload)
    );
    expect(getFactorModelSha256({ ...payload, method: 'other' })).not.toBe(
      getFactorModelSha256(payload)
    );
  });

  it('reads the lower triangle both ways', () => {
    const lowerTriangle = [1, 2, 3, 4, 5, 6];

    expect(getCovariance(lowerTriangle, 2, 1)).toBe(5);
    expect(getCovariance(lowerTriangle, 1, 2)).toBe(5);
    expect(getCovariance(lowerTriangle, 2, 2)).toBe(6);
  });

  it('marks a model stale after 45 days', () => {
    expect(isFactorModelStale({ asOf: '2026-10-20T00:00:00Z', now: NOW })).toBe(
      false
    );
    expect(isFactorModelStale({ asOf: '2026-10-10T00:00:00Z', now: NOW })).toBe(
      true
    );
  });
});
