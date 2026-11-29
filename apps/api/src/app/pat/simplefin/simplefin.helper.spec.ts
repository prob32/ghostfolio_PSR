import {
  aggregateHoldings,
  applySplits,
  classifyTransaction,
  getCashBalance,
  getHoldingAdjustments,
  isAccountIncluded,
  isSuspiciousLiquidation,
  maskDigits,
  normalizeSymbol,
  parseAccessUrl,
  parseNumber
} from './simplefin.helper';

describe('SimpleFIN helper', () => {
  describe('parseAccessUrl', () => {
    it('splits the credentials from the base URL', () => {
      const { authorization, baseUrl } = parseAccessUrl(
        'https://user%40x:p%3Ass@bridge.simplefin.org/simplefin/'
      );

      expect(baseUrl).toBe('https://bridge.simplefin.org/simplefin');
      expect(authorization).toBe(
        `Basic ${Buffer.from('user@x:p:ss').toString('base64')}`
      );
    });

    it('refuses a URL without credentials or without https', () => {
      expect(() => {
        parseAccessUrl('https://bridge.simplefin.org/simplefin');
      }).toThrow('no credentials');

      expect(() => {
        parseAccessUrl('http://u:p@bridge.simplefin.org/simplefin');
      }).toThrow('https');
    });

    it('does not put the credentials into the error of an invalid URL', () => {
      expect(() => {
        parseAccessUrl('not a url');
      }).toThrow();
    });
  });

  describe('maskDigits', () => {
    it('masks every digit, so that no account number or amount remains', () => {
      expect(maskDigits('Individual ...312 (312)')).toBe(
        'Individual ...••• (•••)'
      );
      expect(maskDigits('Balance of $1,234.56 is stale')).toBe(
        'Balance of $•,•••.•• is stale'
      );
    });

    it('collapses whitespace and shortens long texts', () => {
      expect(maskDigits('  Connection \n needs   attention ')).toBe(
        'Connection needs attention'
      );
      expect(maskDigits('x'.repeat(300))).toHaveLength(200);
    });

    it('gives an empty text for a missing value', () => {
      expect(maskDigits(undefined)).toBe('');
    });
  });

  describe('parseNumber', () => {
    it('parses strings with currency formatting', () => {
      expect(parseNumber('1,234.50')).toBe(1234.5);
      expect(parseNumber('$-12.3')).toBe(-12.3);
      expect(parseNumber('')).toBeUndefined();
      expect(parseNumber('abc')).toBeUndefined();
      expect(parseNumber(undefined)).toBeUndefined();
    });
  });

  describe('normalizeSymbol', () => {
    it('uses the notation of Yahoo Finance', () => {
      expect(normalizeSymbol(' brk/b ')).toBe('BRK-B');
      expect(normalizeSymbol('BRK.B')).toBe('BRK-B');
      expect(normalizeSymbol('')).toBeUndefined();
    });
  });

  describe('classifyTransaction', () => {
    it('reads a trade with quantity, symbol and price', () => {
      expect(
        classifyTransaction({
          amount: '-2501.00',
          description: 'Bought 10 VTI @ 250.10'
        })
      ).toEqual({
        quantity: 10,
        symbol: 'VTI',
        type: 'BUY',
        unitPrice: 250.1
      });

      expect(
        classifyTransaction({
          amount: '1000',
          description: 'Sold 2.5 shares of BRK/B @ $400'
        })
      ).toEqual({
        quantity: 2.5,
        symbol: 'BRK-B',
        type: 'SELL',
        unitPrice: 400
      });
    });

    it('classifies income and cash movements', () => {
      expect(
        classifyTransaction({
          amount: '12.34',
          description: 'QUALIFIED DIVIDEND (SCHD)'
        })
      ).toEqual({ symbol: 'SCHD', type: 'DIVIDEND' });

      expect(
        classifyTransaction({
          amount: '-12.34',
          description: 'REINVEST SHARES'
        }).type
      ).toBe('REINVEST');

      expect(
        classifyTransaction({ amount: '0.5', description: 'BANK INTEREST' })
          .type
      ).toBe('INTEREST');

      expect(
        classifyTransaction({ amount: '500', description: 'MoneyLink Deposit' })
          .type
      ).toBe('TRANSFER');

      expect(
        classifyTransaction({ amount: '1', description: 'Something else' })
      ).toEqual({ symbol: undefined, type: 'OTHER' });
    });

    it('reads the dividend of a reinvestment as income', () => {
      expect(
        classifyTransaction({
          amount: '12.34',
          description: 'Qual Div Reinvest (VTI)'
        })
      ).toEqual({ symbol: 'VTI', type: 'DIVIDEND' });

      expect(
        classifyTransaction({
          amount: '-12.34',
          description: 'Reinvest Shares (VTI)'
        })
      ).toEqual({ symbol: 'VTI', type: 'REINVEST' });
    });

    it('recognizes a stock split', () => {
      expect(
        classifyTransaction({ amount: '0', description: 'Stock Split (NVDA)' })
      ).toEqual({ symbol: 'NVDA', type: 'SPLIT' });
    });
  });

  describe('isAccountIncluded', () => {
    const schwab = {
      name: 'Roth Contributory IRA ...547',
      org: { domain: 'schwab.com', name: 'Charles Schwab US' }
    };
    const chase = {
      name: 'Total Checking',
      org: { domain: 'chase.com', name: 'Chase Bank' }
    };

    it('matches the domain or the name of the organization', () => {
      expect(isAccountIncluded(schwab, { organizations: ['Schwab'] })).toBe(
        true
      );
      expect(isAccountIncluded(chase, { organizations: ['schwab'] })).toBe(
        false
      );
      expect(
        isAccountIncluded(
          { name: 'Card', org: { name: 'Chase' } },
          { organizations: ['chase'] }
        )
      ).toBe(true);
    });

    it('includes every organization without a filter', () => {
      expect(isAccountIncluded(chase, { organizations: [] })).toBe(true);
    });

    it('leaves out the accounts with an excluded name', () => {
      expect(
        isAccountIncluded(
          { ...schwab, name: 'Investor Checking ...011' },
          { excludedAccountNames: ['checking'], organizations: ['schwab'] }
        )
      ).toBe(false);

      expect(
        isAccountIncluded(schwab, {
          excludedAccountNames: ['checking'],
          organizations: ['schwab']
        })
      ).toBe(true);
    });
  });

  describe('aggregateHoldings', () => {
    it('sums the lots per symbol and sets the unusable holdings apart', () => {
      const { holdings, unusable } = aggregateHoldings([
        { cost_basis: '100', market_value: '150', shares: '1', symbol: 'VTI' },
        { cost_basis: '200', market_value: '300', shares: '2', symbol: 'vti' },
        { market_value: '50', shares: '5', symbol: 'SWVXX' },
        { description: 'Unknown', market_value: '10' }
      ]);

      expect(holdings).toEqual([
        { costBasis: 300, marketValue: 450, shares: 3, symbol: 'VTI' },
        { costBasis: undefined, marketValue: 50, shares: 5, symbol: 'SWVXX' }
      ]);
      expect(unusable).toHaveLength(1);
    });

    it('drops a symbol of which a lot lacks its share count', () => {
      const { holdings, unusable, unusableSymbols } = aggregateHoldings([
        { market_value: '150', shares: '1', symbol: 'VTI' },
        { market_value: '300', symbol: 'VTI' },
        { market_value: '50', shares: '5', symbol: 'VXUS' }
      ]);

      expect(holdings).toEqual([
        { costBasis: undefined, marketValue: 50, shares: 5, symbol: 'VXUS' }
      ]);
      expect(unusable).toHaveLength(1);
      expect(unusableSymbols).toEqual(new Set(['VTI']));
    });
  });

  describe('getCashBalance', () => {
    it('subtracts the market value of the holdings', () => {
      expect(
        getCashBalance({
          balance: '1000.10',
          holdings: [
            { market_value: '400', shares: '4', symbol: 'VTI' },
            { market_value: '500.05', shares: '5', symbol: 'VXUS' }
          ]
        })
      ).toBe(100.05);
    });

    it('keeps a holding which cannot become a position in the cash', () => {
      expect(
        getCashBalance({
          balance: '1000',
          holdings: [
            { market_value: '400', shares: '4', symbol: 'VTI' },
            { market_value: '200', description: 'CD without a symbol' }
          ]
        })
      ).toBe(600);
    });

    it('treats an account without holdings as cash', () => {
      expect(getCashBalance({ balance: '42' })).toBe(42);
    });

    it('is unknown if a market value is missing', () => {
      expect(
        getCashBalance({
          balance: '42',
          holdings: [{ shares: '1', symbol: 'VTI' }]
        })
      ).toBeUndefined();
    });
  });

  describe('getHoldingAdjustments', () => {
    it('leaves a symbol alone whose share count is unknown', () => {
      expect(
        getHoldingAdjustments({
          currentQuantities: { VTI: 10, VXUS: 5 },
          holdings: [{ shares: 5, symbol: 'VXUS' }],
          ignoredSymbols: new Set(['VTI'])
        })
      ).toEqual([]);
    });

    it('opens a new position at the cost basis', () => {
      expect(
        getHoldingAdjustments({
          currentQuantities: {},
          holdings: [
            { costBasis: 2000, marketValue: 2500, shares: 10, symbol: 'VTI' }
          ]
        })
      ).toEqual([
        {
          currentQuantity: 0,
          quantity: 10,
          symbol: 'VTI',
          targetQuantity: 10,
          type: 'BUY',
          unitPrice: 200
        }
      ]);
    });

    it('adds to and reduces positions at the market price', () => {
      expect(
        getHoldingAdjustments({
          currentQuantities: { SCHD: 10, VTI: 10 },
          holdings: [
            { costBasis: 1, marketValue: 300, shares: 12, symbol: 'VTI' },
            { marketValue: 80, shares: 8, symbol: 'SCHD' }
          ]
        })
      ).toEqual([
        {
          currentQuantity: 10,
          quantity: 2,
          symbol: 'SCHD',
          targetQuantity: 8,
          type: 'SELL',
          unitPrice: 10
        },
        {
          currentQuantity: 10,
          quantity: 2,
          symbol: 'VTI',
          targetQuantity: 12,
          type: 'BUY',
          unitPrice: 25
        }
      ]);
    });

    it('sells a position which SimpleFIN no longer lists, without a price', () => {
      expect(
        getHoldingAdjustments({
          currentQuantities: { AAPL: 3, VTI: 1 },
          holdings: [{ marketValue: 250, shares: 1, symbol: 'VTI' }]
        })
      ).toEqual([
        {
          currentQuantity: 3,
          quantity: 3,
          symbol: 'AAPL',
          targetQuantity: 0,
          type: 'SELL'
        }
      ]);
    });

    it('ignores differences within the tolerance', () => {
      expect(
        getHoldingAdjustments({
          currentQuantities: { VTI: 1.0000000001 },
          holdings: [{ marketValue: 250, shares: 1, symbol: 'VTI' }]
        })
      ).toEqual([]);
    });
  });

  describe('isSuspiciousLiquidation', () => {
    it('flags a sync which would sell most of the portfolio in full', () => {
      const currentQuantities = { A: 1, B: 1, C: 1 };

      expect(
        isSuspiciousLiquidation({
          currentQuantities,
          adjustments: getHoldingAdjustments({
            currentQuantities,
            holdings: [{ shares: 1, symbol: 'A' }]
          })
        })
      ).toBe(true);

      expect(
        isSuspiciousLiquidation({
          currentQuantities,
          adjustments: getHoldingAdjustments({
            currentQuantities,
            holdings: [
              { shares: 1, symbol: 'A' },
              { shares: 1, symbol: 'B' }
            ]
          })
        })
      ).toBe(false);
    });

    it('flags half of the portfolio sold in full', () => {
      const currentQuantities = { A: 1, B: 1, C: 1, D: 1 };

      expect(
        isSuspiciousLiquidation({
          currentQuantities,
          adjustments: getHoldingAdjustments({
            currentQuantities,
            holdings: [
              { shares: 1, symbol: 'A' },
              { shares: 1, symbol: 'B' }
            ]
          })
        })
      ).toBe(true);
    });
  });

  describe('applySplits', () => {
    const buy = {
      currentQuantity: 10,
      quantity: 30,
      symbol: 'NVDA',
      targetQuantity: 40,
      type: 'BUY' as const,
      unitPrice: 120
    };

    const sell = {
      currentQuantity: 10,
      quantity: 9,
      symbol: 'XYZ',
      targetQuantity: 1,
      type: 'SELL' as const,
      unitPrice: 5
    };

    it('books a forward split as a BUY at a unit price of 0', () => {
      expect(
        applySplits({ adjustments: [buy, sell], splitSymbols: ['NVDA'] })
      ).toEqual({
        adjustments: [{ ...buy, isSplit: true, unitPrice: 0 }, sell],
        splitsNeedingReview: 0
      });
    });

    it('leaves a reverse split for review', () => {
      expect(
        applySplits({ adjustments: [buy, sell], splitSymbols: ['XYZ'] })
      ).toEqual({ adjustments: [buy], splitsNeedingReview: 1 });
    });

    it('holds back everything for a split without a symbol', () => {
      expect(
        applySplits({ adjustments: [buy, sell], splitSymbols: [undefined] })
      ).toEqual({ adjustments: [], splitsNeedingReview: 1 });
    });

    it('changes nothing without a split', () => {
      expect(applySplits({ adjustments: [buy], splitSymbols: [] })).toEqual({
        adjustments: [buy],
        splitsNeedingReview: 0
      });
    });
  });
});
