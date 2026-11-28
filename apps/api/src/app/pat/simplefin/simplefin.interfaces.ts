/**
 * Fork (prob32/ghostfolio_PSR): types of the SimpleFIN protocol
 * (https://www.simplefin.org/protocol.html) as returned by SimpleFIN Bridge.
 * Every field which the protocol marks as optional is optional here as well.
 */
export interface SimplefinOrganization {
  domain?: string;
  id?: string;
  name?: string;
  'sfin-url'?: string;
}

export interface SimplefinTransaction {
  amount: string;
  description?: string;
  id: string;
  memo?: string;
  payee?: string;
  pending?: boolean;
  posted: number;
  transacted_at?: number;
}

export interface SimplefinHolding {
  cost_basis?: string;
  created?: number;
  currency?: string;
  description?: string;
  id?: string;
  market_value?: string;
  purchase_price?: string;
  shares?: string;
  symbol?: string;
}

export interface SimplefinAccount {
  'available-balance'?: string;
  balance: string;
  'balance-date': number;
  currency: string;
  holdings?: SimplefinHolding[];
  id: string;
  name: string;
  org: SimplefinOrganization;
  transactions?: SimplefinTransaction[];
}

export interface SimplefinAccountSet {
  accounts: SimplefinAccount[];
  errors?: string[];
}

export type PatSimplefinTransactionType =
  | 'BUY'
  | 'DIVIDEND'
  | 'FEE'
  | 'INTEREST'
  | 'OTHER'
  | 'REINVEST'
  | 'SELL'
  | 'SPLIT'
  | 'TRANSFER';

export interface ClassifiedTransaction {
  quantity?: number;
  symbol?: string;
  type: PatSimplefinTransactionType;
  unitPrice?: number;
}

export interface HoldingAdjustment {
  /** Quantity which Ghostfolio has before the adjustment */
  currentQuantity: number;
  /** Shares of a forward stock split, booked as a BUY at a unit price of 0 */
  isSplit?: boolean;
  quantity: number;
  symbol: string;
  /** Quantity which SimpleFIN reports */
  targetQuantity: number;
  type: 'BUY' | 'SELL';
  unitPrice?: number;
}
