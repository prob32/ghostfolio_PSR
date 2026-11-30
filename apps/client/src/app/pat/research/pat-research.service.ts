/**
 * Fork (prob32/ghostfolio_PSR): client of the research notes and of the trade
 * tickets under /api/v1/pat.
 */
import type {
  PatResearchListResponse,
  PatResearchNote,
  PatTradeTicket,
  PatTradeTicketsResponse
} from '@ghostfolio/common/pat/research';

import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

/** Gives the message of an error of the API, e.g. the rules a ticket breaks */
export function getPatErrorMessage(error: HttpErrorResponse) {
  const message = (error?.error as { message?: unknown } | null)?.message;

  if (Array.isArray(message)) {
    return message.join('; ');
  }

  return typeof message === 'string'
    ? message
    : (error?.message ?? 'Something went wrong');
}

@Injectable({ providedIn: 'root' })
export class PatResearchService {
  private readonly http = inject(HttpClient);

  public fetchNotes() {
    return this.http.get<PatResearchListResponse>('/api/v1/pat/research');
  }

  public fetchNote(key: string) {
    return this.http.get<PatResearchNote>(
      `/api/v1/pat/research/${encodeURIComponent(key)}`
    );
  }

  public fetchTickets() {
    return this.http.get<PatTradeTicketsResponse>('/api/v1/pat/tickets');
  }

  /** Approves or rejects the revision of the ticket which Pat read */
  public decideTicket({
    decision,
    note,
    ticket
  }: {
    decision: 'APPROVED' | 'REJECTED';
    note?: string;
    ticket: PatTradeTicket;
  }) {
    return this.http.post<PatTradeTicket>(
      `/api/v1/pat/tickets/${encodeURIComponent(ticket.key)}/decision`,
      { decision, note, sha256: ticket.sha256 }
    );
  }

  public markTicketPlaced({ key, note }: { key: string; note?: string }) {
    return this.http.post<PatTradeTicket>(
      `/api/v1/pat/tickets/${encodeURIComponent(key)}/placed`,
      { note }
    );
  }
}
