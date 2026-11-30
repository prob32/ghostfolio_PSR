/**
 * Fork (prob32/ghostfolio_PSR): one trade ticket of the Research tab, with
 * its orders, how they move the portfolio, its reasoning and sources. Pat
 * approves or rejects a proposed ticket here; an approved one leads to the
 * instructions for Schwab.
 */
import type {
  PatTicketCitation,
  PatTradeTicket
} from '@ghostfolio/common/pat/research';
import { GfActivityTypeComponent } from '@ghostfolio/ui/activity-type';
import { GfDialogFooterComponent } from '@ghostfolio/ui/dialog-footer';
import { GfDialogHeaderComponent } from '@ghostfolio/ui/dialog-header';

import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatTableModule } from '@angular/material/table';
import { RouterModule } from '@angular/router';
import { MarkdownModule } from 'ngx-markdown';
import { finalize } from 'rxjs';

import { GfPatTicketImpactComponent } from '../../factors/ticket-impact/ticket-impact.component';
import { PatNoteDialogParams } from '../note-dialog/interfaces';
import { GfPatNoteDialogComponent } from '../note-dialog/note-dialog.component';
import {
  getPatErrorMessage,
  PatResearchService
} from '../pat-research.service';
import {
  getCitationChange,
  getDialogSize,
  getLegSize,
  getStatusClass
} from '../research-ui';
import { PatTicketDialogParams, PatTicketDialogResult } from './interfaces';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'd-flex flex-column h-100' },
  imports: [
    DatePipe,
    GfActivityTypeComponent,
    GfDialogFooterComponent,
    GfDialogHeaderComponent,
    GfPatTicketImpactComponent,
    MarkdownModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatTableModule,
    RouterModule
  ],
  selector: 'gf-pat-ticket-dialog',
  styleUrl: './ticket-dialog.component.scss',
  templateUrl: './ticket-dialog.component.html'
})
export class GfPatTicketDialogComponent {
  protected readonly data = inject<PatTicketDialogParams>(MAT_DIALOG_DATA);
  protected readonly decisionNote = signal('');
  protected readonly displayedColumns = [
    'action',
    'symbol',
    'account',
    'size',
    'order'
  ];
  protected readonly error = signal<string | undefined>(undefined);
  protected readonly getLegSize = getLegSize;
  protected readonly getStatusClass = getStatusClass;
  protected readonly isSubmitting = signal(false);
  protected readonly ticket = signal<PatTradeTicket>(this.data.ticket);

  protected readonly hasStaleCitation = computed(() => {
    return this.ticket().citations.some((citation) => {
      return this.getCitationChange(citation) !== undefined;
    });
  });

  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private readonly dialogRef =
    inject<MatDialogRef<GfPatTicketDialogComponent, PatTicketDialogResult>>(
      MatDialogRef
    );
  private readonly notesByKey = new Map(
    this.data.notes.map((note) => {
      return [note.key, note];
    })
  );
  private readonly patResearchService = inject(PatResearchService);

  protected getCitationChange(citation: PatTicketCitation) {
    return getCitationChange({
      canCheck: !this.data.notesLoadFailed,
      citation,
      notesByKey: this.notesByKey
    });
  }

  protected onClose() {
    this.dialogRef.close({ ticket: this.ticket() });
  }

  protected onDecide(decision: 'APPROVED' | 'REJECTED') {
    this.error.set(undefined);
    this.isSubmitting.set(true);

    this.patResearchService
      .decideTicket({
        decision,
        note: this.decisionNote().trim(),
        ticket: this.ticket()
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
          this.ticket.set(ticket);
        }
      });
  }

  protected onDecisionNoteChange(event: Event) {
    this.decisionNote.set((event.target as HTMLTextAreaElement).value);
  }

  protected onOpenCitedNote(noteKey: string) {
    const note = this.notesByKey.get(noteKey);

    if (!note) {
      return;
    }

    this.dialog.open<GfPatNoteDialogComponent, PatNoteDialogParams>(
      GfPatNoteDialogComponent,
      {
        ...getDialogSize(this.data.deviceType),
        data: { deviceType: this.data.deviceType, note }
      }
    );
  }

  protected onPlaceAtSchwab() {
    this.dialogRef.close({ placeAtSchwab: true, ticket: this.ticket() });
  }
}
