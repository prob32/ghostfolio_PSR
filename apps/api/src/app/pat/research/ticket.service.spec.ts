import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import 'reflect-metadata';

import { getPatTicketConfig } from './ticket.config';
import { UpsertPatTradeTicketDto } from './ticket.dto';
import { PatTicketService } from './ticket.service';

interface Row {
  [field: string]: unknown;
  createdAt: Date;
  key: string;
  revision: number;
  sha256: string;
  status: string;
  updatedAt: Date;
  userId: string;
}

const INDIVIDUAL = 'acc-individual';
const JOINT = 'acc-joint';

/** In-memory stand-ins of the tables which the service reads and writes */
function createService({
  accountIds = INDIVIDUAL,
  noteKeys = ['CP-001']
}: { accountIds?: string; noteKeys?: string[] } = {}) {
  const notes = new Map(
    noteKeys.map((key) => {
      return [key, { revision: 1, sha256: 'a'.repeat(64) }];
    })
  );

  const rows: Row[] = [];
  let clock = Date.parse('2026-11-29T12:00:00.000Z');

  const tick = () => {
    clock += 1000;

    return new Date(clock);
  };

  const matches = (row: Row, where: Record<string, unknown>) => {
    return Object.entries(where).every(([field, value]) => {
      return row[field] === value;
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

  const patTradeTicket = {
    create: jest.fn(({ data, select }) => {
      const now = tick();
      const row = {
        createdAt: now,
        decidedAt: null,
        decidedSha256: null,
        decisionNote: null,
        id: `id-${rows.length + 1}`,
        placedAt: null,
        placedNote: null,
        revision: 1,
        updatedAt: now,
        withdrawnAt: null,
        withdrawnNote: null,
        ...data
      } as Row;

      rows.push(row);

      return Promise.resolve(pick(row, select));
    }),
    findMany: jest.fn(({ where }) => {
      return Promise.resolve(
        rows
          .filter((row) => {
            return row.userId === where.userId;
          })
          .sort((a, b) => {
            return b.updatedAt.getTime() - a.updatedAt.getTime();
          })
          .map((row) => {
            return { ...row };
          })
      );
    }),
    findUnique: jest.fn(({ select, where }) => {
      const row = rows.find((candidate) => {
        return matches(candidate, where.userId_key);
      });

      return Promise.resolve(row ? pick(row, select) : null);
    }),
    updateMany: jest.fn(({ data, where }) => {
      const matching = rows.filter((row) => {
        return matches(row, where);
      });

      for (const row of matching) {
        const { revision, ...values } = data;

        Object.assign(row, values, {
          revision: revision ? row.revision + revision.increment : row.revision,
          updatedAt: tick()
        });
      }

      return Promise.resolve({ count: matching.length });
    })
  };

  const prismaService = {
    account: {
      findMany: jest.fn(() => {
        return Promise.resolve([
          { currency: 'USD', id: INDIVIDUAL, name: 'Individual' },
          { currency: 'USD', id: JOINT, name: 'Joint' }
        ]);
      })
    },
    patResearchNote: {
      findMany: jest.fn(({ where }) => {
        return Promise.resolve(
          [...notes.entries()]
            .filter(([key]) => {
              return where.key.in.includes(key);
            })
            .map(([key, { revision, sha256 }]) => {
              return { key, revision, sha256 };
            })
        );
      })
    },
    patTradeTicket
  };

  const service = new PatTicketService(
    getPatTicketConfig({ PAT_TICKET_ACCOUNT_IDS: accountIds }),
    prismaService as any
  );

  return { notes, patTradeTicket, rows, service };
}

const TICKET: UpsertPatTradeTicketDto = {
  citations: [
    { label: 'CP-001 decision memo', noteKey: 'CP-001' },
    { label: 'X-ray', url: 'https://claude.ai/artifact/xray' }
  ],
  executionNotes: 'Sell first, buy the next day.',
  legs: [
    {
      accountId: INDIVIDUAL,
      action: 'SELL',
      dataSource: 'YAHOO',
      orderType: 'MARKET',
      sizing: { type: 'ALL' },
      symbol: 'DFAC',
      timeInForce: 'DAY'
    },
    {
      accountId: INDIVIDUAL,
      action: 'BUY',
      dataSource: 'YAHOO',
      limitPrice: 35.5,
      orderType: 'LIMIT',
      sizing: { type: 'AMOUNT', value: 1000 },
      symbol: 'DFAU',
      timeInForce: 'DAY'
    }
  ],
  reasoning: '## Why\n\nCloses the gap to the target.',
  summary: 'Collapse DFAC into DFAU.',
  title: 'Collapse DFAC into DFAU'
};

async function publish(
  service: PatTicketService,
  data: UpsertPatTradeTicketDto = TICKET
) {
  return service.upsertTicket({ data, key: 'T-001', userId: 'pat' });
}

describe('PatTicketService', () => {
  it('publishes a ticket as PROPOSED with the names of its accounts', async () => {
    const { service } = createService();

    expect(await publish(service)).toMatchObject({
      changed: true,
      created: true,
      revision: 1,
      status: 'PROPOSED'
    });

    const ticket = await service.getTicket({ key: 'T-001', userId: 'pat' });

    expect(ticket).toMatchObject({
      citations: [
        { ...TICKET.citations[0], noteRevision: 1, noteSha256: 'a'.repeat(64) },
        TICKET.citations[1]
      ],
      decidedAt: null,
      executionNotes: TICKET.executionNotes,
      key: 'T-001',
      status: 'PROPOSED'
    });
    expect(ticket.legs[0]).toEqual({
      ...TICKET.legs[0],
      accountCurrency: 'USD',
      accountName: 'Individual'
    });
  });

  // Iron Gate's accounts are never in the list, hence a ticket cannot name them
  it('refuses a leg in an account which is not in the list', async () => {
    const { rows, service } = createService();

    await expect(
      publish(service, {
        ...TICKET,
        legs: [{ ...TICKET.legs[0], accountId: JOINT }]
      })
    ).rejects.toMatchObject({
      response: {
        message: [expect.stringContaining('account Joint is not in')]
      }
    });
    expect(rows).toHaveLength(0);
  });

  it('refuses every ticket while no account is configured', async () => {
    const { service } = createService({ accountIds: '' });

    await expect(publish(service)).rejects.toMatchObject({ status: 400 });
  });

  it('refuses an account of another user', async () => {
    const { service } = createService();

    await expect(
      publish(service, {
        ...TICKET,
        legs: [{ ...TICKET.legs[0], accountId: 'acc-unknown' }]
      })
    ).rejects.toMatchObject({
      response: { message: ['Leg 1: no account acc-unknown of this user'] }
    });
  });

  it('refuses the citation of a note which is not published', async () => {
    const { service } = createService({ noteKeys: [] });

    await expect(publish(service)).rejects.toMatchObject({
      response: {
        message: [expect.stringContaining('Citation of CP-001')]
      }
    });
  });

  it('keeps the revision of an unchanged ticket and raises it on a change', async () => {
    const { service } = createService();

    await publish(service);

    expect(await publish(service)).toMatchObject({
      changed: false,
      revision: 1
    });
    expect(
      await publish(service, { ...TICKET, summary: 'A sharper summary.' })
    ).toMatchObject({ changed: true, revision: 2 });
  });

  it('lets Pat approve the revision which Pat read', async () => {
    const { service } = createService();
    const { sha256 } = await publish(service);

    const ticket = await service.decide({
      data: { decision: 'APPROVED', note: ' Go. ', sha256 },
      key: 'T-001',
      userId: 'pat'
    });

    expect(ticket).toMatchObject({
      decidedAt: expect.any(String),
      decisionNote: 'Go.',
      status: 'APPROVED'
    });
  });

  // A rejection places nothing, so a stale ticket can still be cleared
  it('lets Pat reject a ticket whose cited note changed', async () => {
    const { notes, service } = createService();
    const { sha256 } = await publish(service);

    notes.set('CP-001', { revision: 2, sha256: 'b'.repeat(64) });

    expect(
      await service.decide({
        data: { decision: 'REJECTED', sha256 },
        key: 'T-001',
        userId: 'pat'
      })
    ).toMatchObject({ status: 'REJECTED' });
  });

  it('refuses a decision on a revision which changed after it was read', async () => {
    const { service } = createService();
    const { sha256 } = await publish(service);

    await publish(service, { ...TICKET, title: 'Changed title' });

    await expect(
      service.decide({
        data: { decision: 'APPROVED', sha256 },
        key: 'T-001',
        userId: 'pat'
      })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  // Pat must not approve by a memo which the ticket was not built on
  it('refuses an approval once a cited note changed', async () => {
    const { notes, rows, service } = createService();
    const { sha256 } = await publish(service);

    notes.set('CP-001', { revision: 2, sha256: 'b'.repeat(64) });

    await expect(
      service.decide({
        data: { decision: 'APPROVED', sha256 },
        key: 'T-001',
        userId: 'pat'
      })
    ).rejects.toThrow('The cited CP-001 changed or was deleted');
    expect(rows[0].status).toBe('PROPOSED');

    // Published again, the ticket cites the new revision and can be decided
    const republished = await publish(service);

    expect(republished).toMatchObject({ changed: true, revision: 2 });
    expect(
      await service.decide({
        data: { decision: 'APPROVED', sha256: republished.sha256 },
        key: 'T-001',
        userId: 'pat'
      })
    ).toMatchObject({
      citations: [
        expect.objectContaining({ noteRevision: 2 }),
        expect.anything()
      ],
      status: 'APPROVED'
    });
  });

  it('answers two first publishes at once with a conflict', async () => {
    const { patTradeTicket, service } = createService();

    patTradeTicket.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        clientVersion: '7',
        code: 'P2002'
      })
    );

    await expect(publish(service)).rejects.toBeInstanceOf(ConflictException);
  });

  it('freezes a decided ticket', async () => {
    const { service } = createService();
    const { sha256 } = await publish(service);

    await service.decide({
      data: { decision: 'REJECTED', sha256 },
      key: 'T-001',
      userId: 'pat'
    });

    await expect(
      publish(service, { ...TICKET, title: 'Try again' })
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.decide({
        data: { decision: 'APPROVED', sha256 },
        key: 'T-001',
        userId: 'pat'
      })
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.markPlaced({ data: {}, key: 'T-001', userId: 'pat' })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses to approve once an account left the list', async () => {
    const { rows, service } = createService();
    const { sha256 } = await publish(service);

    const restricted = new PatTicketService(
      getPatTicketConfig({ PAT_TICKET_ACCOUNT_IDS: 'acc-other' }),
      (service as any).prismaService
    );

    await expect(
      restricted.decide({
        data: { decision: 'APPROVED', sha256 },
        key: 'T-001',
        userId: 'pat'
      })
    ).rejects.toBeInstanceOf(ConflictException);
    expect(rows[0].status).toBe('PROPOSED');
  });

  it('marks an approved ticket as placed', async () => {
    const { service } = createService();
    const { sha256 } = await publish(service);

    await service.decide({
      data: { decision: 'APPROVED', sha256 },
      key: 'T-001',
      userId: 'pat'
    });

    expect(
      await service.markPlaced({
        data: { note: 'Order 123' },
        key: 'T-001',
        userId: 'pat'
      })
    ).toMatchObject({
      placedAt: expect.any(String),
      placedNote: 'Order 123',
      status: 'PLACED'
    });
  });

  it('withdraws only a proposed ticket', async () => {
    const { service } = createService();

    await publish(service);

    expect(
      await service.withdraw({
        data: { note: 'Replaced by T-002' },
        key: 'T-001',
        userId: 'pat'
      })
    ).toMatchObject({
      status: 'WITHDRAWN',
      withdrawnNote: 'Replaced by T-002'
    });
    await expect(
      service.withdraw({ data: {}, key: 'T-001', userId: 'pat' })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists the open tickets first', async () => {
    const { service } = createService();
    const { sha256 } = await publish(service);

    await service.decide({
      data: { decision: 'APPROVED', sha256 },
      key: 'T-001',
      userId: 'pat'
    });
    await service.upsertTicket({ data: TICKET, key: 'T-002', userId: 'pat' });
    await service.upsertTicket({ data: TICKET, key: 'T-003', userId: 'pat' });
    await service.withdraw({ data: {}, key: 'T-003', userId: 'pat' });

    const { tickets } = await service.getTickets('pat');

    expect(
      tickets.map(({ key, status }) => {
        return `${key} ${status}`;
      })
    ).toEqual(['T-002 PROPOSED', 'T-001 APPROVED', 'T-003 WITHDRAWN']);
  });
});
