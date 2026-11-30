/**
 * Fork (prob32/ghostfolio_PSR): turns the legs of an approved trade ticket
 * into the values which Pat types into the order ticket of the broker. The
 * ticket sizes a leg as all, a share of the position, shares or an amount,
 * so that no balance passes through Claude; the share counts come from the
 * holdings in Ghostfolio here.
 *
 * The values to type are formatted for a US broker (12.5, never 12,5 or
 * 1.234), whatever the locale of the user; the explanations use the locale.
 */
import type { PatTicketLegWithAccount } from '@ghostfolio/common/pat/research';

export interface PatPositionQuote {
  /** Currency of the asset, in which marketPrice is given */
  currency?: string;
  marketPrice?: number;
  /** null if Ghostfolio withholds it, e.g. in the restricted view */
  quantity?: number | null;
}

export interface PatQuote {
  currency?: string;
  marketPrice?: number;
}

export interface PatOrderStep {
  account: string;
  action: 'Buy' | 'Sell';
  /** How the quantity was worked out */
  detail: string;
  /** What to type into the limit price, e.g. 35.50, or null */
  limitPrice: string | null;
  note: string | null;
  orderType: 'Limit' | 'Market';
  /** Currency of the limit price */
  priceCurrency: string | null;
  /** What to type into the quantity, e.g. 42, or null if it is unknown */
  quantity: string | null;
  symbol: string;
  timing: string;
}

/** Key of a position in an account, e.g. acc-1|YAHOO|VPU */
export function getPositionKey({
  accountId,
  dataSource,
  symbol
}: Pick<PatTicketLegWithAccount, 'accountId' | 'dataSource' | 'symbol'>) {
  return `${accountId}|${dataSource}|${symbol}`;
}

/** Key of the quote of a symbol, e.g. YAHOO|VPU */
export function getQuoteKey({
  dataSource,
  symbol
}: Pick<PatTicketLegWithAccount, 'dataSource' | 'symbol'>) {
  return `${dataSource}|${symbol}`;
}

const TYPED_PRICE = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 4,
  minimumFractionDigits: 2,
  useGrouping: false
});

const TYPED_SHARES = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 3,
  useGrouping: false
});

/**
 * Decimals of a whole position. Ghostfolio books Schwab's share counts to 4
 * decimals, so rounding to 6 drops only the error of floating point (e.g.
 * 0.7 + 0.1 = 0.7999999999999999) and keeps every decimal which Schwab reports.
 */
const HELD_SHARES_DECIMALS = 6;

const TYPED_HELD_SHARES = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: HELD_SHARES_DECIMALS,
  useGrouping: false
});

/** How to sell a whole position, so that no fraction of a share stays behind */
const SELL_ALL_AT_SCHWAB =
  'At Schwab, choose to sell all shares if the order ticket offers that choice. Otherwise type the full count.';

/** Rounds down, never up, so that a sale never asks for more than is held */
function roundDown(value: number, decimals: number) {
  const factor = 10 ** decimals;

  // The small addend absorbs the error of floating point, e.g. 0.29 * 100
  return Math.floor(value * factor + 1e-6) / factor;
}

export function getOrderSteps({
  accountsWithoutHoldings = new Set(),
  legs,
  locale,
  positions,
  quotes
}: {
  /** Accounts whose holdings could not be read */
  accountsWithoutHoldings?: Set<string>;
  legs: PatTicketLegWithAccount[];
  locale?: string;
  positions: Map<string, PatPositionQuote>;
  quotes: Map<string, PatQuote>;
}): PatOrderStep[] {
  const shares = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const heldShares = new Intl.NumberFormat(locale, {
    maximumFractionDigits: HELD_SHARES_DECIMALS
  });
  const percent = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    style: 'percent'
  });

  const formatMoney = (value: number, currency: string) => {
    return new Intl.NumberFormat(locale, {
      currency,
      style: 'currency'
    }).format(value);
  };

  return legs.map((leg) => {
    const position = positions.get(getPositionKey(leg));
    const quote = quotes.get(getQuoteKey(leg));
    const priceCurrency = position?.currency ?? quote?.currency ?? null;

    // The share count which Ghostfolio holds, or why it is unknown
    let held: number | undefined;
    let unknownHolding: string | undefined;

    if (accountsWithoutHoldings.has(leg.accountId)) {
      unknownHolding =
        'Ghostfolio could not load the holdings of this account. Check the position at Schwab.';
    } else if (!position) {
      held = 0;
    } else if (typeof position.quantity !== 'number') {
      unknownHolding =
        'Ghostfolio did not give the share count of this position (e.g. in the restricted view). Check the position at Schwab.';
    } else {
      held = position.quantity;
    }

    const heldCount = held ?? 0;

    let detail: string;
    let quantity: string | null = null;

    switch (leg.sizing.type) {
      case 'ALL':
        if (unknownHolding) {
          detail = `Sell all shares. ${unknownHolding} ${SELL_ALL_AT_SCHWAB}`;
        } else if (heldCount > 0) {
          // The full count, never truncated: a count cut to 3 decimals would
          // leave a stub of up to 0.0009 shares and keep the position open
          quantity = TYPED_HELD_SHARES.format(heldCount);
          detail = `All ${heldShares.format(heldCount)} shares which Ghostfolio shows in this account. Check that Schwab shows the same count. ${SELL_ALL_AT_SCHWAB}`;
        } else {
          detail =
            'Ghostfolio shows no shares in this account. Check the position at Schwab before you sell.';
        }
        break;

      case 'FRACTION': {
        const fraction = leg.sizing.value ?? 0;

        if (unknownHolding) {
          detail = `${percent.format(fraction)} of the position. ${unknownHolding}`;
        } else if (heldCount > 0) {
          const count = roundDown(heldCount * fraction, 0);

          quantity = count > 0 ? TYPED_SHARES.format(count) : null;
          detail =
            count > 0
              ? `${percent.format(fraction)} of the ${shares.format(heldCount)} shares in this account, rounded down to whole shares.`
              : `${percent.format(fraction)} of the ${shares.format(heldCount)} shares in this account is less than one share. Skip this leg or sell all.`;
        } else {
          detail = `${percent.format(fraction)} of the position, but Ghostfolio shows no shares in this account. Check the position at Schwab.`;
        }
        break;
      }

      case 'SHARES':
        // The API allows 3 decimals; rounding down never asks for more
        quantity = TYPED_SHARES.format(roundDown(leg.sizing.value ?? 0, 3));
        detail = 'The number of shares which the ticket names.';
        break;

      case 'AMOUNT': {
        const amount = leg.sizing.value ?? 0;
        const amountCurrency = leg.accountCurrency ?? priceCurrency ?? 'USD';

        // A price of 0 means that Ghostfolio has no market data
        const price = [
          leg.limitPrice,
          position?.marketPrice,
          quote?.marketPrice
        ].find((candidate) => {
          return candidate !== undefined && candidate > 0;
        });

        if (price === undefined) {
          detail = `${formatMoney(amount, amountCurrency)}. Ghostfolio has no price of ${leg.symbol}: divide by the price which Schwab shows and round down to whole shares.`;
        } else if (priceCurrency && priceCurrency !== amountCurrency) {
          detail = `${formatMoney(amount, amountCurrency)}, but ${leg.symbol} trades in ${priceCurrency}. Divide by the price which Schwab shows and round down to whole shares.`;
        } else {
          const count = roundDown(amount / price, 0);
          const basis =
            price === leg.limitPrice
              ? 'the limit price'
              : 'the last price in Ghostfolio';

          quantity = count > 0 ? TYPED_SHARES.format(count) : null;
          detail = `${formatMoney(amount, amountCurrency)} at ${formatMoney(price, amountCurrency)} a share (${basis}), rounded down to whole shares. Schwab shows the estimated amount before you place the order.`;
        }
        break;
      }
    }

    return {
      account: leg.accountName ?? leg.accountId,
      action: leg.action === 'BUY' ? 'Buy' : 'Sell',
      detail,
      limitPrice:
        leg.orderType === 'LIMIT' && leg.limitPrice !== undefined
          ? TYPED_PRICE.format(leg.limitPrice)
          : null,
      note: leg.note ?? null,
      orderType: leg.orderType === 'LIMIT' ? 'Limit' : 'Market',
      priceCurrency,
      quantity,
      symbol: leg.symbol,
      timing:
        leg.timeInForce === 'GTC' ? 'Good until canceled (GTC)' : 'Day only'
    };
  });
}
