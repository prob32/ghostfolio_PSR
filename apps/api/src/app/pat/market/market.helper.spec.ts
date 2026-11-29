import {
  getDividendStatistics,
  getPriceStatistics,
  samplePrices,
  toPricePoints
} from './market.helper';

describe('Market helper', () => {
  describe('toPricePoints', () => {
    it('sorts by date and drops missing prices', () => {
      expect(
        toPricePoints({
          '2024-01-03': { marketPrice: 3 },
          '2024-01-01': { marketPrice: 1 },
          '2024-01-02': { marketPrice: 0 }
        })
      ).toEqual([
        { date: '2024-01-01', marketPrice: 1 },
        { date: '2024-01-03', marketPrice: 3 }
      ]);

      expect(toPricePoints(undefined)).toEqual([]);
    });
  });

  describe('getPriceStatistics', () => {
    it('is unknown for less than two prices', () => {
      expect(
        getPriceStatistics([{ date: '2024-01-01', marketPrice: 1 }])
      ).toBeUndefined();
    });

    it('finds the return, the range and the largest drawdown', () => {
      const statistics = getPriceStatistics([
        { date: '2024-01-01', marketPrice: 100 },
        { date: '2024-01-02', marketPrice: 120 },
        { date: '2024-01-03', marketPrice: 90 },
        { date: '2024-01-04', marketPrice: 130 },
        { date: '2024-01-05', marketPrice: 117 }
      ]);

      expect(statistics).toMatchObject({
        annualizedPriceReturn: undefined,
        changeFromHigh: -0.1,
        endDate: '2024-01-05',
        endPrice: 117,
        high: 130,
        highDate: '2024-01-04',
        low: 90,
        lowDate: '2024-01-03',
        maxDrawdown: -0.25,
        maxDrawdownPeakDate: '2024-01-02',
        maxDrawdownTroughDate: '2024-01-03',
        priceReturn: 0.17,
        startDate: '2024-01-01',
        startPrice: 100,
        tradingDays: 5
      });

      expect(statistics.annualizedVolatility).toBeGreaterThan(0);
    });

    it('annualizes the return of a range of a year or more', () => {
      const statistics = getPriceStatistics([
        { date: '2020-01-01', marketPrice: 100 },
        { date: '2021-01-01', marketPrice: 110 },
        { date: '2022-01-01', marketPrice: 121 }
      ]);

      expect(statistics.priceReturn).toBe(0.21);
      expect(statistics.annualizedPriceReturn).toBeCloseTo(0.1, 3);
      expect(statistics.maxDrawdown).toBe(0);
    });

    it('gives no volatility for a flat price', () => {
      expect(
        getPriceStatistics([
          { date: '2024-01-01', marketPrice: 10 },
          { date: '2024-01-02', marketPrice: 10 },
          { date: '2024-01-03', marketPrice: 10 }
        ]).annualizedVolatility
      ).toBe(0);
    });
  });

  describe('samplePrices', () => {
    const prices = [
      { date: '2024-01-05', marketPrice: 1 }, // Friday
      { date: '2024-01-08', marketPrice: 2 }, // Monday
      { date: '2024-01-12', marketPrice: 3 }, // Friday
      { date: '2024-01-31', marketPrice: 4 },
      { date: '2024-02-01', marketPrice: 5 }
    ];

    it('keeps the last price of each week', () => {
      expect(samplePrices(prices, 'week')).toEqual([
        { date: '2024-01-05', marketPrice: 1 },
        { date: '2024-01-12', marketPrice: 3 },
        { date: '2024-02-01', marketPrice: 5 }
      ]);
    });

    it('keeps the last price of each month', () => {
      expect(samplePrices(prices, 'month')).toEqual([
        { date: '2024-01-31', marketPrice: 4 },
        { date: '2024-02-01', marketPrice: 5 }
      ]);
    });

    it('keeps every price of a daily interval', () => {
      expect(samplePrices(prices, 'day')).toBe(prices);
    });
  });

  describe('getDividendStatistics', () => {
    it('sums the dividends and gives the yield of the last 12 months', () => {
      expect(
        getDividendStatistics({
          dividends: [
            { date: '2023-06-01', marketPrice: 1 },
            { date: '2024-03-01', marketPrice: 0.5 },
            { date: '2024-09-01', marketPrice: 0.5 }
          ],
          endDate: '2024-12-31',
          endPrice: 50,
          startDate: '2023-01-01'
        })
      ).toEqual({ dividendsPerShare: 2, trailingYield: 0.02 });
    });

    it('takes the yield from the full last year in a short range', () => {
      // The range covers only the last payment, the yield all four
      expect(
        getDividendStatistics({
          dividends: [
            { date: '2024-03-15', marketPrice: 0.25 },
            { date: '2024-06-15', marketPrice: 0.25 },
            { date: '2024-09-15', marketPrice: 0.25 },
            { date: '2024-12-15', marketPrice: 0.25 }
          ],
          endDate: '2024-12-31',
          endPrice: 50,
          startDate: '2024-10-01'
        })
      ).toEqual({ dividendsPerShare: 0.25, trailingYield: 0.02 });
    });
  });
});
