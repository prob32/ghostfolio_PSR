/**
 * Fork (prob32/ghostfolio_PSR): trade tickets of the Research tab. A ticket
 * is a proposed trade of one or more legs (e.g. sell a fund, buy two others)
 * with its strategy reasoning and its citations.
 *
 * - Claude publishes and changes a ticket through the full API tools while it
 *   is PROPOSED, and can withdraw it. The tools refuse the routes of the
 *   decision and of placed, hence only Pat decides, in the app.
 * - A leg may only trade in an account of PAT_TICKET_ACCOUNT_IDS, which never
 *   lists the accounts which an advisor manages.
 * - A citation of a research note needs the note in the library.
 * - A decision names the hash of the content which Pat read. Once decided, a
 *   ticket no longer changes; a new proposal gets a new key.
 * - Nothing here places an order. Pat places it at the broker.
 */
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import type {
  PatTicketStatus,
  PatTradeTicket,
  PatTradeTicketsResponse,
  PatTradeTicketUpsertResponse
} from '@ghostfolio/common/pat/research';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PAT_TICKET_CONFIG, PatTicketConfig } from './ticket.config';
import {
  DecidePatTradeTicketDto,
  PatTradeTicketNoteDto,
  UpsertPatTradeTicketDto
} from './ticket.dto';
import {
  getTicketContentHash,
  getTicketProblems,
  PatTicketContent,
  toTradeTicket
} from './ticket.helper';

const STATUS_ORDER: Record<PatTicketStatus, number> = {
  PROPOSED: 0,
  APPROVED: 1,
  PLACED: 2,
  REJECTED: 3,
  WITHDRAWN: 4
};

@Injectable()
export class PatTicketService {
  public constructor(
    @Inject(PAT_TICKET_CONFIG) private readonly config: PatTicketConfig,
    private readonly prismaService: PrismaService
  ) {}

  /** Gives the tickets of the user: the open ones first, newest first */
  public async getTickets(userId: string): Promise<PatTradeTicketsResponse> {
    const rows = await this.prismaService.patTradeTicket.findMany({
      orderBy: [{ updatedAt: 'desc' }, { key: 'asc' }],
      where: { userId }
    });

    const accountNames = await this.getAccountNames(userId);

    const tickets = rows
      .map((row) => {
        return toTradeTicket(row, accountNames);
      })
      .sort((a, b) => {
        return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      });

    return { tickets };
  }

  public async getTicket({
    key,
    userId
  }: {
    key: string;
    userId: string;
  }): Promise<PatTradeTicket> {
    const row = await this.prismaService.patTradeTicket.findUnique({
      where: { userId_key: { key, userId } }
    });

    if (!row) {
      throw new NotFoundException(`No ticket ${key}`);
    }

    return toTradeTicket(row, await this.getAccountNames(userId));
  }

  /**
   * Publishes the ticket as PROPOSED, or replaces its content while it is
   * PROPOSED. The revision rises only if the content changed.
   */
  public async upsertTicket({
    data,
    key,
    userId
  }: {
    data: UpsertPatTradeTicketDto;
    key: string;
    userId: string;
  }): Promise<PatTradeTicketUpsertResponse> {
    const content: PatTicketContent = {
      citations: data.citations.map(({ label, noteKey, url }) => {
        return {
          label,
          ...(noteKey ? { noteKey } : {}),
          ...(url ? { url } : {})
        };
      }),
      executionNotes: data.executionNotes ?? '',
      legs: data.legs.map((leg) => {
        return {
          accountId: leg.accountId,
          action: leg.action,
          dataSource: leg.dataSource,
          ...(leg.limitPrice !== undefined
            ? { limitPrice: leg.limitPrice }
            : {}),
          ...(leg.note ? { note: leg.note } : {}),
          orderType: leg.orderType,
          sizing: {
            type: leg.sizing.type,
            ...(leg.sizing.value !== undefined
              ? { value: leg.sizing.value }
              : {})
          },
          symbol: leg.symbol,
          timeInForce: leg.timeInForce
        };
      }),
      reasoning: data.reasoning,
      summary: data.summary,
      title: data.title
    };

    const problems = [
      ...getTicketProblems(content),
      ...(await this.getAccountProblems({ legs: content.legs, userId })),
      ...(await this.getCitationProblems({
        citations: content.citations,
        userId
      }))
    ];

    if (problems.length > 0) {
      throw new BadRequestException(problems);
    }

    const sha256 = getTicketContentHash(content);

    const values = {
      citations: content.citations as unknown as Prisma.InputJsonValue,
      executionNotes: content.executionNotes,
      legs: content.legs as unknown as Prisma.InputJsonValue,
      reasoning: content.reasoning,
      sha256,
      summary: content.summary,
      title: content.title
    };

    const existing = await this.prismaService.patTradeTicket.findUnique({
      select: { revision: true, sha256: true, status: true },
      where: { userId_key: { key, userId } }
    });

    if (!existing) {
      const { revision } = await this.prismaService.patTradeTicket.create({
        data: { ...values, key, status: 'PROPOSED', userId },
        select: { revision: true }
      });

      return {
        changed: true,
        created: true,
        key,
        revision,
        sha256,
        status: 'PROPOSED'
      };
    }

    if (existing.status !== 'PROPOSED') {
      throw new ConflictException(
        `Ticket ${key} is ${existing.status} and no longer changes. Publish the new proposal under a new key.`
      );
    }

    if (existing.sha256 === sha256) {
      return {
        changed: false,
        created: false,
        key,
        revision: existing.revision,
        sha256,
        status: 'PROPOSED'
      };
    }

    const { count } = await this.prismaService.patTradeTicket.updateMany({
      data: { ...values, revision: { increment: 1 } },
      where: { key, sha256: existing.sha256, status: 'PROPOSED', userId }
    });

    if (count === 0) {
      throw new ConflictException(
        `Ticket ${key} changed in the meantime. Read it and publish again.`
      );
    }

    return {
      changed: true,
      created: false,
      key,
      revision: existing.revision + 1,
      sha256,
      status: 'PROPOSED'
    };
  }

  /** Pat approves or rejects the revision which Pat read */
  public async decide({
    data,
    key,
    userId
  }: {
    data: DecidePatTradeTicketDto;
    key: string;
    userId: string;
  }) {
    const ticket = await this.getTicket({ key, userId });

    if (ticket.status !== 'PROPOSED') {
      throw new ConflictException(`Ticket ${key} is already ${ticket.status}`);
    }

    if (ticket.sha256 !== data.sha256) {
      throw new ConflictException(
        `Ticket ${key} changed after it was opened (now revision ${ticket.revision}). Reload it and decide again.`
      );
    }

    if (data.decision === 'APPROVED') {
      // The list of the accounts can have changed since the ticket was published
      const problems = await this.getAccountProblems({
        legs: ticket.legs,
        userId
      });

      if (problems.length > 0) {
        throw new ConflictException(problems);
      }
    }

    await this.transition({
      data: {
        decidedAt: new Date(),
        decidedSha256: data.sha256,
        decisionNote: data.note?.trim() || null,
        status: data.decision
      },
      from: 'PROPOSED',
      key,
      sha256: data.sha256,
      userId
    });

    return this.getTicket({ key, userId });
  }

  /** Pat placed the orders of an approved ticket at the broker */
  public async markPlaced({
    data,
    key,
    userId
  }: {
    data: PatTradeTicketNoteDto;
    key: string;
    userId: string;
  }) {
    const ticket = await this.getTicket({ key, userId });

    if (ticket.status !== 'APPROVED') {
      throw new ConflictException(
        `Ticket ${key} is ${ticket.status}; only an APPROVED ticket can be placed`
      );
    }

    await this.transition({
      data: {
        placedAt: new Date(),
        placedNote: data.note?.trim() || null,
        status: 'PLACED'
      },
      from: 'APPROVED',
      key,
      userId
    });

    return this.getTicket({ key, userId });
  }

  /** Claude takes back a proposal, e.g. because a newer one replaces it */
  public async withdraw({
    data,
    key,
    userId
  }: {
    data: PatTradeTicketNoteDto;
    key: string;
    userId: string;
  }) {
    const ticket = await this.getTicket({ key, userId });

    if (ticket.status !== 'PROPOSED') {
      throw new ConflictException(
        `Ticket ${key} is ${ticket.status}; only a PROPOSED ticket can be withdrawn`
      );
    }

    await this.transition({
      data: {
        status: 'WITHDRAWN',
        withdrawnAt: new Date(),
        withdrawnNote: data.note?.trim() || null
      },
      from: 'PROPOSED',
      key,
      userId
    });

    return this.getTicket({ key, userId });
  }

  /**
   * Changes the status only if the ticket is still in the status which the
   * caller checked, so that two decisions at once cannot both succeed
   */
  private async transition({
    data,
    from,
    key,
    sha256,
    userId
  }: {
    data: Prisma.PatTradeTicketUpdateManyMutationInput;
    from: PatTicketStatus;
    key: string;
    sha256?: string;
    userId: string;
  }) {
    const { count } = await this.prismaService.patTradeTicket.updateMany({
      data,
      where: { key, status: from, userId, ...(sha256 ? { sha256 } : {}) }
    });

    if (count === 0) {
      throw new ConflictException(
        `Ticket ${key} changed in the meantime. Reload it.`
      );
    }
  }

  private async getAccountNames(userId: string) {
    const accounts = await this.prismaService.account.findMany({
      select: { id: true, name: true },
      where: { userId }
    });

    return new Map(
      accounts.map(({ id, name }) => {
        return [id, name ?? null];
      })
    );
  }

  private async getAccountProblems({
    legs,
    userId
  }: {
    legs: { accountId: string }[];
    userId: string;
  }) {
    const accountNames = await this.getAccountNames(userId);

    return legs.flatMap(({ accountId }, index) => {
      const leg = `Leg ${index + 1}`;

      if (!accountNames.has(accountId)) {
        return [`${leg}: no account ${accountId} of this user`];
      }

      if (!this.config.accountIds.includes(accountId)) {
        return [
          `${leg}: account ${accountNames.get(accountId) ?? accountId} is not in PAT_TICKET_ACCOUNT_IDS, the accounts which tickets may trade in`
        ];
      }

      return [];
    });
  }

  private async getCitationProblems({
    citations,
    userId
  }: {
    citations: { noteKey?: string }[];
    userId: string;
  }) {
    const noteKeys = [
      ...new Set(
        citations.flatMap(({ noteKey }) => {
          return noteKey ? [noteKey] : [];
        })
      )
    ];

    if (noteKeys.length === 0) {
      return [];
    }

    const notes = await this.prismaService.patResearchNote.findMany({
      select: { key: true },
      where: { key: { in: noteKeys }, userId }
    });

    const publishedKeys = new Set(
      notes.map(({ key }) => {
        return key;
      })
    );

    return noteKeys
      .filter((noteKey) => {
        return !publishedKeys.has(noteKey);
      })
      .map((noteKey) => {
        return `Citation of ${noteKey}: no research note with this key; publish it first`;
      });
  }
}
