/**
 * Fork (prob32/ghostfolio_PSR): helpers which the Research tab and its
 * dialogs share.
 */
import type {
  PatResearchKind,
  PatResearchNoteSummary,
  PatResearchStatus,
  PatTicketCitation,
  PatTicketLegWithAccount,
  PatTicketStatus
} from '@ghostfolio/common/pat/research';

export const KIND_LABELS: Record<PatResearchKind, string> = {
  FRAMEWORK: 'Framework',
  MEMO: 'Memo',
  NOTE: 'Note',
  REPORT: 'Report'
};

/** Size of a dialog, as Ghostfolio opens its detail dialogs */
export function getDialogSize(deviceType: string) {
  return {
    autoFocus: false,
    height: deviceType === 'mobile' ? '98dvh' : '80vh',
    panelClass: deviceType === 'mobile' ? 'gf-mobile-dialog' : undefined,
    width: deviceType === 'mobile' ? '100vw' : '50rem'
  };
}

/**
 * How a cited note changed since the ticket was published, or undefined if it
 * did not or if it cannot be told. Like the API, which refuses to approve a
 * ticket with a stale citation, it compares hashes.
 */
export function getCitationChange({
  canCheck,
  citation: { noteKey, noteSha256 },
  notesByKey
}: {
  /** False if the notes could not be loaded */
  canCheck: boolean;
  citation: PatTicketCitation;
  notesByKey: Map<string, PatResearchNoteSummary>;
}) {
  if (!noteKey || !canCheck) {
    return undefined;
  }

  const note = notesByKey.get(noteKey);

  if (!note) {
    return 'deleted since';
  }

  return note.sha256 === noteSha256
    ? undefined
    : `now revision ${note.revision}`;
}

export function getLegSize({ action, sizing }: PatTicketLegWithAccount) {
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

/** Bootstrap classes of a status badge, as Ghostfolio styles its badges */
export function getStatusClass(status: PatResearchStatus | PatTicketStatus) {
  switch (status) {
    case 'ACCEPTED':
    case 'APPROVED':
    case 'CURRENT':
      return 'bg-success';
    case 'PROPOSED':
      return 'bg-warning text-dark';
    case 'REJECTED':
      return 'bg-danger';
    default:
      return 'bg-secondary';
  }
}
