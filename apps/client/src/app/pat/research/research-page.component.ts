/**
 * Fork (prob32/ghostfolio_PSR): the Research tab of the portfolio. At the top
 * the trade tickets which Claude proposes, as cards which open a dialog where
 * Pat approves or rejects them; below the library of the research notes
 * (decision memos, reports, the strategy framework) which the tickets cite.
 */
import { UserService } from '@ghostfolio/client/services/user/user.service';
import { User } from '@ghostfolio/common/interfaces';
import { PAT_RESEARCH_KINDS } from '@ghostfolio/common/pat/research';
import type {
  PatResearchKind,
  PatResearchNoteSummary,
  PatTicketStatus,
  PatTradeTicket
} from '@ghostfolio/common/pat/research';
import { ToggleOption } from '@ghostfolio/common/types';
import { GfActivityTypeComponent } from '@ghostfolio/ui/activity-type';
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
import { MatDialog } from '@angular/material/dialog';
import { MatTableModule } from '@angular/material/table';
import { ActivatedRoute, Router } from '@angular/router';
import { DeviceDetectorService } from 'ngx-device-detector';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';

import { PatNoteDialogParams } from './note-dialog/interfaces';
import { GfPatNoteDialogComponent } from './note-dialog/note-dialog.component';
import { getPatErrorMessage, PatResearchService } from './pat-research.service';
import {
  getDialogSize,
  getLegSize,
  getStatusClass,
  KIND_LABELS
} from './research-ui';
import {
  PatSchwabOrderDialogParams,
  PatSchwabOrderDialogResult
} from './schwab-order-dialog/interfaces';
import { GfPatSchwabOrderDialogComponent } from './schwab-order-dialog/schwab-order-dialog.component';
import {
  PatTicketDialogParams,
  PatTicketDialogResult
} from './ticket-dialog/interfaces';
import { GfPatTicketDialogComponent } from './ticket-dialog/ticket-dialog.component';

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

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    GfActivityTypeComponent,
    GfToggleComponent,
    MatCardModule,
    MatTableModule,
    NgxSkeletonLoaderModule
  ],
  selector: 'gf-pat-research-page',
  styleUrl: './research-page.component.scss',
  templateUrl: './research-page.component.html'
})
export class GfPatResearchPageComponent implements OnInit {
  protected readonly getLegSize = getLegSize;
  protected readonly getStatusClass = getStatusClass;
  protected readonly kindLabels = KIND_LABELS;
  protected readonly loadError = signal<string | undefined>(undefined);
  protected readonly noteColumns = [
    'key',
    'title',
    'kind',
    'status',
    'updatedAt'
  ];
  protected readonly noteKind = signal<PatResearchKind | 'ALL'>('ALL');
  protected readonly notes = signal<PatResearchNoteSummary[] | undefined>(
    undefined
  );
  /** The last load of the notes failed, so citations cannot be checked */
  protected readonly notesLoadFailed = signal(false);
  protected readonly ticketFilter = signal<TicketFilter>('OPEN');
  protected readonly tickets = signal<PatTradeTicket[] | undefined>(undefined);
  protected user: User;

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

  protected readonly noteKindOptions = computed(() => {
    const kinds = new Set(
      (this.notes() ?? []).map(({ kind }) => {
        return kind;
      })
    );

    return [
      { label: 'All', value: 'ALL' },
      ...PAT_RESEARCH_KINDS.filter((kind) => {
        return kinds.has(kind);
      }).map((kind) => {
        return { label: KIND_LABELS[kind], value: kind };
      })
    ] as ToggleOption<PatResearchKind | 'ALL'>[];
  });

  protected readonly ticketFilterOptions = computed(() => {
    const tickets = this.tickets() ?? [];

    return TICKET_FILTERS.map(({ label, statuses, value }) => {
      const count = tickets.filter(({ status }) => {
        return statuses.includes(status);
      }).length;

      return { label: `${label} (${count})`, value };
    });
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

  protected onNoteKindChange({ value }: { value: PatResearchKind | 'ALL' }) {
    this.noteKind.set(value);
  }

  protected onOpenNote(note: PatResearchNoteSummary) {
    const deviceType = this.getDeviceType();

    this.dialog.open<GfPatNoteDialogComponent, PatNoteDialogParams>(
      GfPatNoteDialogComponent,
      { ...getDialogSize(deviceType), data: { deviceType, note } }
    );
  }

  protected onOpenTicket(ticket: PatTradeTicket) {
    const deviceType = this.getDeviceType();

    const dialogRef = this.dialog.open<
      GfPatTicketDialogComponent,
      PatTicketDialogParams,
      PatTicketDialogResult
    >(GfPatTicketDialogComponent, {
      ...getDialogSize(deviceType),
      data: {
        deviceType,
        notes: this.notes() ?? [],
        notesLoadFailed: this.notesLoadFailed(),
        ticket
      }
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (result?.placeAtSchwab) {
          this.openOrderDialog(result.ticket);
        }

        // Pat may have decided, or a cited note may have changed meanwhile
        this.loadNotes();
        this.loadTickets();
      });
  }

  protected onTicketFilterChange({ value }: { value: TicketFilter }) {
    this.ticketFilter.set(value);
  }

  private getDeviceType() {
    return this.deviceDetectorService.deviceInfo().deviceType;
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
          this.notes.set(notes);
          this.notesLoadFailed.set(false);

          const note = notes.find(({ key }) => {
            return key === noteKeyToOpen;
          });

          if (note) {
            this.onOpenNote(note);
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
          this.tickets.update((tickets) => {
            return tickets ?? [];
          });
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

  private openOrderDialog(ticket: PatTradeTicket) {
    const deviceType = this.getDeviceType();

    this.dialog
      .open<
        GfPatSchwabOrderDialogComponent,
        PatSchwabOrderDialogParams,
        PatSchwabOrderDialogResult
      >(GfPatSchwabOrderDialogComponent, {
        ...getDialogSize(deviceType),
        data: { deviceType, locale: this.user?.settings?.locale, ticket }
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadTickets();
      });
  }
}
