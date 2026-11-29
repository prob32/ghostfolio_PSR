/**
 * Fork (prob32/ghostfolio_PSR): step-by-step instructions to place the orders
 * of an approved trade ticket at Schwab, with the share counts worked out
 * from the holdings in Ghostfolio. Nothing here sends an order: Pat places
 * it at Schwab and then marks the ticket as placed.
 */
import { PortfolioPosition } from '@ghostfolio/common/interfaces';
import { GfActivityTypeComponent } from '@ghostfolio/ui/activity-type';
import { GfDialogFooterComponent } from '@ghostfolio/ui/dialog-footer';
import { GfDialogHeaderComponent } from '@ghostfolio/ui/dialog-header';
import { DataService } from '@ghostfolio/ui/services';
import { GfValueComponent } from '@ghostfolio/ui/value';

import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MarkdownModule } from 'ngx-markdown';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';
import { catchError, finalize, forkJoin, map, Observable, of } from 'rxjs';

import {
  getOrderSteps,
  getPositionKey,
  getQuoteKey,
  PatOrderStep,
  PatPositionQuote,
  PatQuote
} from '../order-steps';
import {
  getPatErrorMessage,
  PatResearchService
} from '../pat-research.service';
import {
  PatSchwabOrderDialogParams,
  PatSchwabOrderDialogResult
} from './interfaces';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'd-flex flex-column h-100' },
  imports: [
    GfActivityTypeComponent,
    GfDialogFooterComponent,
    GfDialogHeaderComponent,
    GfValueComponent,
    MarkdownModule,
    MatButtonModule,
    MatCardModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    NgxSkeletonLoaderModule
  ],
  selector: 'gf-pat-schwab-order-dialog',
  styleUrl: './schwab-order-dialog.component.scss',
  templateUrl: './schwab-order-dialog.component.html'
})
export class GfPatSchwabOrderDialogComponent implements OnInit {
  protected readonly data = inject<PatSchwabOrderDialogParams>(MAT_DIALOG_DATA);
  protected readonly error = signal<string | undefined>(undefined);
  protected readonly isSubmitting = signal(false);
  protected readonly placedNote = signal('');
  protected readonly steps = signal<PatOrderStep[] | undefined>(undefined);

  private readonly dataService = inject(DataService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogRef =
    inject<
      MatDialogRef<GfPatSchwabOrderDialogComponent, PatSchwabOrderDialogResult>
    >(MatDialogRef);
  private readonly patResearchService = inject(PatResearchService);

  public ngOnInit() {
    const { legs } = this.data.ticket;

    const accountIds = [
      ...new Set(
        legs.map(({ accountId }) => {
          return accountId;
        })
      )
    ];

    // Accounts whose holdings could not be read, told apart from empty ones
    const accountsWithoutHoldings = new Set<string>();

    const positions$: Observable<[string, PatPositionQuote][]> =
      accountIds.length > 0
        ? forkJoin(
            accountIds.map((accountId) => {
              return this.dataService
                .fetchPortfolioHoldings({
                  filters: [{ id: accountId, type: 'ACCOUNT' }]
                })
                .pipe(
                  map(({ holdings }) => {
                    return (holdings ?? []).map(
                      ({
                        assetProfile,
                        marketPrice,
                        quantity
                      }: PortfolioPosition) => {
                        return [
                          getPositionKey({
                            accountId,
                            dataSource: assetProfile.dataSource,
                            symbol: assetProfile.symbol
                          }),
                          {
                            currency: assetProfile.currency,
                            marketPrice,
                            // The restricted view withholds the quantity
                            quantity:
                              typeof quantity === 'number' ? quantity : null
                          }
                        ] as [string, PatPositionQuote];
                      }
                    );
                  }),
                  catchError(() => {
                    accountsWithoutHoldings.add(accountId);

                    return of([] as [string, PatPositionQuote][]);
                  })
                );
            })
          ).pipe(
            map((lists) => {
              return lists.flat();
            })
          )
        : of([]);

    // The last price of each symbol, for a buy of a fund not held yet
    const uniqueLegs = [
      ...new Map(
        legs.map((leg) => {
          return [getQuoteKey(leg), leg] as const;
        })
      ).values()
    ];

    const quotes$: Observable<[string, PatQuote][]> =
      uniqueLegs.length > 0
        ? forkJoin(
            uniqueLegs.map((leg) => {
              return this.dataService
                .fetchSymbolItem({
                  dataSource: leg.dataSource,
                  symbol: leg.symbol
                })
                .pipe(
                  map(({ currency, marketPrice }) => {
                    return [getQuoteKey(leg), { currency, marketPrice }] as [
                      string,
                      PatQuote
                    ];
                  }),
                  catchError(() => {
                    return of([getQuoteKey(leg), {}] as [string, PatQuote]);
                  })
                );
            })
          )
        : of([]);

    forkJoin([positions$, quotes$])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([positions, quotes]) => {
        this.steps.set(
          getOrderSteps({
            accountsWithoutHoldings,
            legs,
            locale: this.data.locale,
            positions: new Map(positions),
            quotes: new Map(quotes)
          })
        );
      });
  }

  protected onClose() {
    this.dialogRef.close();
  }

  protected onMarkPlaced() {
    this.error.set(undefined);
    this.isSubmitting.set(true);

    this.patResearchService
      .markTicketPlaced({
        key: this.data.ticket.key,
        note: this.placedNote().trim()
      })
      .pipe(
        finalize(() => {
          this.isSubmitting.set(false);
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.error.set(getPatErrorMessage(error));
        },
        next: (ticket) => {
          this.dialogRef.close({ ticket });
        }
      });
  }

  protected onPlacedNoteChange(event: Event) {
    this.placedNote.set((event.target as HTMLTextAreaElement).value);
  }
}
