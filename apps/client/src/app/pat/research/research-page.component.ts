/**
 * Fork (prob32/ghostfolio_PSR): the Research tab of the portfolio. At the top
 * the queue of the trade tickets which Claude proposes, which Pat approves or
 * rejects here; below the library of the research notes (decision memos,
 * reports, the strategy framework) which the tickets cite.
 */
import { UserService } from '@ghostfolio/client/services/user/user.service';
import { User } from '@ghostfolio/common/interfaces';
import { PAT_RESEARCH_KINDS } from '@ghostfolio/common/pat/research';
import type {
  PatResearchKind,
  PatResearchNoteSummary,
  PatResearchStatus,
  PatTicketCitation,
  PatTicketLegWithAccount,
  PatTicketStatus,
  PatTradeTicket
} from '@ghostfolio/common/pat/research';

import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
  WritableSignal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { DeviceDetectorService } from 'ngx-device-detector';
import { MarkdownModule } from 'ngx-markdown';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';
import { finalize } from 'rxjs';

import { getPatErrorMessage, PatResearchService } from './pat-research.service';
import {
  PatSchwabOrderDialogParams,
  PatSchwabOrderDialogResult
} from './schwab-order-dialog/interfaces';
import { GfPatSchwabOrderDialogComponent } from './schwab-order-dialog/schwab-order-dialog.component';

type TicketFilter = 'ALL' | 'APPROVED' | 'CLOSED' | 'OPEN';

/** A loaded note body, with the content it belongs to */
interface NoteBody {
  body: string;
  revision: number;
  sha256: string;
}

const TICKET_FILTERS: {
  label: string;
  statuses: PatTicketStatus[];
  value: TicketFilter;
}[] = [
  { label: 'Open', statuses: ['PROPOSED'], value: 'OPEN' },
  { label: 'Approved', statuses: ['APPROVED'], value: 'APPROVED' },
  {
    label: 'Closed',
    statuses: ['PLACED', 'REJECTED', 'WITHDRAWN'],
    value: 'CLOSED'
  },
  {
    label: 'All',
    statuses: ['PROPOSED', 'APPROVED', 'PLACED', 'REJECTED', 'WITHDRAWN'],
    value: 'ALL'
  }
];

const KIND_LABELS: Record<PatResearchKind, string> = {
  FRAMEWORK: 'Framework',
  MEMO: 'Memos',
  NOTE: 'Notes',
  REPORT: 'Reports'
};

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    MarkdownModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatInputModule,
    NgxSkeletonLoaderModule,
    RouterModule
  ],
  selector: 'gf-pat-research-page',
  styleUrl: './research-page.component.scss',
  templateUrl: './research-page.component.html'
})
export class GfPatResearchPageComponent implements OnInit {
  protected readonly decisionNotes = signal<Record<string, string>>({});
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loadError = signal<string | undefined>(undefined);
  protected readonly noteBodies = signal<Record<string, NoteBody>>({});
  /** Why a note body did not load; opening the note again retries */
  protected readonly noteErrors = signal<Record<string, string>>({});
  protected readonly noteKind = signal<PatResearchKind | 'ALL'>('ALL');
  protected readonly notes = signal<PatResearchNoteSummary[] | undefined>(
    undefined
  );
  /** The last load of the notes failed, so citations cannot be checked */
  protected readonly notesLoadFailed = signal(false);
  protected readonly openNoteKeys = signal<ReadonlySet<string>>(new Set());
  protected readonly submittingKeys = signal<ReadonlySet<string>>(new Set());
  protected readonly ticketFilter = signal<TicketFilter>('OPEN');
  protected readonly ticketFilters = TICKET_FILTERS;
  protected readonly tickets = signal<PatTradeTicket[] | undefined>(undefined);
  protected user: User;

  protected readonly noteKinds = computed(() => {
    const kinds = new Set(
      (this.notes() ?? []).map(({ kind }) => {
        return kind;
      })
    );

    return PAT_RESEARCH_KINDS.filter((kind) => {
      return kinds.has(kind);
    }).map((kind) => {
      return { label: KIND_LABELS[kind], value: kind };
    });
  });

  protected readonly filteredNotes = computed(() => {
    const kind = this.noteKind();

    return (this.notes() ?? []).filter((note) => {
      return kind === 'ALL' || note.kind === kind;
    });
  });

  protected readonly filteredTickets = computed(() => {
    const statuses =
      TICKET_FILTERS.find(({ value }) => {
        return value === this.ticketFilter();
      })?.statuses ?? [];

    return (this.tickets() ?? []).filter(({ status }) => {
      return statuses.includes(status);
    });
  });

  /** The current notes by key, to show which citations are stale */
  protected readonly notesByKey = computed(() => {
    return new Map(
      (this.notes() ?? []).map((note) => {
        return [note.key, note];
      })
    );
  });

  protected readonly ticketCounts = computed(() => {
    return Object.fromEntries(
      TICKET_FILTERS.map(({ statuses, value }) => {
        return [
          value,
          (this.tickets() ?? []).filter(({ status }) => {
            return statuses.includes(status);
          }).length
        ];
      })
    ) as Record<TicketFilter, number>;
  });

  private readonly destroyRef = inject(DestroyRef);
  private readonly loadingNoteKeys = new Set<string>();
  private readonly deviceDetectorService = inject(DeviceDetectorService);
  private readonly dialog = inject(MatDialog);
  private readonly patResearchService = inject(PatResearchService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly userService = inject(UserService);

  public ngOnInit() {
    this.userService.stateChanged
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((state) => {
        if (state?.user) {
          this.user = state.user;
        }
      });

    // A link to the tab can open a note, e.g. /portfolio/research?note=CP-001
    const noteKey = this.route.snapshot.queryParamMap.get('note');

    this.loadTickets();
    this.loadNotes(noteKey ?? undefined);

    if (noteKey) {
      void this.router.navigate([], {
        queryParams: { note: null },
        queryParamsHandling: 'merge',
        relativeTo: this.route,
        replaceUrl: true
      });
    }
  }

  /**
   * How a cited note changed since the ticket was published, or undefined if
   * it did not (or the notes could not be loaded). Like the API, which
   * refuses to approve a ticket with a stale citation, it compares hashes.
   */
  protected getCitationChange({ noteKey, noteSha256 }: PatTicketCitation) {
    if (!noteKey || !this.notes() || this.notesLoadFailed()) {
      return undefined;
    }

    const note = this.notesByKey().get(noteKey);

    if (!note) {
      return 'deleted since';
    }

    return note.sha256 === noteSha256
      ? undefined
      : `now revision ${note.revision}`;
  }

  protected hasStaleCitation(ticket: PatTradeTicket) {
    return ticket.citations.some((citation) => {
      return this.getCitationChange(citation) !== undefined;
    });
  }

  protected getLegSize({ action, sizing }: PatTicketLegWithAccount) {
    switch (sizing.type) {
      case 'ALL':
        return 'all shares';
      case 'AMOUNT':
        return action === 'BUY' ? 'for an amount' : 'an amount';
      case 'FRACTION':
        return `${Math.round((sizing.value ?? 0) * 10000) / 100}% of the position`;
      case 'SHARES':
        return `${sizing.value} shares`;
    }
  }

  protected getLegSummary(ticket: PatTradeTicket) {
    return ticket.legs
      .map(({ action, sizing, symbol }) => {
        return `${action} ${symbol}${sizing.type === 'ALL' ? ' (all)' : ''}`;
      })
      .join(' · ');
  }

  protected getStatusClass(status: PatResearchStatus | PatTicketStatus) {
    switch (status) {
      case 'ACCEPTED':
      case 'APPROVED':
      case 'CURRENT':
      case 'PLACED':
        return 'gf-pat-status-positive';
      case 'PROPOSED':
        return 'gf-pat-status-pending';
      case 'REJECTED':
        return 'gf-pat-status-negative';
      default:
        return 'gf-pat-status-neutral';
    }
  }

  protected onDecide(
    ticket: PatTradeTicket,
    decision: 'APPROVED' | 'REJECTED'
  ) {
    this.setError(ticket.key, undefined);
    this.setSubmitting(ticket.key, true);

    this.patResearchService
      .decideTicket({
        decision,
        note: this.decisionNotes()[ticket.key]?.trim(),
        ticket
      })
      .pipe(
        finalize(() => {
          this.setSubmitting(ticket.key, false);
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.setError(ticket.key, getPatErrorMessage(error));

          // A newer revision, a changed note or another decision: show
          // what is current
          if (error.status === 409) {
            this.loadNotes();
            this.loadTickets();
          }
        },
        next: (updatedTicket) => {
          this.replaceTicket(updatedTicket);
        }
      });
  }

  protected onDecisionNoteChange(key: string, event: Event) {
    const value = (event.target as HTMLTextAreaElement).value;

    this.decisionNotes.update((notes) => {
      return { ...notes, [key]: value };
    });
  }

  protected onNoteClosed(key: string) {
    this.openNoteKeys.update((keys) => {
      const updatedKeys = new Set(keys);

      updatedKeys.delete(key);

      return updatedKeys;
    });
  }

  protected onNoteOpened(key: string) {
    if (!this.openNoteKeys().has(key)) {
      this.openNoteKeys.update((keys) => {
        return new Set(keys).add(key);
      });
    }

    this.loadNoteBody(key);
  }

  /** Opens a note of the library which a ticket cites */
  protected onOpenCitedNote(noteKey: string) {
    this.noteKind.set('ALL');
    this.onNoteOpened(noteKey);

    setTimeout(() => {
      document
        .getElementById(this.getNoteElementId(noteKey))
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  protected onOpenOrderDialog(ticket: PatTradeTicket) {
    const deviceType = this.deviceDetectorService.deviceInfo().deviceType;

    const dialogRef = this.dialog.open<
      GfPatSchwabOrderDialogComponent,
      PatSchwabOrderDialogParams,
      PatSchwabOrderDialogResult
    >(GfPatSchwabOrderDialogComponent, {
      autoFocus: false,
      data: {
        deviceType,
        locale: this.user?.settings?.locale,
        ticket
      },
      height: deviceType === 'mobile' ? '98dvh' : '80vh',
      panelClass: deviceType === 'mobile' ? 'gf-mobile-dialog' : undefined,
      width: deviceType === 'mobile' ? '100vw' : '50rem'
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (result?.ticket) {
          this.replaceTicket(result.ticket);
        }
      });
  }

  protected getNoteElementId(key: string) {
    return `gf-pat-note-${key}`;
  }

  /** Loads the body of a note unless it is loaded or loading */
  private loadNoteBody(key: string) {
    if (this.noteBodies()[key] !== undefined || this.loadingNoteKeys.has(key)) {
      return;
    }

    this.loadingNoteKeys.add(key);
    this.setRecord(this.noteErrors, key, undefined);

    this.patResearchService
      .fetchNote(key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.loadingNoteKeys.delete(key);
          this.setRecord(this.noteErrors, key, getPatErrorMessage(error));
        },
        next: ({ body, revision, sha256 }) => {
          this.loadingNoteKeys.delete(key);

          // The list showed a newer revision while this one loaded
          if ((this.notesByKey().get(key)?.revision ?? 0) > revision) {
            this.loadNoteBody(key);

            return;
          }

          this.setRecord(this.noteBodies, key, { body, revision, sha256 });
        }
      });
  }

  private loadNotes(noteKeyToOpen?: string) {
    this.patResearchService
      .fetchNotes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          // Keep the notes loaded before, if any
          this.notes.update((notes) => {
            return notes ?? [];
          });
          this.notesLoadFailed.set(true);
          this.loadError.set(getPatErrorMessage(error));
        },
        next: ({ notes }) => {
          // Drop each loaded body whose note changed or was deleted
          this.noteBodies.update((bodies) => {
            return Object.fromEntries(
              Object.entries(bodies).filter(([key, { sha256 }]) => {
                return notes.some((note) => {
                  return note.key === key && note.sha256 === sha256;
                });
              })
            );
          });

          this.notes.set(notes);
          this.notesLoadFailed.set(false);

          // An open note shows its current content again
          for (const key of this.openNoteKeys()) {
            if (this.notesByKey().has(key)) {
              this.loadNoteBody(key);
            }
          }

          if (
            noteKeyToOpen &&
            notes.some(({ key }) => {
              return key === noteKeyToOpen;
            })
          ) {
            this.onOpenCitedNote(noteKeyToOpen);
          }
        }
      });
  }

  private loadTickets() {
    this.patResearchService
      .fetchTickets()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.tickets.set([]);
          this.loadError.set(getPatErrorMessage(error));
        },
        next: ({ tickets }) => {
          this.tickets.set(tickets);

          // Without open tickets, show the approved ones to be placed
          if (
            this.ticketFilter() === 'OPEN' &&
            !tickets.some(({ status }) => {
              return status === 'PROPOSED';
            })
          ) {
            this.ticketFilter.set(
              tickets.some(({ status }) => {
                return status === 'APPROVED';
              })
                ? 'APPROVED'
                : 'ALL'
            );
          }
        }
      });
  }

  private replaceTicket(updatedTicket: PatTradeTicket) {
    this.tickets.update((tickets) => {
      return (tickets ?? []).map((ticket) => {
        return ticket.key === updatedTicket.key ? updatedTicket : ticket;
      });
    });
  }

  private setError(key: string, message: string | undefined) {
    this.setRecord(this.errors, key, message);
  }

  /** Sets the value of a key, or removes the key for undefined */
  private setRecord<T>(
    record: WritableSignal<Record<string, T>>,
    key: string,
    value: T | undefined
  ) {
    record.update((values) => {
      const updatedValues = { ...values };

      if (value === undefined) {
        delete updatedValues[key];
      } else {
        updatedValues[key] = value;
      }

      return updatedValues;
    });
  }

  private setSubmitting(key: string, isSubmitting: boolean) {
    this.submittingKeys.update((keys) => {
      const updatedKeys = new Set(keys);

      if (isSubmitting) {
        updatedKeys.add(key);
      } else {
        updatedKeys.delete(key);
      }

      return updatedKeys;
    });
  }
}
