import type {
  PatResearchNoteSummary,
  PatTradeTicket
} from '@ghostfolio/common/pat/research';

export interface PatTicketDialogParams {
  deviceType: string;
  /** The notes of the library, to tell which citations are stale */
  notes: PatResearchNoteSummary[];
  /** True if the notes could not be loaded */
  notesLoadFailed: boolean;
  ticket: PatTradeTicket;
}

export interface PatTicketDialogResult {
  /** Pat asked for the instructions to place the orders at Schwab */
  placeAtSchwab?: boolean;
  /** The ticket as it is now, e.g. after Pat decided */
  ticket: PatTradeTicket;
}
