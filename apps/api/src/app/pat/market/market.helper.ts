/**
 * Fork (prob32/ghostfolio_PSR): pure helpers of the read-only market tools.
 * They hold no state and do no I/O, hence they are unit tested in isolation.
 */
import { differenceInCalendarDays, parseISO } from 'date-fns';

export interface PricePoint {
  date: string;
  marketPrice: number;
}

export interface PriceStatistics {
  /** Compound annual growth of the price, only for a range of a year or more */
  annualizedPriceReturn?: number;
  /** Standard deviation of the daily log returns, scaled to a year */
  annualizedVolatility?: number;
  changeFromHigh: number;
  endDate: string;
  endPrice: number;
  high: number;
  highDate: string;
  low: number;
  lowDate: string;
  /** Largest fall from a previous high, as a negative fraction */
  maxDrawdown: number;
  maxDrawdownPeakDate: string;
  maxDrawdownTroughDate: string;
  priceReturn: number;
  startDate: string;
  startPrice: number;
  tradingDays: number;
}

const TRADING_DAYS_PER_YEAR = 252;
const DAYS_PER_YEAR = 365.25;

export function roundRatio(value: number) {
  return Math.round(value * 10000) / 10000;
}

/**
 * Turns the response of the data provider into points sorted by date,
 * without the dates which have no positive price.
 */
export function toPricePoints(historical: {
  [date: string]: { marketPrice: number };
}): PricePoint[] {
  return Object.entries(historical ?? {})
    .map(([date, { marketPrice }]) => {
      return { date, marketPrice };
    })
    .filter(({ marketPrice }) => {
      return Number.isFinite(marketPrice) && marketPrice > 0;
    })
    .sort((a, b) => {
      return a.date.localeCompare(b.date);
    });
}

/**
 * Return, risk and range of a price series which is sorted by date. The
 * prices are not adjusted for dividends, hence the returns are price returns.
 */
export function getPriceStatistics(
  prices: PricePoint[]
): PriceStatistics | undefined {
  if (prices.length < 2) {
    return undefined;
  }

  const start = prices[0];
  const end = prices[prices.length - 1];

  let high = start;
  let low = start;
  let peak = start;
  let maxDrawdown = 0;
  let maxDrawdownPeak = start;
  let maxDrawdownTrough = start;

  const logReturns: number[] = [];

  for (let index = 0; index < prices.length; index++) {
    const point = prices[index];

    if (index > 0) {
      logReturns.push(
        Math.log(point.marketPrice / prices[index - 1].marketPrice)
      );
    }

    if (point.marketPrice > high.marketPrice) {
      high = point;
    }

    if (point.marketPrice < low.marketPrice) {
      low = point;
    }

    if (point.marketPrice > peak.marketPrice) {
      peak = point;
    }

    const drawdown = point.marketPrice / peak.marketPrice - 1;

    if (drawdown < maxDrawdown) {
      maxDrawdown = drawdown;
      maxDrawdownPeak = peak;
      maxDrawdownTrough = point;
    }
  }

  const priceReturn = end.marketPrice / start.marketPrice - 1;

  const years =
    differenceInCalendarDays(parseISO(end.date), parseISO(start.date)) /
    DAYS_PER_YEAR;

  const annualizedPriceReturn =
    years >= 1 ? Math.pow(1 + priceReturn, 1 / years) - 1 : undefined;

  let annualizedVolatility: number;

  if (logReturns.length >= 2) {
    const mean =
      logReturns.reduce((sum, value) => {
        return sum + value;
      }, 0) / logReturns.length;

    const variance =
      logReturns.reduce((sum, value) => {
        return sum + Math.pow(value - mean, 2);
      }, 0) /
      (logReturns.length - 1);

    annualizedVolatility = Math.sqrt(variance * TRADING_DAYS_PER_YEAR);
  }

  return {
    annualizedPriceReturn:
      annualizedPriceReturn === undefined
        ? undefined
        : roundRatio(annualizedPriceReturn),
    annualizedVolatility:
      annualizedVolatility === undefined
        ? undefined
        : roundRatio(annualizedVolatility),
    changeFromHigh: roundRatio(end.marketPrice / high.marketPrice - 1),
    endDate: end.date,
    endPrice: end.marketPrice,
    high: high.marketPrice,
    highDate: high.date,
    low: low.marketPrice,
    lowDate: low.date,
    maxDrawdown: roundRatio(maxDrawdown),
    maxDrawdownPeakDate: maxDrawdownPeak.date,
    maxDrawdownTroughDate: maxDrawdownTrough.date,
    priceReturn: roundRatio(priceReturn),
    startDate: start.date,
    startPrice: start.marketPrice,
    tradingDays: prices.length
  };
}

/**
 * Keeps the last price of each week or month, so that a long series fits
 * into the answer of a tool. The last point of the series is always kept.
 */
export function samplePrices(
  prices: PricePoint[],
  interval: 'day' | 'month' | 'week'
): PricePoint[] {
  if (interval === 'day') {
    return prices;
  }

  const lastPointPerPeriod = new Map<string, PricePoint>();

  for (const point of prices) {
    lastPointPerPeriod.set(getPeriodKey(point.date, interval), point);
  }

  return [...lastPointPerPeriod.values()];
}

function getPeriodKey(date: string, interval: 'month' | 'week') {
  if (interval === 'month') {
    return date.slice(0, 7);
  }

  // Days since the epoch, shifted so that a week starts on Monday
  const day = Math.floor(parseISO(`${date}T00:00:00Z`).getTime() / 864e5);

  return String(Math.floor((day + 3) / 7));
}

/**
 * Sum of the dividends per share in a range, and the yield of the dividends
 * of the last 12 months relative to the last price.
 */
export function getDividendStatistics({
  dividends,
  endDate,
  endPrice,
  startDate
}: {
  /** At least the dividends of the year before endDate */
  dividends: PricePoint[];
  endDate: string;
  endPrice: number;
  startDate: string;
}) {
  const sum = (points: PricePoint[]) => {
    return points.reduce((total, { marketPrice }) => {
      return total + marketPrice;
    }, 0);
  };

  const end = parseISO(endDate);
  const start = parseISO(startDate);

  const inRange = dividends.filter(({ date }) => {
    const day = parseISO(date);

    return day >= start && day <= end;
  });

  const lastYear = dividends.filter(({ date }) => {
    const days = differenceInCalendarDays(end, parseISO(date));

    return days >= 0 && days < 365;
  });

  return {
    dividendsPerShare: roundRatio(sum(inRange)),
    trailingYield:
      endPrice > 0 ? roundRatio(sum(lastYear) / endPrice) : undefined
  };
}
