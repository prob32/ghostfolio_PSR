import type { PatTicketLegWithAccount } from '@ghostfolio/common/pat/research';

import {
  getOrderSteps,
  getPositionKey,
  getQuoteKey,
  PatPositionQuote
} from './order-steps';

const SELL_ALL: PatTicketLegWithAccount = {
  accountId: 'acc-1',
  accountName: 'Individual',
  action: 'SELL',
  dataSource: 'YAHOO',
  orderType: 'MARKET',
  sizing: { type: 'ALL' },
  symbol: 'DFAC',
  timeInForce: 'DAY'
};

function getSteps(
  legs: PatTicketLegWithAccount[],
  positions: [string, PatPositionQuote][] = [],
  quotes: [string, number][] = []
) {
  return getOrderSteps({
    legs,
    locale: 'en-US',
    positions: new Map(positions),
    quotes: new Map(quotes)
  });
}

describe('getOrderSteps', () => {
  it('sells all shares which Ghostfolio shows', () => {
    const [step] = getSteps(
      [SELL_ALL],
      [[getPositionKey(SELL_ALL), { marketPrice: 30, quantity: 12.3456 }]]
    );

    expect(step).toMatchObject({
      account: 'Individual',
      action: 'Sell',
      limitPrice: null,
      orderType: 'Market',
      quantity: '12.346',
      symbol: 'DFAC',
      timing: 'Day only'
    });
  });

  it('gives no quantity when the account holds nothing', () => {
    const [step] = getSteps([SELL_ALL]);

    expect(step.quantity).toBeNull();
    expect(step.detail).toContain('Check the position at Schwab');
  });

  it('rounds a share of the position down to whole shares', () => {
    const leg: PatTicketLegWithAccount = {
      ...SELL_ALL,
      sizing: { type: 'FRACTION', value: 0.5 }
    };

    const [step] = getSteps(
      [leg],
      [[getPositionKey(leg), { marketPrice: 30, quantity: 101 }]]
    );

    expect(step.quantity).toBe('50');
    expect(step.detail).toContain('50% of the 101 shares');
  });

  it('turns an amount into whole shares at the limit price first', () => {
    const leg: PatTicketLegWithAccount = {
      ...SELL_ALL,
      action: 'BUY',
      limitPrice: 35.5,
      orderType: 'LIMIT',
      sizing: { type: 'AMOUNT', value: 1000 },
      symbol: 'DFAU',
      timeInForce: 'GTC'
    };

    const [step] = getSteps([leg], [], [[getQuoteKey(leg), 40]]);

    expect(step).toMatchObject({
      action: 'Buy',
      limitPrice: '$35.50',
      orderType: 'Limit',
      quantity: '28',
      timing: 'Good until canceled (GTC)'
    });
    expect(step.detail).toContain('the limit price');
  });

  it('turns an amount into whole shares at the last price without a limit', () => {
    const leg: PatTicketLegWithAccount = {
      ...SELL_ALL,
      action: 'BUY',
      sizing: { type: 'AMOUNT', value: 1000 },
      symbol: 'VPU'
    };

    expect(getSteps([leg], [], [[getQuoteKey(leg), 199]])[0].quantity).toBe(
      '5'
    );
    expect(getSteps([leg])[0]).toMatchObject({ quantity: null });
  });

  it('keeps a number of shares as it is', () => {
    expect(
      getSteps([{ ...SELL_ALL, sizing: { type: 'SHARES', value: 7 } }])[0]
        .quantity
    ).toBe('7');
  });
});
