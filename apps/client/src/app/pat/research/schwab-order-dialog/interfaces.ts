import type { PatTradeTicket } from '@ghostfolio/common/pat/research';

export interface PatSchwabOrderDialogParams {
  baseCurrency?: string;
  deviceType: string;
  locale?: string;
  ticket: PatTradeTicket;
}

export interface PatSchwabOrderDialogResult {
  /** The ticket after Pat marked it as placed */
  ticket?: PatTradeTicket;
}
