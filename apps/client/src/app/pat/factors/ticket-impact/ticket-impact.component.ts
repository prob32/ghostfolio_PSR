/**
 * Fork (prob32/ghostfolio_PSR): the portfolio before and after the orders of
 * a trade ticket, shown in the ticket dialog next to Approve and Reject: the
 * total's tilts as a chart, then each guardrail, the beta, the leans and the
 * share of the own money as a table with the change and, for a guardrail,
 * whether it moves the way the framework wants.
 */
import type { PatTicketImpact } from '@ghostfolio/common/pat/factors';

import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';
import { catchError, EMPTY, switchMap, tap } from 'rxjs';

import { getPatErrorMessage } from '../../research/pat-research.service';
import { GfPatBarChartComponent } from '../bar-chart/bar-chart.component';
import {
  getImpactBarRows,
  getImpactNotices,
  getImpactRows,
  IMPACT_SERIES,
  PatLegendItem
} from '../factors-ui';
import { PatFactorsService } from '../pat-factors.service';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GfPatBarChartComponent, NgxSkeletonLoaderModule],
  selector: 'gf-pat-ticket-impact',
  styleUrl: './ticket-impact.component.scss',
  templateUrl: './ticket-impact.component.html'
})
export class GfPatTicketImpactComponent {
  public readonly ticketKey = input.required<string>();
  /** The revision in the dialog, to flag an impact of another revision */
  public readonly ticketRevision = input.required<number>();

  protected readonly error = signal<string | undefined>(undefined);
  protected readonly impact = signal<PatTicketImpact | undefined>(undefined);
  protected readonly legend: PatLegendItem[] = [
    { label: 'Now', series: IMPACT_SERIES.NOW },
    { label: 'After the orders', series: IMPACT_SERIES.AFTER }
  ];

  protected readonly barRows = computed(() => {
    const impact = this.impact();

    return impact ? getImpactBarRows(impact) : [];
  });

  protected readonly notices = computed(() => {
    const impact = this.impact();

    return impact ? getImpactNotices(impact) : [];
  });

  protected readonly rows = computed(() => {
    const impact = this.impact();

    return impact ? getImpactRows(impact) : [];
  });

  private readonly patFactorsService = inject(PatFactorsService);

  public constructor() {
    // Works the impact out again when the dialog shows another ticket or
    // revision; switchMap drops the answer of the one before
    toObservable(
      computed(() => {
        return { key: this.ticketKey(), revision: this.ticketRevision() };
      })
    )
      .pipe(
        tap(() => {
          this.error.set(undefined);
          this.impact.set(undefined);
        }),
        switchMap(({ key }) => {
          return this.patFactorsService.fetchTicketImpact(key).pipe(
            catchError((error: HttpErrorResponse) => {
              this.error.set(getPatErrorMessage(error));

              return EMPTY;
            })
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe((impact) => {
        this.impact.set(impact);
      });
  }
}
