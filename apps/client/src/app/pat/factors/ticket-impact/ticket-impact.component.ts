/**
 * Fork (prob32/ghostfolio_PSR): the portfolio before and after the orders of
 * a trade ticket, shown in the ticket dialog next to Approve and Reject: the
 * total's tilts as a chart, then the leans, the share of the own money and
 * each guardrail as a table with the change and whether it moves toward the
 * goal.
 */
import type { PatTicketImpact } from '@ghostfolio/common/pat/factors';

import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  OnInit,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';

import { getPatErrorMessage } from '../../research/pat-research.service';
import { GfPatBarChartComponent } from '../bar-chart/bar-chart.component';
import { getImpactBarRows, getImpactRows, PatLegendItem } from '../factors-ui';
import { PatFactorsService } from '../pat-factors.service';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GfPatBarChartComponent, NgxSkeletonLoaderModule],
  selector: 'gf-pat-ticket-impact',
  styleUrl: './ticket-impact.component.scss',
  templateUrl: './ticket-impact.component.html'
})
export class GfPatTicketImpactComponent implements OnInit {
  public readonly ticketKey = input.required<string>();
  /** The revision in the dialog, to flag an impact of another revision */
  public readonly ticketRevision = input.required<number>();

  protected readonly error = signal<string | undefined>(undefined);
  protected readonly impact = signal<PatTicketImpact | undefined>(undefined);
  protected readonly legend: PatLegendItem[] = [
    { label: 'Now', series: 0 },
    { label: 'After the orders', series: 3 }
  ];

  protected readonly barRows = computed(() => {
    const impact = this.impact();

    return impact ? getImpactBarRows(impact) : [];
  });

  protected readonly rows = computed(() => {
    const impact = this.impact();

    return impact ? getImpactRows(impact) : [];
  });

  private readonly destroyRef = inject(DestroyRef);
  private readonly patFactorsService = inject(PatFactorsService);

  public ngOnInit() {
    this.patFactorsService
      .fetchTicketImpact(this.ticketKey())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.error.set(getPatErrorMessage(error));
        },
        next: (impact) => {
          this.impact.set(impact);
        }
      });
  }
}
