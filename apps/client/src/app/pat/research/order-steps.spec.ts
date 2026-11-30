import type { PatTicketLegWithAccount } from '@ghostfolio/common/pat/research';

import {
  getOrderSteps,
  getPositionKey,
  getQuoteKey,
  PatPositionQuote,
  PatQuote
} from './order-steps';

const SELL_ALL: PatTicketLegWithAccount = {
  accountCurrency: 'USD',
  accountId: 'acc-1',
  accountName: 'Individual',
  action: 'SELL',
  dataSource: 'YAHOO',
  orderType: 'MARKET',
  sizing: { type: 'ALL' },
  symbol: 'DFAC',
  timeInForce: 'DAY'
};

const BUY_AMOUNT: PatTicketLegWithAccount = {
  ...SELL_ALL,
  action: 'BUY',
  sizing: { type: 'AMOUNT', value: 1000 },
  symbol: 'VPU'
};

function getSteps(
  legs: PatTicketLegWithAccount[],
  {
    accountsWithoutHoldings,
    locale = 'en-US',
    positions = [],
    quotes = []
  }: {
    accountsWithoutHoldings?: Set<string>;
    locale?: string;
    positions?: [string, PatPositionQuote][];
    quotes?: [string, PatQuote][];
  } = {}
) {
  return getOrderSteps({
    accountsWithoutHoldings,
    legs,
    locale,
    positions: new Map(positions),
    quotes: new Map(quotes)
  });
}

describe('getOrderSteps', () => {
  // Schwab's share counts have 4 decimals; cutting one off would leave a stub
  it('sells all shares to the last decimal which the account holds', () => {
    const [step] = getSteps([SELL_ALL], {
      positions: [
        [getPositionKey(SELL_ALL), { marketPrice: 30, quantity: 12.3456 }]
      ]
    });

    expect(step).toMatchObject({
      account: 'Individual',
      action: 'Sell',
      limitPrice: null,
      orderType: 'Market',
      quantity: '12.3456',
      symbol: 'DFAC',
      timing: 'Day only'
    });
    expect(step.detail).toContain('All 12.3456 shares');
    expect(step.detail).toContain("go by Schwab's");
    expect(step.detail).toContain('choose to sell all shares');
  });

  it('drops only the error of floating point from all shares', () => {
    const quantities = [0.7 + 0.1, 0.1 + 0.2, 1.0001 + 2.0002, 0.123456, 500];

    expect(
      quantities.map((quantity) => {
        return getSteps([SELL_ALL], {
          positions: [[getPositionKey(SELL_ALL), { quantity }]]
        })[0].quantity;
      })
    ).toEqual(['0.8', '0.3', '3.0003', '0.123456', '500']);
  });

  it('formats what to type for a US broker in any locale', () => {
    const [sale, purchase] = getSteps(
      [
        SELL_ALL,
        {
          ...SELL_ALL,
          action: 'BUY',
          limitPrice: 1234.5,
          orderType: 'LIMIT',
          sizing: { type: 'SHARES', value: 2 }
        }
      ],
      {
        locale: 'de-DE',
        positions: [
          [getPositionKey(SELL_ALL), { marketPrice: 30, quantity: 1234.5 }]
        ]
      }
    );

    expect(sale.quantity).toBe('1234.5');
    expect(sale.detail).toContain('All 1.234,5 shares');
    expect(purchase.limitPrice).toBe('1234.50');
  });

  it('gives no quantity when the account holds nothing', () => {
    const [step] = getSteps([SELL_ALL]);

    expect(step.quantity).toBeNull();
    expect(step.detail).toContain('Ghostfolio shows no shares');
  });

  it('tells a holding which could not be read from one which is empty', () => {
    const [unreadable] = getSteps([SELL_ALL], {
      accountsWithoutHoldings: new Set(['acc-1'])
    });
    const [withheld] = getSteps([SELL_ALL], {
      positions: [[getPositionKey(SELL_ALL), { quantity: null }]]
    });

    expect(unreadable).toMatchObject({ quantity: null });
    expect(unreadable.detail).toContain('could not load the holdings');
    expect(unreadable.detail).toContain('choose to sell all shares');
    expect(withheld).toMatchObject({ quantity: null });
    expect(withheld.detail).toContain('did not give the share count');
    expect(withheld.detail).toContain('choose to sell all shares');
  });

  it('rounds a share of the position down to whole shares', () => {
    const leg: PatTicketLegWithAccount = {
      ...SELL_ALL,
      sizing: { type: 'FRACTION', value: 0.5 }
    };

    const [step] = getSteps([leg], {
      positions: [[getPositionKey(leg), { marketPrice: 30, quantity: 101 }]]
    });

    expect(step.quantity).toBe('50');
    expect(step.detail).toContain('50% of the 101 shares');
  });

  it('turns an amount into whole shares at the limit price first', () => {
    const leg: PatTicketLegWithAccount = {
      ...BUY_AMOUNT,
      limitPrice: 35.5,
      orderType: 'LIMIT',
      symbol: 'DFAU',
      timeInForce: 'GTC'
    };

    const [step] = getSteps([leg], {
      quotes: [[getQuoteKey(leg), { currency: 'USD', marketPrice: 40 }]]
    });

    expect(step).toMatchObject({
      action: 'Buy',
      limitPrice: '35.50',
      orderType: 'Limit',
      priceCurrency: 'USD',
      quantity: '28',
      timing: 'Good until canceled (GTC)'
    });
    expect(step.detail).toContain('the limit price');
  });

  it('skips a price of 0, which means no market data', () => {
    const [step] = getSteps([BUY_AMOUNT], {
      positions: [
        [getPositionKey(BUY_AMOUNT), { currency: 'USD', marketPrice: 0 }]
      ],
      quotes: [[getQuoteKey(BUY_AMOUNT), { currency: 'USD', marketPrice: 199 }]]
    });

    expect(step.quantity).toBe('5');
    expect(getSteps([BUY_AMOUNT])[0].quantity).toBeNull();
  });

  it('works out no share count across currencies', () => {
    const [step] = getSteps([BUY_AMOUNT], {
      quotes: [[getQuoteKey(BUY_AMOUNT), { currency: 'EUR', marketPrice: 40 }]]
    });

    expect(step.quantity).toBeNull();
    expect(step.detail).toContain('trades in EUR');
  });

  it('keeps a number of shares as it is, never rounded up', () => {
    expect(
      getSteps([{ ...SELL_ALL, sizing: { type: 'SHARES', value: 7 } }])[0]
        .quantity
    ).toBe('7');
    expect(
      getSteps([{ ...SELL_ALL, sizing: { type: 'SHARES', value: 1.2346 } }])[0]
        .quantity
    ).toBe('1.234');
  });
});
