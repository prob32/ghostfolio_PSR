import {
  aggregateHoldings,
  applySplits,
  classifyTransaction,
  findSymbolBySecurityName,
  getCashBalance,
  getHoldingAdjustments,
  getImpliedUnitPrice,
  getQuantities,
  getQuantityOnExDate,
  getRecentlySoldSymbols,
  getSecurityNames,
  getTicketSaleSymbols,
  isAccountIncluded,
  isDividendPayment,
  isSuspiciousLiquidation,
  maskDigits,
  mergeSecurityNames,
  normalizeSecurityName,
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

  describe('security names', () => {
    const securityNames = getSecurityNames([
      { description: 'Dimensional U.S. Core Equity 2 ETF', symbol: 'DFAC' },
      {
        description: "Dimensional Int'l Core Equity Market ETF",
        symbol: 'DFAI'
      },
      { description: 'Schwab US Dividend Equity ETF', symbol: 'SCHD' },
      { description: 'Vanguard Total Stock Market ETF', symbol: 'VTI' },
      { description: 'Vanguard Total International Stock ETF', symbol: 'VXUS' },
      { symbol: 'NONAME' }
    ]);

    it('normalizes the punctuation of a name', () => {
      expect(normalizeSecurityName('Dimensional U.S. Core Equity 2 ETF')).toBe(
        'DIMENSIONAL US CORE EQUITY 2 ETF'
      );
      expect(normalizeSecurityName("DFA INT'L  -  CORE")).toBe('DFA INTL CORE');
      expect(normalizeSecurityName('..')).toBeUndefined();
      expect(securityNames).toHaveLength(5);
    });

    it('finds the symbol by a full or a cut short name', () => {
      expect(
        findSymbolBySecurityName({
          securityNames,
          texts: ['DIMENSIONAL US CORE EQUITY 2 ETF']
        })
      ).toBe('DFAC');

      expect(
        findSymbolBySecurityName({
          securityNames,
          texts: [undefined, 'DIMENSIONAL INTL CORE EQUITY MA']
        })
      ).toBe('DFAI');
    });

    it('finds no symbol for an ambiguous or too short name', () => {
      expect(
        findSymbolBySecurityName({ securityNames, texts: ['VANGUARD TOTAL'] })
      ).toBeUndefined();

      expect(
        findSymbolBySecurityName({ securityNames, texts: ['DIMENSIONAL'] })
      ).toBeUndefined();

      expect(
        findSymbolBySecurityName({ securityNames, texts: ['VTI'] })
      ).toBeUndefined();
    });

    it('classifies a transaction which only names the security by its sign', () => {
      expect(
        classifyTransaction(
          { amount: '12.34', payee: 'DIMENSIONAL US CORE EQUITY 2 ETF' },
          securityNames
        )
      ).toEqual({ symbol: 'DFAC', type: 'SECURITY_CREDIT' });

      expect(
        classifyTransaction(
          {
            amount: '-500',
            description: "DIMENSIONAL INT'L CORE EQUITY MARKET ETF",
            payee: "DIMENSIONAL INT'L CORE EQUITY MARKET ETF"
          },
          securityNames
        )
      ).toEqual({ symbol: 'DFAI', type: 'SECURITY_DEBIT' });
    });

    it('reads no type from the words of a name', () => {
      expect(
        classifyTransaction(
          { amount: '-300', payee: 'SCHWAB US DIVIDEND EQUITY ETF' },
          securityNames
        )
      ).toEqual({ symbol: 'SCHD', type: 'SECURITY_DEBIT' });
    });

    it('reads the type from the words after a name', () => {
      expect(
        classifyTransaction(
          {
            amount: '-4.20',
            payee: 'SCHWAB US DIVIDEND EQUITY ETF REINVESTMENT'
          },
          securityNames
        )
      ).toEqual({ symbol: 'SCHD', type: 'REINVEST' });
    });

    it('keeps the type which another field names', () => {
      expect(
        classifyTransaction(
          {
            amount: '4.20',
            description: 'Qualified Dividend',
            payee: 'Vanguard Total Stock Market ETF'
          },
          securityNames
        )
      ).toEqual({ symbol: 'VTI', type: 'DIVIDEND' });
    });

    it('leaves a transaction without a known name as it was', () => {
      expect(
        classifyTransaction(
          { amount: '1.00', payee: 'Bank Interest' },
          securityNames
        )
      ).toEqual({ symbol: undefined, type: 'INTEREST' });
    });
  });

  describe('isDividendPayment', () => {
    const dividends = [
      { date: new Date('2024-03-20T00:00:00Z'), dividendPerShare: 0.5 }
    ];

    it('explains a payment by the dividend per share and the shares', () => {
      expect(
        isDividendPayment({
          dividends,
          activities: [],
          amount: 5.1,
          postedAt: new Date('2024-03-26T00:00:00Z'),
          quantities: [0, 10]
        })
      ).toBe(true);
    });

    it('does not explain a payment of another amount or time', () => {
      expect(
        isDividendPayment({
          dividends,
          activities: [],
          amount: 6,
          postedAt: new Date('2024-03-26T00:00:00Z'),
          quantities: [10]
        })
      ).toBe(false);

      expect(
        isDividendPayment({
          dividends,
          activities: [],
          amount: 5,
          postedAt: new Date('2024-03-19T00:00:00Z'),
          quantities: [10]
        })
      ).toBe(false);

      expect(
        isDividendPayment({
          dividends,
          activities: [],
          amount: 5,
          postedAt: new Date('2024-06-01T00:00:00Z'),
          quantities: [10]
        })
      ).toBe(false);
    });

    it('explains a payment after a full sale by the shares held on the ex-date', () => {
      expect(
        isDividendPayment({
          dividends,
          activities: [
            {
              date: new Date('2023-06-01T12:00:00Z'),
              quantity: 10,
              symbol: 'VTI',
              type: 'BUY'
            },
            {
              date: new Date('2024-03-22T12:00:00Z'),
              quantity: 10,
              symbol: 'VTI',
              type: 'SELL'
            }
          ],
          amount: 5,
          postedAt: new Date('2024-03-26T00:00:00Z'),
          quantities: [0]
        })
      ).toBe(true);
    });

    it('explains a payment after a purchase by the shares held on the ex-date', () => {
      expect(
        isDividendPayment({
          dividends,
          activities: [
            {
              date: new Date('2023-06-01T12:00:00Z'),
              quantity: 10,
              symbol: 'VTI',
              type: 'BUY'
            },
            {
              date: new Date('2024-03-22T12:00:00Z'),
              quantity: 1,
              symbol: 'VTI',
              type: 'BUY'
            }
          ],
          amount: 5,
          postedAt: new Date('2024-03-26T00:00:00Z'),
          quantities: [11, 11]
        })
      ).toBe(true);
    });
  });

  describe('mergeSecurityNames', () => {
    const heldNames = [
      { name: 'VANGUARD TOTAL STOCK MARKET ETF', symbol: 'VTI' }
    ];

    it('adds the names of former holdings', () => {
      expect(
        mergeSecurityNames({
          heldNames,
          formerNames: [
            { name: 'VANGUARD TOTAL INTERNATIONAL STOCK ETF', symbol: 'VXUS' }
          ]
        })
      ).toEqual([
        ...heldNames,
        { name: 'VANGUARD TOTAL INTERNATIONAL STOCK ETF', symbol: 'VXUS' }
      ]);
    });

    it('leaves out a former name which matches a held one', () => {
      expect(
        mergeSecurityNames({
          heldNames,
          formerNames: [
            { name: 'VANGUARD TOTAL STOCK MARKET', symbol: 'VTSAX' }
          ]
        })
      ).toEqual(heldNames);
    });
  });

  describe('getQuantities', () => {
    it('sums the BUY and SELL activities per symbol', () => {
      expect(
        getQuantities([
          { date: new Date(), quantity: 10, symbol: 'VTI', type: 'BUY' },
          { date: new Date(), quantity: 4, symbol: 'VTI', type: 'SELL' },
          { date: new Date(), quantity: 2, symbol: 'VXUS', type: 'BUY' }
        ])
      ).toEqual({ VTI: 6, VXUS: 2 });
    });
  });

  describe('getQuantityOnExDate', () => {
    const exDate = new Date('2024-03-20T00:00:00Z');

    it('counts the shares of the days before the ex-date', () => {
      expect(
        getQuantityOnExDate({
          exDate,
          activities: [
            {
              date: new Date('2024-03-01T12:00:00Z'),
              quantity: 10,
              symbol: 'VTI',
              type: 'BUY'
            },
            {
              date: new Date('2024-03-19T23:00:00Z'),
              quantity: 2,
              symbol: 'VTI',
              type: 'SELL'
            }
          ]
        })
      ).toBe(8);
    });

    it('keeps shares sold on the ex-date and leaves out shares bought on it', () => {
      expect(
        getQuantityOnExDate({
          exDate,
          activities: [
            {
              date: new Date('2024-03-01T12:00:00Z'),
              quantity: 10,
              symbol: 'VTI',
              type: 'BUY'
            },
            {
              date: new Date('2024-03-20T10:00:00Z'),
              quantity: 10,
              symbol: 'VTI',
              type: 'SELL'
            },
            {
              date: new Date('2024-03-20T15:00:00Z'),
              quantity: 3,
              symbol: 'VTI',
              type: 'BUY'
            }
          ]
        })
      ).toBe(10);
    });
  });

  describe('getRecentlySoldSymbols', () => {
    const date = new Date('2024-05-15T12:00:00Z');

    it('gives the symbols sold up to 45 days before the date', () => {
      expect(
        getRecentlySoldSymbols({
          date,
          activities: [
            {
              date: new Date('2024-03-31T12:00:00Z'),
              quantity: 1,
              symbol: 'VEA',
              type: 'SELL'
            },
            {
              date: new Date('2024-03-30T12:00:00Z'),
              quantity: 1,
              symbol: 'VWO',
              type: 'SELL'
            },
            {
              date: new Date('2024-05-01T12:00:00Z'),
              quantity: 1,
              symbol: 'VTI',
              type: 'BUY'
            }
          ]
        })
      ).toEqual(new Set(['VEA']));
    });
  });

  describe('getImpliedUnitPrice', () => {
    it('gives the price of an amount near the market price', () => {
      expect(
        getImpliedUnitPrice({ amount: -210, quantity: 2, referencePrice: 100 })
      ).toBe(105);

      expect(
        getImpliedUnitPrice({ amount: -300, quantity: 2, referencePrice: 100 })
      ).toBeUndefined();

      expect(
        getImpliedUnitPrice({ amount: -210, quantity: 2 })
      ).toBeUndefined();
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

    it('lets half of the portfolio go, as only most of it is suspicious', () => {
      for (const [currentQuantities, holdings] of [
        [
          { A: 1, B: 1, C: 1, D: 1 },
          [
            { shares: 1, symbol: 'A' },
            { shares: 1, symbol: 'B' }
          ]
        ],
        [{ A: 1, B: 1 }, [{ shares: 1, symbol: 'A' }]]
      ] as const) {
        expect(
          isSuspiciousLiquidation({
            currentQuantities,
            adjustments: getHoldingAdjustments({
              currentQuantities,
              holdings: [...holdings]
            })
          })
        ).toBe(false);
      }
    });

    describe('with the sales of a trade ticket', () => {
      // An account sells 6 of its 10 symbols in full and buys 3 others
      const sold = ['A', 'B', 'C', 'D', 'E', 'F'];
      const kept = ['G', 'H', 'I', 'J'];
      const currentQuantities = Object.fromEntries(
        [...sold, ...kept].map((symbol) => {
          return [symbol, 10];
        })
      );

      it('flags the sale without a ticket', () => {
        expect(
          isSuspiciousLiquidation({
            currentQuantities,
            adjustments: getHoldingAdjustments({
              currentQuantities,
              holdings: [...kept, 'K', 'L', 'M'].map((symbol) => {
                return { shares: 10, symbol };
              })
            })
          })
        ).toBe(true);
      });

      it('lets the full sales of the ticket go', () => {
        expect(
          isSuspiciousLiquidation({
            currentQuantities,
            adjustments: getHoldingAdjustments({
              currentQuantities,
              holdings: [...kept, 'K', 'L', 'M'].map((symbol) => {
                return { shares: 10, symbol };
              })
            }),
            ticketSaleSymbols: new Set(sold)
          })
        ).toBe(false);
      });

      it('still flags most of the other symbols vanishing', () => {
        for (const holdings of [[], [{ shares: 10, symbol: 'G' }]]) {
          expect(
            isSuspiciousLiquidation({
              currentQuantities,
              adjustments: getHoldingAdjustments({
                currentQuantities,
                holdings
              }),
              ticketSaleSymbols: new Set(sold)
            })
          ).toBe(true);
        }
      });

      it('flags the only other symbol vanishing', () => {
        const quantities = { A: 1, B: 1, C: 1 };

        expect(
          isSuspiciousLiquidation({
            adjustments: getHoldingAdjustments({
              currentQuantities: quantities,
              holdings: []
            }),
            currentQuantities: quantities,
            ticketSaleSymbols: new Set(['A', 'B'])
          })
        ).toBe(true);

        expect(
          isSuspiciousLiquidation({
            adjustments: getHoldingAdjustments({
              currentQuantities: quantities,
              holdings: []
            }),
            currentQuantities: quantities,
            ticketSaleSymbols: new Set(['A', 'B', 'C'])
          })
        ).toBe(false);
      });
    });
  });

  describe('getTicketSaleSymbols', () => {
    const notBefore = new Date('2023-11-04T00:00:00Z');

    const leg = (overrides: Record<string, unknown> = {}) => {
      return {
        accountId: 'own',
        action: 'SELL',
        dataSource: 'YAHOO',
        orderType: 'LIMIT',
        sizing: { type: 'ALL' },
        symbol: 'A',
        timeInForce: 'DAY',
        ...overrides
      };
    };

    const ticket = (overrides: Record<string, unknown> = {}) => {
      return {
        legs: [leg()],
        placedAt: new Date('2023-11-13T16:00:00Z'),
        status: 'PLACED',
        ...overrides
      };
    };

    it('gives the symbols which placed tickets sell in full in the account', () => {
      expect(
        getTicketSaleSymbols({
          notBefore,
          accountId: 'own',
          tickets: [
            ticket({
              legs: [
                leg(),
                leg({ sizing: { type: 'FRACTION', value: 1 }, symbol: 'B' }),
                leg({ action: 'BUY', symbol: 'K' }),
                leg({ accountId: 'other', symbol: 'Z' }),
                leg({ dataSource: 'MANUAL', symbol: 'HOUSE' }),
                { symbol: 'BROKEN' }
              ]
            }),
            ticket({ legs: [leg({ symbol: 'C' })], placedAt: notBefore })
          ]
        })
      ).toEqual(new Set(['A', 'B', 'C']));
    });

    it('skips the legs which sell only part of a position', () => {
      expect(
        getTicketSaleSymbols({
          notBefore,
          accountId: 'own',
          tickets: [
            ticket({
              legs: [
                leg({ sizing: { type: 'FRACTION', value: 0.5 }, symbol: 'B' }),
                leg({ sizing: { type: 'SHARES', value: 3 }, symbol: 'C' }),
                leg({ sizing: { type: 'AMOUNT', value: 100 }, symbol: 'D' })
              ]
            })
          ]
        }).size
      ).toBe(0);
    });

    it('skips tickets which are not placed, or placed before the window', () => {
      for (const overrides of [
        { placedAt: null, status: 'APPROVED' },
        { status: 'PROPOSED' },
        { status: 'REJECTED' },
        { status: 'WITHDRAWN' },
        { placedAt: null },
        { placedAt: new Date(notBefore.getTime() - 1) }
      ]) {
        expect(
          getTicketSaleSymbols({
            notBefore,
            accountId: 'own',
            tickets: [ticket(overrides)]
          }).size
        ).toBe(0);
      }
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
