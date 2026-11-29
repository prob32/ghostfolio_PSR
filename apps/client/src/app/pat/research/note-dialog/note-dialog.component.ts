/**
 * Fork (prob32/ghostfolio_PSR): one research note of the library, with its
 * body in Markdown, opened like Ghostfolio's other detail dialogs.
 */
import { GfDialogFooterComponent } from '@ghostfolio/ui/dialog-footer';
import { GfDialogHeaderComponent } from '@ghostfolio/ui/dialog-header';

import { DatePipe } from '@angular/common';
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
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef
} from '@angular/material/dialog';
import { RouterModule } from '@angular/router';
import { MarkdownModule } from 'ngx-markdown';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';

import {
  getPatErrorMessage,
  PatResearchService
} from '../pat-research.service';
import { getStatusClass, KIND_LABELS } from '../research-ui';
import { PatNoteDialogParams } from './interfaces';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'd-flex flex-column h-100' },
  imports: [
    DatePipe,
    GfDialogFooterComponent,
    GfDialogHeaderComponent,
    MarkdownModule,
    MatButtonModule,
    MatDialogModule,
    NgxSkeletonLoaderModule,
    RouterModule
  ],
  selector: 'gf-pat-note-dialog',
  styleUrl: './note-dialog.component.scss',
  templateUrl: './note-dialog.component.html'
})
export class GfPatNoteDialogComponent implements OnInit {
  protected readonly body = signal<string | undefined>(undefined);
  protected readonly data = inject<PatNoteDialogParams>(MAT_DIALOG_DATA);
  protected readonly error = signal<string | undefined>(undefined);
  protected readonly getStatusClass = getStatusClass;
  protected readonly kindLabels = KIND_LABELS;

  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogRef =
    inject<MatDialogRef<GfPatNoteDialogComponent>>(MatDialogRef);
  private readonly patResearchService = inject(PatResearchService);

  public ngOnInit() {
    this.loadBody();
  }

  protected loadBody() {
    this.error.set(undefined);

    this.patResearchService
      .fetchNote(this.data.note.key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.error.set(getPatErrorMessage(error));
        },
        next: ({ body }) => {
          this.body.set(body);
        }
      });
  }

  protected onClose() {
    this.dialogRef.close();
  }
}
