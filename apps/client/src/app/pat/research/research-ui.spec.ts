import type { PatResearchNoteSummary } from '@ghostfolio/common/pat/research';

import { getCitationChange, getStatusClass } from './research-ui';

const NOTE = {
  key: 'CP-001',
  revision: 3,
  sha256: 'a'.repeat(64)
} as PatResearchNoteSummary;

const notesByKey = new Map([[NOTE.key, NOTE]]);

describe('getCitationChange', () => {
  it('finds no change while the hash matches', () => {
    expect(
      getCitationChange({
        canCheck: true,
        citation: { label: 'Memo', noteKey: 'CP-001', noteSha256: NOTE.sha256 },
        notesByKey
      })
    ).toBeUndefined();
  });

  // The API compares hashes, so a note changed and changed back is current
  it('compares hashes, not revisions', () => {
    expect(
      getCitationChange({
        canCheck: true,
        citation: {
          label: 'Memo',
          noteKey: 'CP-001',
          noteRevision: 1,
          noteSha256: NOTE.sha256
        },
        notesByKey
      })
    ).toBeUndefined();
    expect(
      getCitationChange({
        canCheck: true,
        citation: {
          label: 'Memo',
          noteKey: 'CP-001',
          noteSha256: 'b'.repeat(64)
        },
        notesByKey
      })
    ).toBe('now revision 3');
  });

  it('tells a deleted note', () => {
    expect(
      getCitationChange({
        canCheck: true,
        citation: { label: 'Memo', noteKey: 'CP-009', noteSha256: 'c' },
        notesByKey
      })
    ).toBe('deleted since');
  });

  // Notes which failed to load must not mark every citation as deleted
  it('tells nothing if the notes could not be loaded', () => {
    expect(
      getCitationChange({
        canCheck: false,
        citation: { label: 'Memo', noteKey: 'CP-009', noteSha256: 'c' },
        notesByKey: new Map()
      })
    ).toBeUndefined();
  });

  it('ignores a citation of a link', () => {
    expect(
      getCitationChange({
        canCheck: true,
        citation: { label: 'Fund page', url: 'https://example.com' },
        notesByKey
      })
    ).toBeUndefined();
  });
});

describe('getStatusClass', () => {
  it('uses the Bootstrap colors of Ghostfolio', () => {
    expect(getStatusClass('PROPOSED')).toBe('bg-warning text-dark');
    expect(getStatusClass('APPROVED')).toBe('bg-success');
    expect(getStatusClass('REJECTED')).toBe('bg-danger');
    expect(getStatusClass('DRAFT')).toBe('bg-secondary');
  });
});
