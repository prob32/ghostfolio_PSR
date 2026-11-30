/**
 * Fork (prob32/ghostfolio_PSR): client of the Factors tab under
 * /api/v1/pat/factors.
 */
import type {
  PatFactorView,
  PatTicketImpact
} from '@ghostfolio/common/pat/factors';

import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class PatFactorsService {
  private readonly http = inject(HttpClient);

  /** The leans, risk and guardrails of the live holdings */
  public fetchView() {
    return this.http.get<PatFactorView>('/api/v1/pat/factors');
  }

  /** The same view before and after the orders of a ticket */
  public fetchTicketImpact(key: string) {
    return this.http.get<PatTicketImpact>(
      `/api/v1/pat/factors/tickets/${encodeURIComponent(key)}`
    );
  }
}
