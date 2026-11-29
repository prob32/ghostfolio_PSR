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
  signal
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
  protected readonly expandedNoteKey = signal<string | undefined>(undefined);
  protected readonly loadError = signal<string | undefined>(undefined);
  protected readonly noteBodies = signal<Record<string, string>>({});
  protected readonly noteKind = signal<PatResearchKind | 'ALL'>('ALL');
  protected readonly notes = signal<PatResearchNoteSummary[] | undefined>(
    undefined
  );
  protected readonly submittingKey = signal<string | undefined>(undefined);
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
    this.submittingKey.set(ticket.key);

    this.patResearchService
      .decideTicket({
        decision,
        note: this.decisionNotes()[ticket.key]?.trim(),
        ticket
      })
      .pipe(
        finalize(() => {
          this.submittingKey.set(undefined);
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.setError(ticket.key, getPatErrorMessage(error));

          // A newer revision or another decision: show what is current
          if (error.status === 409) {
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
    if (this.expandedNoteKey() === key) {
      this.expandedNoteKey.set(undefined);
    }
  }

  protected onNoteOpened(key: string) {
    this.expandedNoteKey.set(key);

    if (this.noteBodies()[key] !== undefined) {
      return;
    }

    this.patResearchService
      .fetchNote(key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.setNoteBody(key, `_${getPatErrorMessage(error)}_`);
        },
        next: ({ body }) => {
          this.setNoteBody(key, body);
        }
      });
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
        baseCurrency: this.user?.settings?.baseCurrency,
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

  private loadNotes(noteKeyToOpen?: string) {
    this.patResearchService
      .fetchNotes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: HttpErrorResponse) => {
          this.notes.set([]);
          this.loadError.set(getPatErrorMessage(error));
        },
        next: ({ notes }) => {
          this.notes.set(notes);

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
    this.errors.update((errors) => {
      const updatedErrors = { ...errors };

      if (message) {
        updatedErrors[key] = message;
      } else {
        delete updatedErrors[key];
      }

      return updatedErrors;
    });
  }

  private setNoteBody(key: string, body: string) {
    this.noteBodies.update((bodies) => {
      return { ...bodies, [key]: body };
    });
  }
}
