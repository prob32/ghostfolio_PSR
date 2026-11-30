/**
 * Fork (prob32/ghostfolio_PSR): the Factors tab of the portfolio. It shows
 * how Iron Gate, Pat's own money and the total lean on the Fama-French
 * factors, which holdings drive the leans, where the risk sits and how the
 * guardrails of the strategy framework stand. The API works it out on each
 * load from the live holdings and the fund scores which Claude publishes
 * once a month, so the charts follow every change of the holdings.
 */
import type {
  PatFactorKey,
  PatFactorView
} from '@ghostfolio/common/pat/factors';
import { GfToggleComponent } from '@ghostfolio/ui/toggle';

import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatCardModule } from '@angular/material/card';
import { RouterModule } from '@angular/router';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';

import { PAT_RESEARCH_PATH } from '../pat-portfolio';
import { getPatErrorMessage } from '../research/pat-research.service';
import { GfPatBarChartComponent } from './bar-chart/bar-chart.component';
import {
  BLOCK_SERIES,
  DRIVER_FACTOR_OPTIONS,
  FACTOR_LABELS,
  getBlockLegend,
  getDriverRows,
  getGuardrailRows,
  getLeanRows,
  getLeverText,
  getPushRows,
  getRiskRows,
  getRiskSummary,
  getTiles,
  PatLegendItem
} from './factors-ui';
import { GfPatGuardrailsComponent } from './guardrails/guardrails.component';
import { PatFactorsService } from './pat-factors.service';

type LeanMode = 'LEAN' | 'PUSH';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    GfPatBarChartComponent,
    GfPatGuardrailsComponent,
    GfToggleComponent,
    MatCardModule,
    NgxSkeletonLoaderModule,
    RouterModule
  ],
  selector: 'gf-pat-factors-page',
  styleUrl: './factors-page.component.scss',
  templateUrl: './factors-page.component.html'
})
export class GfPatFactorsPageComponent implements OnInit {
  protected readonly driverFactor = signal<PatFactorKey>('hml');
  protected readonly driverFactorOptions = DRIVER_FACTOR_OPTIONS;
  protected readonly leanMode = signal<LeanMode>('LEAN');
  protected readonly leanModeOptions: { label: string; value: LeanMode }[] = [
    { label: 'Lean of each part', value: 'LEAN' },
    { label: 'What each adds', value: 'PUSH' }
  ];
  protected readonly loadError = signal<string | undefined>(undefined);
  protected readonly researchLink = ['/portfolio', PAT_RESEARCH_PATH];
  protected readonly view = signal<PatFactorView | undefined>(undefined);

  protected readonly driverDescription = computed(() => {
    const factor = this.driverFactor();

    return factor === 'mkt'
      ? 'Each bar is a holding’s weight times its beta above 1, so the bars add up to the total’s beta minus 1.'
      : `Each bar is a holding’s weight times its loading, so the bars add up to the total’s lean. ${FACTOR_LABELS[factor].description}.`;
  });

  protected readonly driverLegend = computed<PatLegendItem[]>(() => {
    return this.view()?.ironGateConfigured
      ? getBlockLegend(['IRON_GATE', 'OWN'])
      : getBlockLegend(['OWN']);
  });

  protected readonly driverRows = computed(() => {
    const view = this.view();

    return view ? getDriverRows({ view, factor: this.driverFactor() }) : [];
  });

  protected readonly guardrailRows = computed(() => {
    const view = this.view();

    return view ? getGuardrailRows(view) : [];
  });

  protected readonly hasExposure = computed(() => {
    return (this.view()?.blocks ?? []).some(({ exposure }) => {
      return exposure !== null;
    });
  });

  protected readonly leanLegend = computed(() => {
    const blocks = (this.view()?.blocks ?? [])
      .filter((block) => {
        return this.leanMode() === 'LEAN'
          ? block.exposure !== null
          : block.push !== null;
      })
      .map(({ block }) => {
        return block;
      });

    return getBlockLegend(blocks);
  });

  protected readonly leanRows = computed(() => {
    const view = this.view();

    if (!view) {
      return [];
    }

    return this.leanMode() === 'LEAN' ? getLeanRows(view) : getPushRows(view);
  });

  protected readonly leverText = computed(() => {
    const view = this.view();

    return view ? getLeverText(view) : null;
  });

  protected readonly riskLegend = computed<PatLegendItem[]>(() => {
    return [
      { label: 'Share of money', series: 0 },
      ...(this.view()?.ironGateConfigured
        ? [
            {
              label: 'Share of risk, Iron Gate',
              series: BLOCK_SERIES.IRON_GATE
            }
          ]
        : []),
      { label: 'Share of risk, your money', series: BLOCK_SERIES.OWN }
    ];
  });

  protected readonly riskRows = computed(() => {
    const view = this.view();

    return view ? getRiskRows({ view }) : [];
  });

  protected readonly riskSummary = computed(() => {
    const view = this.view();

    return view ? getRiskSummary(view) : null;
  });

  protected readonly tiles = computed(() => {
    const view = this.view();

    return view ? getTiles(view) : [];
  });

  private readonly destroyRef = inject(DestroyRef);
  private readonly patFactorsService = inject(PatFactorsService);

  public ngOnInit() {
    this.patFactorsService
      .fetchView()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.loadError.set(getPatErrorMessage(error));
        },
        next: (view) => {
          this.loadError.set(undefined);
          this.view.set(view);
        }
      });
  }

  protected onDriverFactorChange({ value }: { value: PatFactorKey }) {
    this.driverFactor.set(value);
  }

  protected onLeanModeChange({ value }: { value: LeanMode }) {
    this.leanMode.set(value);
  }
}
