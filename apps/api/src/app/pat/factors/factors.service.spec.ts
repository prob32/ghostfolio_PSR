import type { PatFactorModelPayload } from '@ghostfolio/common/pat/factors';
import { DataSource } from '@ghostfolio/prisma/enums';

import 'reflect-metadata';

import { getPatFactorsConfig } from './factors.config';
import { PatFactorsService } from './factors.service';

const IRON_GATE = 'acc-joint';
const INDIVIDUAL = 'acc-individual';

function holding({
  assetSubClass = 'STOCK',
  countries = [{ code: 'US', weight: 1 }],
  quantity = 1,
  symbol,
  value
}: {
  assetSubClass?: string;
  countries?: { code: string; weight: number }[];
  quantity?: number;
  symbol: string;
  value: number;
}) {
  return {
    quantity,
    assetProfile: {
      assetSubClass,
      countries,
      symbol,
      currency: 'USD',
      dataSource: assetSubClass === 'CASH' ? 'MANUAL' : DataSource.YAHOO,
      name: symbol,
      sectors: []
    },
    valueInBaseCurrency: value
  };
}

const PAYLOAD: PatFactorModelPayload = {
  asOf: '2026-11-29T03:40:02Z',
  factorEnd: '2026-09-30',
  factorStart: '2023-10-02',
  method: 'OLS',
  scores: ['AAPL', 'DFAS', 'AVDE'].map((symbol) => {
    return {
      symbol,
      dataSource: DataSource.YAHOO,
      frequency: 'DAILY',
      loadings: {
        cma: 0,
        hml: symbol === 'AAPL' ? -0.2 : 0.3,
        mkt: 1,
        rmw: 0,
        smb: 0
      },
      periods: 750,
      r2: 0.5,
      region: 'US',
      tStats: { cma: 1, hml: 1, mkt: 1, rmw: 1, smb: 1 }
    };
  }),
  source: 'test'
};

function createService() {
  const holdingsByFilter: Record<string, ReturnType<typeof holding>[]> = {
    // The whole portfolio
    '': [
      holding({ symbol: 'AAPL', value: 800 }),
      holding({ quantity: 10, symbol: 'DFAS', value: 200 }),
      holding({ assetSubClass: 'CASH', symbol: 'USD', value: 100 })
    ],
    [IRON_GATE]: [holding({ symbol: 'AAPL', value: 800 })],
    [INDIVIDUAL]: [
      holding({ quantity: 10, symbol: 'DFAS', value: 200 }),
      holding({ assetSubClass: 'CASH', symbol: 'USD', value: 100 })
    ]
  };

  const portfolioService = {
    getDetails: jest.fn(async ({ filters }) => {
      const key = (filters ?? [])
        .map(({ id }) => {
          return id;
        })
        .join(',');

      return { holdings: holdingsByFilter[key] };
    })
  };

  const modelRow = {
    asOf: new Date(PAYLOAD.asOf),
    createdAt: new Date(PAYLOAD.asOf),
    id: 'model-1',
    key: 'FR-TEST',
    payload: PAYLOAD,
    sha256: 'a'.repeat(64),
    updatedAt: new Date(PAYLOAD.asOf),
    userId: 'user-1'
  };

  const prismaService = {
    account: {
      findMany: jest.fn(async () => {
        return [{ currency: 'USD', id: INDIVIDUAL }];
      })
    },
    patFactorModel: {
      findFirst: jest.fn(async () => {
        return modelRow;
      }),
      findUnique: jest.fn(async () => {
        return null;
      }),
      upsert: jest.fn(async () => {
        return modelRow;
      })
    },
    patTradeTicket: {
      findUnique: jest.fn(async () => {
        return {
          key: 'T-2026-001',
          legs: [
            {
              accountId: INDIVIDUAL,
              action: 'SELL',
              dataSource: DataSource.YAHOO,
              sizing: { type: 'ALL' },
              symbol: 'DFAS'
            },
            {
              accountId: INDIVIDUAL,
              action: 'BUY',
              dataSource: DataSource.YAHOO,
              sizing: { type: 'AMOUNT', value: 250 },
              symbol: 'AVDE'
            }
          ],
          revision: 2
        };
      })
    }
  };

  const service = new PatFactorsService(
    getPatFactorsConfig({ PAT_IRON_GATE_ACCOUNT_IDS: IRON_GATE }),
    { getQuotes: jest.fn() } as any,
    {
      toCurrency: jest.fn((value: number) => {
        return value;
      })
    } as any,
    portfolioService as any,
    prismaService as any,
    { user: { id: 'user-1', settings: { settings: {} } } } as any,
    {
      getSymbolProfiles: jest.fn(async () => {
        return [
          {
            assetSubClass: 'ETF',
            countries: [{ code: 'JP', weight: 1 }],
            dataSource: DataSource.YAHOO,
            name: 'Avantis International Equity ETF',
            sectors: [],
            symbol: 'AVDE'
          }
        ];
      })
    } as any
  );

  return { portfolioService, prismaService, service };
}

describe('PatFactorsService', () => {
  it('splits the live holdings into Iron Gate and the own money', async () => {
    const { service } = createService();

    const view = await service.getView({ userId: 'user-1' });

    expect(view.blocks.map(({ shareOfInvested }) => shareOfInvested)).toEqual([
      0.8, 0.2, 1
    ]);
    expect(view.blocks[0].exposure.hml).toBeCloseTo(-0.2);
    expect(view.blocks[1].exposure.hml).toBeCloseTo(0.3);
    expect(view.cashShare).toBeCloseTo(100 / 1100);
    expect(view.model.key).toBe('FR-TEST');
    expect(view.notices).toEqual([]);
  });

  it('applies the legs of a ticket to the holdings of its account', async () => {
    const { service } = createService();

    const impact = await service.getTicketImpact({
      key: 'T-2026-001',
      userId: 'user-1'
    });

    expect(impact.ticketRevision).toBe(2);
    expect(impact.before.blocks[1].shareOfInvested).toBeCloseTo(0.2);
    // DFAS (200) sold, AVDE (250) bought from the cash
    expect(impact.after.blocks[1].shareOfInvested).toBeCloseTo(250 / 1050);
    expect(
      impact.after.holdings.map(({ symbol }) => {
        return symbol;
      })
    ).toEqual(['AAPL', 'AVDE']);
    expect(impact.after.cashShare).toBeCloseTo(50 / 1100);
    expect(impact.notices).toEqual([]);
  });

  it('keeps the revision when the same model is published again', async () => {
    const { prismaService, service } = createService();

    const first = await service.upsertModel({
      data: PAYLOAD,
      key: 'FR-TEST',
      userId: 'user-1'
    });

    expect(first).toMatchObject({ changed: true, created: true });

    prismaService.patFactorModel.findUnique.mockResolvedValueOnce({
      sha256: first.sha256
    });

    expect(
      await service.upsertModel({
        data: PAYLOAD,
        key: 'FR-TEST',
        userId: 'user-1'
      })
    ).toMatchObject({ changed: false, created: false });
    expect(prismaService.patFactorModel.upsert).toHaveBeenCalledTimes(1);
  });
});
