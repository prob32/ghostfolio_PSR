/**
 * Fork (prob32/ghostfolio_PSR): turns the legs of an approved trade ticket
 * into the values which Pat types into the order ticket of the broker. The
 * ticket sizes a leg as all, a share of the position, shares or an amount,
 * so that no balance passes through Claude; the share counts come from the
 * holdings in Ghostfolio here.
 */
import type { PatTicketLegWithAccount } from '@ghostfolio/common/pat/research';

export interface PatPositionQuote {
  marketPrice?: number;
  quantity?: number;
}

export interface PatOrderStep {
  account: string;
  action: 'Buy' | 'Sell';
  /** How the quantity was worked out */
  detail: string;
  limitPrice: string | null;
  note: string | null;
  orderType: 'Limit' | 'Market';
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

/** Rounds down to whole shares, tolerating the error of floating point */
function toWholeShares(value: number) {
  return Math.floor(value + 1e-9);
}

export function getOrderSteps({
  currency = 'USD',
  legs,
  locale,
  positions,
  quotes
}: {
  currency?: string;
  legs: PatTicketLegWithAccount[];
  locale?: string;
  positions: Map<string, PatPositionQuote>;
  quotes: Map<string, number>;
}): PatOrderStep[] {
  const shares = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const money = new Intl.NumberFormat(locale, { currency, style: 'currency' });
  const percent = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    style: 'percent'
  });

  return legs.map((leg) => {
    const position = positions.get(getPositionKey(leg));
    const held = position?.quantity ?? 0;
    const price =
      leg.limitPrice ?? position?.marketPrice ?? quotes.get(getQuoteKey(leg));

    let detail: string;
    let quantity: string | null = null;

    switch (leg.sizing.type) {
      case 'ALL':
        if (held > 0) {
          quantity = shares.format(held);
          detail = `All ${shares.format(held)} shares which Ghostfolio shows in this account. Check the position at Schwab and sell all of it.`;
        } else {
          detail =
            'Ghostfolio shows no shares in this account. Check the position at Schwab before you sell.';
        }
        break;

      case 'FRACTION': {
        const fraction = leg.sizing.value ?? 0;

        if (held > 0) {
          const count = toWholeShares(held * fraction);

          quantity = count > 0 ? shares.format(count) : null;
          detail =
            count > 0
              ? `${percent.format(fraction)} of the ${shares.format(held)} shares in this account, rounded down to whole shares.`
              : `${percent.format(fraction)} of the ${shares.format(held)} shares in this account is less than one share. Skip this leg or sell all.`;
        } else {
          detail = `${percent.format(fraction)} of the position, but Ghostfolio shows no shares in this account. Check the position at Schwab.`;
        }
        break;
      }

      case 'SHARES':
        quantity = shares.format(leg.sizing.value ?? 0);
        detail = 'The number of shares which the ticket names.';
        break;

      case 'AMOUNT': {
        const amount = leg.sizing.value ?? 0;

        if (price !== undefined && price > 0) {
          const count = toWholeShares(amount / price);
          const basis =
            leg.limitPrice !== undefined
              ? 'the limit price'
              : 'the last price in Ghostfolio';

          quantity = count > 0 ? shares.format(count) : null;
          detail = `${money.format(amount)} at ${money.format(price)} a share (${basis}), rounded down to whole shares. Schwab shows the estimated amount before you place the order.`;
        } else {
          detail = `${money.format(amount)}. Ghostfolio has no price of ${leg.symbol}: divide by the price which Schwab shows and round down to whole shares.`;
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
          ? money.format(leg.limitPrice)
          : null,
      note: leg.note ?? null,
      orderType: leg.orderType === 'LIMIT' ? 'Limit' : 'Market',
      quantity,
      symbol: leg.symbol,
      timing:
        leg.timeInForce === 'GTC' ? 'Good until canceled (GTC)' : 'Day only'
    };
  });
}
