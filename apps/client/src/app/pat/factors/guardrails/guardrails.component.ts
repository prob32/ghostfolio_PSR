/**
 * Fork (prob32/ghostfolio_PSR): the guardrails of the strategy framework, each
 * as a bullet: the value as a bar, the target as a tick, and the baseline (the
 * value when the framework set the guardrail) as a hollow mark.
 */
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';

import { PatGuardrailRow } from '../factors-ui';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatTooltipModule],
  selector: 'gf-pat-guardrails',
  styleUrl: './guardrails.component.scss',
  templateUrl: './guardrails.component.html'
})
export class GfPatGuardrailsComponent {
  public readonly rows = input.required<PatGuardrailRow[]>();
}
