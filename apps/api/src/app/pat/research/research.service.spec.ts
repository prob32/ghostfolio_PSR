import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { UpsertPatResearchNoteDto } from './research.dto';
import { PatResearchService } from './research.service';

interface Row {
  [field: string]: unknown;
  createdAt: Date;
  key: string;
  revision: number;
  updatedAt: Date;
  userId: string;
}

/** In-memory stand-ins of the tables which the service reads and writes */
function createService({
  tickets = []
}: {
  tickets?: { citations: unknown; key: string; status: string }[];
} = {}) {
  const rows: Row[] = [];
  const revisions: Row[] = [];
  let clock = Date.parse('2026-11-29T12:00:00.000Z');

  const tick = () => {
    clock += 1000;

    return new Date(clock);
  };

  const find = ({ key, userId }: { key: string; userId: string }) => {
    return rows.find((row) => {
      return row.key === key && row.userId === userId;
    });
  };

  const pick = (row: Row, select?: Record<string, boolean>) => {
    if (!select) {
      return { ...row };
    }

    return Object.fromEntries(
      Object.keys(select).map((field) => {
        return [field, row[field]];
      })
    );
  };

  const patResearchNote = {
    create: jest.fn(({ data }) => {
      const now = tick();
      const row: Row = {
        createdAt: now,
        id: `id-${rows.length + 1}`,
        updatedAt: now,
        ...data
      };

      rows.push(row);

      return Promise.resolve({ ...row });
    }),
    deleteMany: jest.fn(({ where }) => {
      const row = find(where);

      if (row) {
        rows.splice(rows.indexOf(row), 1);
      }

      return Promise.resolve({ count: row ? 1 : 0 });
    }),
    findMany: jest.fn(({ omit, where }) => {
      return Promise.resolve(
        rows
          .filter((row) => {
            return row.userId === where.userId;
          })
          .sort((a, b) => {
            return b.updatedAt.getTime() - a.updatedAt.getTime();
          })
          .map((row) => {
            const copy = { ...row };

            for (const field of Object.keys(omit ?? {})) {
              delete copy[field];
            }

            return copy;
          })
      );
    }),
    findUnique: jest.fn(({ select, where }) => {
      const row = find(where.userId_key);

      return Promise.resolve(row ? pick(row, select) : null);
    }),
    updateMany: jest.fn(({ data, where }) => {
      const row = find(where);

      if (!row || row.sha256 !== where.sha256) {
        return Promise.resolve({ count: 0 });
      }

      Object.assign(row, data, { updatedAt: tick() });

      return Promise.resolve({ count: 1 });
    })
  };

  const patResearchNoteRevision = {
    create: jest.fn(({ data }) => {
      revisions.push({ createdAt: tick(), updatedAt: new Date(0), ...data });

      return Promise.resolve({});
    }),
    findFirst: jest.fn(({ where }) => {
      const [latest] = revisions
        .filter((revision) => {
          return revision.key === where.key && revision.userId === where.userId;
        })
        .sort((a, b) => {
          return b.revision - a.revision;
        });

      return Promise.resolve(latest ? { revision: latest.revision } : null);
    }),
    findUnique: jest.fn(({ where }) => {
      const { key, revision, userId } = where.userId_key_revision;

      return Promise.resolve(
        revisions.find((row) => {
          return (
            row.key === key &&
            row.revision === revision &&
            row.userId === userId
          );
        }) ?? null
      );
    })
  };

  const patTradeTicket = {
    findMany: jest.fn(() => {
      return Promise.resolve(tickets);
    })
  };

  const prismaService = {
    $transaction: jest.fn((callback) => {
      return callback(prismaService);
    }),
    patResearchNote,
    patResearchNoteRevision,
    patTradeTicket
  };

  const service = new PatResearchService(prismaService as any);

  return { patResearchNote, revisions, rows, service };
}

const MEMO: UpsertPatResearchNoteDto = {
  asOf: '2026-11-29T03:40:02Z',
  body: '# CP-001\n\nOptions and trade-offs.',
  holdings: [
    { dataSource: 'YAHOO', symbol: 'DFAC' },
    { dataSource: 'YAHOO', symbol: 'DFAS' }
  ],
  kind: 'MEMO',
  links: [{ label: 'Memo', url: 'https://claude.ai/artifact/abc' }],
  source: 'reports/CP-001/EP-001-20261129T0340Z',
  status: 'DRAFT',
  summary: 'Which Dimensional funds to keep.',
  title: 'Collapse the Dimensional funds'
};

describe('PatResearchService', () => {
  it('creates a note at revision 1', async () => {
    const { rows, service } = createService();

    const response = await service.upsertNote({
      data: MEMO,
      key: 'CP-001',
      userId: 'pat'
    });

    expect(response).toMatchObject({
      changed: true,
      created: true,
      key: 'CP-001',
      revision: 1
    });
    expect(response.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]).toMatchObject({
      asOf: new Date('2026-11-29T03:40:02.000Z'),
      body: MEMO.body,
      holdings: MEMO.holdings,
      key: 'CP-001',
      kind: 'MEMO',
      sha256: response.sha256,
      status: 'DRAFT',
      userId: 'pat'
    });
  });

  // Publishing the same content again must not look like a new revision
  it('keeps the revision when the content is unchanged', async () => {
    const { patResearchNote, revisions, service } = createService();

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });

    const response = await service.upsertNote({
      data: { ...MEMO, asOf: '2026-11-29T03:40:02.000Z' },
      key: 'CP-001',
      userId: 'pat'
    });

    expect(response).toMatchObject({
      changed: false,
      created: false,
      revision: 1
    });
    expect(patResearchNote.updateMany).not.toHaveBeenCalled();
    expect(revisions).toHaveLength(1);
  });

  it('raises the revision when the content changes', async () => {
    const { rows, service } = createService();

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });

    const response = await service.upsertNote({
      data: { ...MEMO, status: 'PROPOSED' },
      key: 'CP-001',
      userId: 'pat'
    });

    expect(response).toMatchObject({
      changed: true,
      created: false,
      revision: 2
    });
    expect(rows[0]).toMatchObject({ revision: 2, status: 'PROPOSED' });
  });

  it('clears the optional fields which a publish leaves out', async () => {
    const { rows, service } = createService();

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });
    await service.upsertNote({
      data: {
        body: MEMO.body,
        kind: 'MEMO',
        summary: MEMO.summary,
        title: MEMO.title
      },
      key: 'CP-001',
      userId: 'pat'
    });

    expect(rows[0]).toMatchObject({
      asOf: null,
      holdings: [],
      links: [],
      revision: 2,
      source: null,
      status: null
    });
  });

  it('lists the notes of the user without their bodies', async () => {
    const { service } = createService();

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });
    await service.upsertNote({
      data: { ...MEMO, kind: 'FRAMEWORK', status: 'CURRENT' },
      key: 'framework',
      userId: 'pat'
    });
    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'other' });

    const { notes } = await service.getNotes('pat');

    expect(
      notes.map(({ key }) => {
        return key;
      })
    ).toEqual(['framework', 'CP-001']);
    expect(notes[1]).toEqual({
      asOf: '2026-11-29T03:40:02.000Z',
      createdAt: expect.any(String),
      holdings: MEMO.holdings,
      key: 'CP-001',
      kind: 'MEMO',
      links: MEMO.links,
      revision: 1,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      source: MEMO.source,
      status: 'DRAFT',
      summary: MEMO.summary,
      title: MEMO.title,
      updatedAt: expect.any(String)
    });
    expect(notes[1]).not.toHaveProperty('body');
  });

  it('gives one note with its body, only to its user', async () => {
    const { service } = createService();

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });

    expect(
      await service.getNote({ key: 'CP-001', userId: 'pat' })
    ).toMatchObject({ body: MEMO.body, key: 'CP-001' });
    expect(
      await service.getNote({ key: 'CP-001', userId: 'other' })
    ).toBeUndefined();
  });

  it('deletes a note and tells whether it existed', async () => {
    const { rows, service } = createService();

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });

    expect(await service.deleteNote({ key: 'CP-001', userId: 'other' })).toBe(
      false
    );
    expect(await service.deleteNote({ key: 'CP-001', userId: 'pat' })).toBe(
      true
    );
    expect(rows).toHaveLength(0);
  });

  // The export of the portfolio, which the tools keep as a backup, holds no research
  it('keeps every revision, also after a delete', async () => {
    const { service } = createService();

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });
    await service.upsertNote({
      data: { ...MEMO, body: 'Second revision' },
      key: 'CP-001',
      userId: 'pat'
    });
    await service.deleteNote({ key: 'CP-001', userId: 'pat' });

    expect(
      await service.getNoteRevision({
        key: 'CP-001',
        revision: 1,
        userId: 'pat'
      })
    ).toMatchObject({
      content: { body: MEMO.body, holdings: MEMO.holdings, kind: 'MEMO' },
      key: 'CP-001',
      revision: 1
    });

    // Published again, the note continues its revisions
    expect(
      await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' })
    ).toMatchObject({ created: true, revision: 3 });
  });

  it('refuses to delete a note which an open or approved ticket cites', async () => {
    const { rows, service } = createService({
      tickets: [
        {
          citations: [{ label: 'Memo', noteKey: 'CP-001' }],
          key: 'T-001',
          status: 'PROPOSED'
        }
      ]
    });

    await service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' });

    await expect(
      service.deleteNote({ key: 'CP-001', userId: 'pat' })
    ).rejects.toThrow('cited by the open or approved tickets T-001');
    expect(rows).toHaveLength(1);
  });

  it('answers two first publishes at once with a conflict', async () => {
    const { patResearchNote, service } = createService();

    patResearchNote.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        clientVersion: '7',
        code: 'P2002'
      })
    );

    await expect(
      service.upsertNote({ data: MEMO, key: 'CP-001', userId: 'pat' })
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
