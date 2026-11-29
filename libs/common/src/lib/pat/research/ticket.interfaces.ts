/**
 * Fork (prob32/ghostfolio_PSR): trade tickets of the Research tab, as the API
 * gives them to the client.
 */
import { DataSource } from '@ghostfolio/prisma/enums';

import {
  PAT_TICKET_ACTIONS,
  PAT_TICKET_ORDER_TYPES,
  PAT_TICKET_SIZING_TYPES,
  PAT_TICKET_STATUSES,
  PAT_TICKET_TIMES_IN_FORCE
} from './ticket.constants';

export type PatTicketAction = (typeof PAT_TICKET_ACTIONS)[number];

export type PatTicketOrderType = (typeof PAT_TICKET_ORDER_TYPES)[number];

export type PatTicketSizingType = (typeof PAT_TICKET_SIZING_TYPES)[number];

export type PatTicketStatus = (typeof PAT_TICKET_STATUSES)[number];

export type PatTicketTimeInForce = (typeof PAT_TICKET_TIMES_IN_FORCE)[number];

export interface PatTicketSizing {
  type: PatTicketSizingType;
  /** Absent for ALL */
  value?: number;
}

export interface PatTicketLeg {
  accountId: string;
  action: PatTicketAction;
  dataSource: DataSource;
  /** Only for LIMIT */
  limitPrice?: number;
  note?: string;
  orderType: PatTicketOrderType;
  sizing: PatTicketSizing;
  symbol: string;
  timeInForce: PatTicketTimeInForce;
}

export interface PatTicketLegWithAccount extends PatTicketLeg {
  /** Currency of the account in Ghostfolio, in which AMOUNT is given */
  accountCurrency: string | null;
  /** Name of the account in Ghostfolio, null if it no longer exists */
  accountName: string | null;
}

/**
 * A source of the reasoning: a research note of the library (noteKey), a
 * link (url), or both
 */
export interface PatTicketCitation {
  label: string;
  noteKey?: string;
  /**
   * Revision and hash of the cited note when the ticket was published, set
   * by the API. A decision fails if the note changed since.
   */
  noteRevision?: number;
  noteSha256?: string;
  url?: string;
}

export interface PatTradeTicket {
  citations: PatTicketCitation[];
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  /** Markdown: timing, order of the legs, wash sales, lots */
  executionNotes: string;
  key: string;
  legs: PatTicketLegWithAccount[];
  placedAt: string | null;
  placedNote: string | null;
  /** Markdown: the strategy reasoning */
  reasoning: string;
  revision: number;
  /** Hash of the content, which a decision has to name */
  sha256: string;
  status: PatTicketStatus;
  summary: string;
  title: string;
  updatedAt: string;
  withdrawnAt: string | null;
  withdrawnNote: string | null;
}

export interface PatTradeTicketsResponse {
  tickets: PatTradeTicket[];
}

export interface PatTradeTicketUpsertResponse {
  changed: boolean;
  created: boolean;
  key: string;
  revision: number;
  sha256: string;
  status: PatTicketStatus;
}
