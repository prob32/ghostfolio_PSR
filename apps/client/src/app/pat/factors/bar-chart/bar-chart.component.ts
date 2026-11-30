/**
 * Fork (prob32/ghostfolio_PSR): horizontal bars of the Factors tab, one row
 * per item with one or more bars, drawn from a zero line. Each bar carries
 * its value as a label and a tooltip, so nothing depends on color alone.
 */
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input
} from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';

import {
  getBarGeometry,
  getDivergingDomain,
  getShareDomain,
  PatBarRow,
  PatLegendItem
} from '../factors-ui';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatTooltipModule],
  selector: 'gf-pat-bar-chart',
  styleUrl: './bar-chart.component.scss',
  templateUrl: './bar-chart.component.html'
})
export class GfPatBarChartComponent {
  public readonly ariaLabel = input.required<string>();
  /** Fixed domain, e.g. to compare two charts; computed from rows if unset */
  public readonly domain = input<[number, number]>();
  public readonly legend = input<PatLegendItem[]>([]);
  /** diverging: bars to both sides of 0; share: bars from 0 to the right */
  public readonly mode = input<'diverging' | 'share'>('diverging');
  public readonly rows = input.required<PatBarRow[]>();

  protected readonly layout = computed(() => {
    const values = this.rows().flatMap(({ bars }) => {
      return bars.map(({ value }) => {
        return value;
      });
    });

    const domain =
      this.domain() ??
      (this.mode() === 'share'
        ? getShareDomain(values)
        : getDivergingDomain(values));

    const zero = getBarGeometry(0, domain).zero;

    return {
      zero,
      rows: this.rows().map((row) => {
        return {
          ...row,
          bars: row.bars.map((bar) => {
            const { left, width } = getBarGeometry(bar.value, domain);
            const isNegative = bar.value < 0;

            return {
              ...bar,
              left,
              width,
              // The label sits beyond the end of the bar
              labelLeft: isNegative ? null : left + width,
              labelRight: isNegative ? 100 - left : null
            };
          })
        };
      })
    };
  });
}
