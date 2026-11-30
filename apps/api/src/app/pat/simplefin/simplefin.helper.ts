/**
 * Fork (prob32/ghostfolio_PSR): pure helpers of the SimpleFIN connector. They
 * hold no state and do no I/O, hence they are unit tested in isolation.
 */
import { differenceInCalendarDays } from 'date-fns';

import { parseLegs } from '../research/ticket.helper';
import type {
  ClassifiedTransaction,
  DividendPerShare,
  HoldingAdjustment,
  PositionActivity,
  SecurityName,
  SimplefinAccount,
  SimplefinHolding,
  SimplefinTransaction
} from './simplefin.interfaces';

export const QUANTITY_TOLERANCE = 1e-6;

/**
 * Whether an account is synced: it belongs to one of the given organizations,
 * matched case-insensitively against the domain and the name of its
 * organization (an empty list includes every organization), and its name
 * contains none of the excluded words, for example the checking account of a
 * brokerage, whose cash belongs to the budget and not to the portfolio.
 */
export function isAccountIncluded(
  { name, org }: Pick<SimplefinAccount, 'name' | 'org'>,
  {
    excludedAccountNames = [],
    organizations
  }: { excludedAccountNames?: string[]; organizations: string[] }
) {
  const accountName = (name ?? '').toLowerCase();

  const isExcluded = excludedAccountNames.some((excludedAccountName) => {
    return accountName.includes(excludedAccountName.toLowerCase());
  });

  if (isExcluded) {
    return false;
  }

  if (organizations.length === 0) {
    return true;
  }

  const text = [org?.domain, org?.name].filter(Boolean).join(' ').toLowerCase();

  return organizations.some((organization) => {
    return text.includes(organization.toLowerCase());
  });
}

/**
 * Splits a SimpleFIN access URL (https://user:password@host/path) into the
 * base URL without credentials and the value of the Authorization header, so
 * that the credentials never end up in a log line or an error message.
 */
export function parseAccessUrl(accessUrl: string) {
  const url = new URL(accessUrl.trim());

  if (url.protocol !== 'https:') {
    throw new Error('The SimpleFIN access URL must use https');
  }

  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);

  if (!username || !password) {
    throw new Error('The SimpleFIN access URL has no credentials');
  }

  const baseUrl = `${url.protocol}//${url.host}${url.pathname}`.replace(
    /\/+$/,
    ''
  );

  return {
    authorization: `Basic ${Buffer.from(`${username}:${password}`).toString(
      'base64'
    )}`,
    baseUrl
  };
}

const MASKED_TEXT_MAX_LENGTH = 200;

/**
 * Makes a text of SimpleFIN, for example an account name or a notice of the
 * bridge, safe to store: every digit becomes a dot, hence neither an account
 * number nor an amount remains, and the text is cut to a sane length.
 */
export function maskDigits(text?: string | null) {
  return (text ?? '')
    .replace(/\d/g, '•')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MASKED_TEXT_MAX_LENGTH);
}

export function parseNumber(value?: number | string | null) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  const result =
    typeof value === 'number' ? value : Number(value.replace(/[$,\s]/g, ''));

  return Number.isFinite(result) ? result : undefined;
}

/**
 * Converts a broker symbol into the notation of Yahoo Finance, for example
 * BRK/B or BRK.B into BRK-B.
 */
export function normalizeSymbol(symbol?: string) {
  const result = symbol?.trim().toUpperCase().replace(/[./]/g, '-');

  return result || undefined;
}

const TRADE_PATTERN =
  /([\d,]*\.?\d+)\s+(?:shares?\s+(?:of\s+)?)?([A-Z][A-Z0-9./-]{0,9})\s*@\s*\$?([\d,]*\.?\d+)/;

const SYMBOL_IN_PARENTHESES_PATTERN = /\(([A-Z][A-Z0-9./-]{0,9})\)/;

/**
 * Classifies a transaction by the words of its description, memo and payee.
 * The quantity, the symbol and the unit price are only given if the text
 * states them unambiguously, otherwise the caller has to fall back to the
 * holdings.
 */
/** Days from the ex-date of a dividend to its payment, which may be weeks */
export const DIVIDEND_PAYMENT_DELAY_IN_DAYS = 45;

/** Share of the expected amount by which a dividend payment may differ */
const DIVIDEND_AMOUNT_TOLERANCE = 0.05;

/** Share of the market price by which the price of a matched trade may differ */
const TRADE_PRICE_TOLERANCE = 0.15;

/** A shorter name matches the start of another only from this length on */
const SECURITY_NAME_PREFIX_MINIMUM_LENGTH = 12;

/**
 * Uppercase, without dots and apostrophes (U.S. becomes US, INT'L becomes
 * INTL) and with every other run of punctuation and space as one space
 */
export function normalizeSecurityName(name?: string) {
  const normalized = (name ?? '')
    .toUpperCase()
    .replace(/[.'’]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

  return normalized.length >= 3 ? normalized : undefined;
}

export function getSecurityNames(holdings: SimplefinHolding[] = []) {
  const securityNames: SecurityName[] = [];

  for (const holding of holdings) {
    const name = normalizeSecurityName(holding.description);
    const symbol = normalizeSymbol(holding.symbol);

    if (name && symbol) {
      securityNames.push({ name, symbol });
    }
  }

  return securityNames;
}

/**
 * Schwab sends the name of the security as the payee, without the symbol: it
 * gives the one symbol whose name matches. Since a name may be cut short, a
 * long enough name which begins the other matches too. A text which matches
 * the names of two symbols gives none.
 */
export function findSymbolBySecurityName({
  securityNames,
  texts
}: {
  securityNames: SecurityName[];
  texts: (string | undefined)[];
}) {
  for (const text of texts) {
    const match = matchSecurityName({ securityNames, text });

    if (match !== undefined) {
      return match?.symbol;
    }
  }

  return undefined;
}

/**
 * The names of the held securities and of former ones, without a former
 * name which matches a held one: it would leave a transaction which names
 * the held security without a symbol
 */
export function mergeSecurityNames({
  formerNames,
  heldNames
}: {
  formerNames: SecurityName[];
  heldNames: SecurityName[];
}) {
  return [
    ...heldNames,
    ...formerNames.filter(({ name }) => {
      return !heldNames.some((heldName) => {
        return Boolean(
          matchSecurityName({ securityNames: [heldName], text: name })
        );
      });
    })
  ];
}

/**
 * The symbol whose name a text matches, with the words of the text after the
 * name; null if the text matches the names of two symbols
 */
function matchSecurityName({
  securityNames,
  text
}: {
  securityNames: SecurityName[];
  text?: string;
}) {
  const normalizedText = normalizeSecurityName(text);

  if (!normalizedText) {
    return undefined;
  }

  let match: { rest: string; symbol: string };

  for (const { name, symbol } of securityNames) {
    const [shorter, longer] =
      name.length <= normalizedText.length
        ? [name, normalizedText]
        : [normalizedText, name];

    if (
      shorter !== longer &&
      (shorter.length < SECURITY_NAME_PREFIX_MINIMUM_LENGTH ||
        !longer.startsWith(shorter))
    ) {
      continue;
    }

    if (match && match.symbol !== symbol) {
      return null;
    }

    match = {
      symbol,
      rest:
        longer === normalizedText
          ? normalizedText.slice(shorter.length).trim()
          : ''
    };
  }

  return match;
}

/**
 * Whether a credit is the payment of a dividend: the market data has a
 * dividend of the symbol with an ex-date shortly before, and the amount is
 * the dividend per share times one of the share counts
 */
export function isDividendPayment({
  activities,
  amount,
  dividends,
  postedAt,
  quantities
}: {
  /** BUY and SELL activities of the symbol, for the shares on the ex-date */
  activities: PositionActivity[];
  amount: number;
  dividends: DividendPerShare[];
  postedAt: Date;
  quantities: number[];
}) {
  if (!(amount > 0)) {
    return false;
  }

  return dividends.some(({ date, dividendPerShare }) => {
    const days = differenceInCalendarDays(postedAt, date);

    if (days < 0 || days > DIVIDEND_PAYMENT_DELAY_IN_DAYS) {
      return false;
    }

    return [
      ...quantities,
      getQuantityOnExDate({ activities, exDate: date })
    ].some((quantity) => {
      const expected = dividendPerShare * quantity;

      return (
        quantity > QUANTITY_TOLERANCE &&
        expected > 0 &&
        Math.abs(amount - expected) <= DIVIDEND_AMOUNT_TOLERANCE * expected
      );
    });
  });
}

/**
 * Shares which a dividend with this ex-date pays: those held at the start of
 * the day, i.e. of the activities of the days before. A sale on the ex-date
 * keeps the dividend, a purchase on it does not get it.
 */
export function getQuantityOnExDate({
  activities,
  exDate
}: {
  activities: PositionActivity[];
  exDate: Date;
}) {
  return activities
    .filter(({ date }) => {
      return differenceInCalendarDays(exDate, date) > 0;
    })
    .reduce((quantity, activity) => {
      return quantity + getSignedQuantity(activity);
    }, 0);
}

/**
 * Symbols with a sale up to DIVIDEND_PAYMENT_DELAY_IN_DAYS before the date: a
 * dividend of shares sold on or after the ex-date is paid after the sale
 */
export function getRecentlySoldSymbols({
  activities,
  date
}: {
  activities: PositionActivity[];
  date: Date;
}) {
  return new Set(
    activities
      .filter((activity) => {
        return (
          activity.type === 'SELL' &&
          differenceInCalendarDays(date, activity.date) <=
            DIVIDEND_PAYMENT_DELAY_IN_DAYS
        );
      })
      .map(({ symbol }) => {
        return symbol;
      })
  );
}

/** Share count per symbol from the BUY and SELL activities */
export function getQuantities(activities: PositionActivity[]) {
  const quantities: Record<string, number> = {};

  for (const activity of activities) {
    quantities[activity.symbol] =
      (quantities[activity.symbol] ?? 0) + getSignedQuantity(activity);
  }

  return quantities;
}

/** The change of the share count by an activity */
function getSignedQuantity({ quantity, type }: PositionActivity) {
  return type === 'BUY' ? quantity : -quantity;
}

/**
 * The unit price of a trade which only gives its amount, if it is close
 * enough to the market price to belong to the change of the share count
 */
export function getImpliedUnitPrice({
  amount,
  quantity,
  referencePrice
}: {
  amount: number;
  quantity: number;
  referencePrice?: number;
}) {
  if (!(quantity > QUANTITY_TOLERANCE) || !(referencePrice > 0)) {
    return undefined;
  }

  const unitPrice = Math.abs(amount) / quantity;

  return Math.abs(unitPrice - referencePrice) <=
    TRADE_PRICE_TOLERANCE * referencePrice
    ? unitPrice
    : undefined;
}

export function classifyTransaction(
  transaction: Pick<
    SimplefinTransaction,
    'amount' | 'description' | 'memo' | 'payee'
  >,
  securityNames: SecurityName[] = []
): ClassifiedTransaction {
  // A field which is the name of a held security names the symbol, and the
  // words of the name (as in SCHWAB US DIVIDEND EQUITY) say nothing of the
  // type: only the words after the name do
  const securitySymbol = findSymbolBySecurityName({
    securityNames,
    texts: [transaction.payee, transaction.description]
  });

  const text = [transaction.description, transaction.memo, transaction.payee]
    .map((field) => {
      if (!securitySymbol) {
        return field;
      }

      const match = matchSecurityName({ securityNames, text: field });

      return match?.symbol === securitySymbol ? match.rest : field;
    })
    .filter(Boolean)
    .join(' ');

  const amount = parseNumber(transaction.amount);
  const isIncome = /dividend|\bdiv\b|cap(ital)? ?gain/i.test(text);

  let type: ClassifiedTransaction['type'] = 'OTHER';

  if (/\bsplit\b/i.test(text)) {
    type = 'SPLIT';
  } else if (/reinvest/i.test(text)) {
    // A reinvested dividend comes as two transactions: the dividend credits
    // the cash (positive amount) and the reinvestment buys shares with it
    type = isIncome && amount > 0 ? 'DIVIDEND' : 'REINVEST';
  } else if (isIncome) {
    type = 'DIVIDEND';
  } else if (/interest|\bint\b/i.test(text)) {
    type = 'INTEREST';
  } else if (/\b(bought|buy|purchased?)\b/i.test(text)) {
    type = 'BUY';
  } else if (/\b(sold|sell|sale)\b/i.test(text)) {
    type = 'SELL';
  } else if (/\bfee\b|commission/i.test(text)) {
    type = 'FEE';
  } else if (
    /transfer|journal|moneylink|\bach\b|deposit|withdraw|wire/i.test(text)
  ) {
    type = 'TRANSFER';
  }

  const tradeMatch = TRADE_PATTERN.exec(text);

  if (tradeMatch) {
    return {
      type,
      quantity: parseNumber(tradeMatch[1]),
      symbol: normalizeSymbol(tradeMatch[2]),
      unitPrice: parseNumber(tradeMatch[3])
    };
  }

  const symbolMatch = SYMBOL_IN_PARENTHESES_PATTERN.exec(text);

  if (symbolMatch) {
    return { type, symbol: normalizeSymbol(symbolMatch[1]) };
  }

  if (!securitySymbol) {
    return { type, symbol: undefined };
  }

  // Without a word of the type, as Schwab sends it, only the sign says
  // whether money came from the security or went to it
  if (type === 'OTHER' && amount !== undefined && amount !== 0) {
    return {
      symbol: securitySymbol,
      type: amount > 0 ? 'SECURITY_CREDIT' : 'SECURITY_DEBIT'
    };
  }

  return { type, symbol: securitySymbol };
}

export interface AggregatedHolding {
  costBasis?: number;
  marketValue?: number;
  shares: number;
  symbol: string;
}

/**
 * Sums the lots of the same symbol. Holdings without a symbol or without a
 * share count are returned separately, since they cannot be reconciled.
 */
export function aggregateHoldings(holdings: SimplefinHolding[] = []) {
  const bySymbol = new Map<string, AggregatedHolding>();
  const unusable: SimplefinHolding[] = [];
  const unusableSymbols = new Set<string>();

  for (const holding of holdings) {
    if (!isUsableHolding(holding)) {
      unusable.push(holding);

      const unusableSymbol = normalizeSymbol(holding.symbol);

      if (unusableSymbol) {
        unusableSymbols.add(unusableSymbol);
      }

      continue;
    }

    const symbol = normalizeSymbol(holding.symbol);
    const shares = parseNumber(holding.shares);

    const costBasis = parseNumber(holding.cost_basis);
    const marketValue = parseNumber(holding.market_value);
    const existing = bySymbol.get(symbol);

    bySymbol.set(symbol, {
      symbol,
      costBasis: addOptional(existing?.costBasis, costBasis, !existing),
      marketValue: addOptional(existing?.marketValue, marketValue, !existing),
      shares: (existing?.shares ?? 0) + shares
    });
  }

  for (const symbol of unusableSymbols) {
    bySymbol.delete(symbol);
  }

  return { holdings: [...bySymbol.values()], unusable, unusableSymbols };
}

function addOptional(
  a: number | undefined,
  b: number | undefined,
  first: boolean
) {
  if (first) {
    return b;
  }

  // A sum with a missing part would be wrong, hence it becomes unknown
  return a === undefined || b === undefined ? undefined : a + b;
}

/**
 * Cash of an account: the balance minus the market value of its holdings. An
 * account without holdings is all cash. A holding without a symbol or a share
 * count, which cannot become a position, stays in the cash, so that its value
 * does not vanish from the portfolio.
 */
export function getCashBalance(
  account: Pick<SimplefinAccount, 'balance' | 'holdings'>
) {
  const balance = parseNumber(account.balance);

  if (balance === undefined) {
    return undefined;
  }

  let marketValue = 0;

  for (const holding of account.holdings ?? []) {
    if (!isUsableHolding(holding)) {
      continue;
    }

    const value = parseNumber(holding.market_value);

    if (value === undefined) {
      return undefined;
    }

    marketValue += value;
  }

  return roundCurrency(balance - marketValue);
}

function isUsableHolding(holding: SimplefinHolding) {
  return (
    normalizeSymbol(holding.symbol) !== undefined &&
    parseNumber(holding.shares) !== undefined
  );
}

export function roundCurrency(value: number) {
  return Math.round(value * 100) / 100;
}

/**
 * Compares the share count per symbol which SimpleFIN reports with the share
 * count which Ghostfolio derives from its activities and gives the BUY and
 * SELL activities that make them equal. A symbol which Ghostfolio holds but
 * SimpleFIN does not list is sold in full, without a unit price: the caller
 * prices it with a quote.
 */
export function getHoldingAdjustments({
  currentQuantities,
  holdings,
  ignoredSymbols = new Set()
}: {
  currentQuantities: Record<string, number>;
  holdings: AggregatedHolding[];
  /** Symbols which are reported, but whose share count is unknown */
  ignoredSymbols?: Set<string>;
}): HoldingAdjustment[] {
  const adjustments: HoldingAdjustment[] = [];
  const reportedSymbols = new Set<string>(ignoredSymbols);

  for (const { costBasis, marketValue, shares, symbol } of holdings) {
    reportedSymbols.add(symbol);

    const currentQuantity = currentQuantities[symbol] ?? 0;
    const delta = shares - currentQuantity;

    if (Math.abs(delta) <= QUANTITY_TOLERANCE) {
      continue;
    }

    const marketPrice =
      marketValue !== undefined && shares > 0
        ? marketValue / shares
        : undefined;

    // The first position of a symbol uses the cost basis, so that the
    // performance starts from what was paid instead of from today's price
    const unitPrice =
      delta > 0 &&
      currentQuantity <= QUANTITY_TOLERANCE &&
      costBasis !== undefined &&
      costBasis > 0 &&
      shares > 0
        ? costBasis / shares
        : marketPrice;

    adjustments.push({
      currentQuantity,
      symbol,
      quantity: Math.abs(delta),
      targetQuantity: shares,
      type: delta > 0 ? 'BUY' : 'SELL',
      unitPrice
    });
  }

  for (const [symbol, currentQuantity] of Object.entries(currentQuantities)) {
    if (reportedSymbols.has(symbol) || currentQuantity <= QUANTITY_TOLERANCE) {
      continue;
    }

    adjustments.push({
      currentQuantity,
      symbol,
      quantity: currentQuantity,
      targetQuantity: 0,
      type: 'SELL'
    });
  }

  return adjustments.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/** An adjustment which sells every share of its symbol */
export function isFullSale({
  targetQuantity,
  type
}: Pick<HoldingAdjustment, 'targetQuantity' | 'type'>) {
  return type === 'SELL' && targetQuantity <= QUANTITY_TOLERANCE;
}

/**
 * Guards against a sync which would empty the portfolio because SimpleFIN
 * returned an incomplete set of holdings for a day: most (more than half) of
 * the held symbols sold in full is treated as bad data, not as trades.
 *
 * A symbol which a placed trade ticket sells in full (ticketSaleSymbols) is a
 * trade Pat made, so it counts neither as held nor as sold: the test then
 * asks whether most of the other held symbols vanished, and also flags the
 * only other symbol vanishing.
 */
export function isSuspiciousLiquidation({
  adjustments,
  currentQuantities,
  ticketSaleSymbols = new Set()
}: {
  adjustments: HoldingAdjustment[];
  currentQuantities: Record<string, number>;
  ticketSaleSymbols?: ReadonlySet<string>;
}) {
  const heldSymbols = Object.keys(currentQuantities).filter((symbol) => {
    return currentQuantities[symbol] > QUANTITY_TOLERANCE;
  });

  if (heldSymbols.length < 2) {
    return false;
  }

  const heldSymbolsWithoutTicket = heldSymbols.filter((symbol) => {
    return !ticketSaleSymbols.has(symbol);
  });

  if (heldSymbolsWithoutTicket.length === 0) {
    return false;
  }

  const fullSales = adjustments.filter((adjustment) => {
    return isFullSale(adjustment) && !ticketSaleSymbols.has(adjustment.symbol);
  });

  return fullSales.length / heldSymbolsWithoutTicket.length > 0.5;
}

/**
 * Gives the symbols which a trade ticket sells in full in the account: the
 * SELL legs of ALL shares (or a FRACTION of 1) of the YAHOO data source, the
 * only one the sync books, of the tickets which Pat placed on or after
 * notBefore. An approved ticket does not count, as its orders may not be in
 * yet: Pat marks a ticket as placed once they are.
 */
export function getTicketSaleSymbols({
  accountId,
  notBefore,
  tickets
}: {
  accountId: string;
  notBefore: Date;
  tickets: {
    legs: unknown;
    placedAt: Date | null;
    status: string;
  }[];
}) {
  const symbols = new Set<string>();

  for (const { legs, placedAt, status } of tickets) {
    if (status !== 'PLACED' || !placedAt || placedAt < notBefore) {
      continue;
    }

    for (const {
      accountId: legAccountId,
      action,
      dataSource,
      sizing,
      symbol
    } of parseLegs(legs)) {
      const isAllShares =
        sizing.type === 'ALL' ||
        (sizing.type === 'FRACTION' && sizing.value >= 1);

      if (
        legAccountId === accountId &&
        action === 'SELL' &&
        dataSource === 'YAHOO' &&
        isAllShares
      ) {
        symbols.add(symbol);
      }
    }
  }

  return symbols;
}

/**
 * A stock split changes the share count without money changing hands. A
 * forward split becomes a BUY at a unit price of 0, which keeps the amount
 * invested and lowers the average price per share. A reverse split cannot be
 * booked without a made-up loss, and a split whose symbol is unknown cannot
 * be assigned, hence both are left for a review: a split without a symbol
 * holds back every adjustment of the account.
 */
export function applySplits({
  adjustments,
  splitSymbols
}: {
  adjustments: HoldingAdjustment[];
  splitSymbols: (string | null | undefined)[];
}) {
  if (splitSymbols.length === 0) {
    return { adjustments, splitsNeedingReview: 0 };
  }

  if (splitSymbols.some((symbol) => !symbol)) {
    return { adjustments: [], splitsNeedingReview: splitSymbols.length };
  }

  const result: HoldingAdjustment[] = [];
  let splitsNeedingReview = 0;

  for (const adjustment of adjustments) {
    if (!splitSymbols.includes(adjustment.symbol)) {
      result.push(adjustment);
    } else if (
      adjustment.type === 'BUY' &&
      adjustment.currentQuantity > QUANTITY_TOLERANCE
    ) {
      result.push({ ...adjustment, isSplit: true, unitPrice: 0 });
    } else {
      splitsNeedingReview++;
    }
  }

  return { adjustments: result, splitsNeedingReview };
}
