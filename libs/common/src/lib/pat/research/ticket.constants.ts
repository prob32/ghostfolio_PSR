/**
 * Fork (prob32/ghostfolio_PSR): values and limits of the trade tickets of the
 * Research tab, shared by the API and the client.
 */

export const PAT_TICKET_ACTIONS = ['SELL', 'BUY'] as const;

/** Type and time in force of the order which the broker gets */
export const PAT_TICKET_ORDER_TYPES = ['LIMIT', 'MARKET'] as const;
export const PAT_TICKET_TIMES_IN_FORCE = ['DAY', 'GTC'] as const;

/**
 * Size of a leg:
 * - ALL: every share of the position in the account (SELL only)
 * - FRACTION: a share of the position, more than 0 and at most 1 (SELL only)
 * - SHARES: a number of shares
 * - AMOUNT: an amount of money in the currency of the account
 */
export const PAT_TICKET_SIZING_TYPES = [
  'ALL',
  'FRACTION',
  'SHARES',
  'AMOUNT'
] as const;

/**
 * Statuses of a ticket. Claude publishes a ticket as PROPOSED and can change
 * or withdraw it while it is PROPOSED. Only Pat moves it to APPROVED or
 * REJECTED, and an APPROVED one to PLACED, in the app.
 */
export const PAT_TICKET_STATUSES = [
  'PROPOSED',
  'APPROVED',
  'PLACED',
  'REJECTED',
  'WITHDRAWN'
] as const;

export const PAT_TICKET_CITATIONS_MAXIMUM_COUNT = 30;
export const PAT_TICKET_EXECUTION_NOTES_MAXIMUM_LENGTH = 20000;
export const PAT_TICKET_LEGS_MAXIMUM_COUNT = 10;
export const PAT_TICKET_NOTE_MAXIMUM_LENGTH = 2000;
export const PAT_TICKET_REASONING_MAXIMUM_LENGTH = 100000;
