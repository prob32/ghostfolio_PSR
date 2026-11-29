/**
 * Fork (prob32/ghostfolio_PSR): research notes of the Research tab of the
 * portfolio. Claude publishes decision memos, reports and the strategy
 * framework here through the full API tools, which keep a dry run and an
 * entry of the audit log for each write. A publish with unchanged content
 * keeps the revision, so publishing again is harmless. Every revision is
 * kept in PatResearchNoteRevision, as the export of the portfolio, which the
 * tools keep as a backup, holds no research.
 */
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import type {
  PatResearchListResponse,
  PatResearchNote,
  PatResearchNoteRevision,
  PatResearchUpsertResponse
} from '@ghostfolio/common/pat/research';

import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { UpsertPatResearchNoteDto } from './research.dto';
import {
  getResearchContentHash,
  normalizeAsOf,
  PatResearchContent,
  toConflictIfRaced,
  toResearchNote,
  toResearchNoteRevision,
  toResearchNoteSummary
} from './research.helper';
import { parseCitations } from './ticket.helper';

@Injectable()
export class PatResearchService {
  public constructor(private readonly prismaService: PrismaService) {}

  /** Gives the notes of the user without their bodies, newest first */
  public async getNotes(userId: string): Promise<PatResearchListResponse> {
    const rows = await this.prismaService.patResearchNote.findMany({
      omit: { body: true },
      orderBy: [{ updatedAt: 'desc' }, { key: 'asc' }],
      where: { userId }
    });

    return { notes: rows.map(toResearchNoteSummary) };
  }

  public async getNote({
    key,
    userId
  }: {
    key: string;
    userId: string;
  }): Promise<PatResearchNote | undefined> {
    const row = await this.prismaService.patResearchNote.findUnique({
      where: { userId_key: { key, userId } }
    });

    return row ? toResearchNote(row) : undefined;
  }

  /**
   * Creates the note or replaces its content. The revision rises only if the
   * content changed.
   */
  public async upsertNote({
    data,
    key,
    userId
  }: {
    data: UpsertPatResearchNoteDto;
    key: string;
    userId: string;
  }): Promise<PatResearchUpsertResponse> {
    const content: PatResearchContent = {
      asOf: normalizeAsOf(data.asOf),
      body: data.body,
      holdings: (data.holdings ?? []).map(({ dataSource, symbol }) => {
        return { dataSource, symbol };
      }),
      kind: data.kind,
      links: (data.links ?? []).map(({ label, url }) => {
        return { label, url };
      }),
      source: data.source ?? null,
      status: data.status ?? null,
      summary: data.summary,
      title: data.title
    };

    const sha256 = getResearchContentHash(content);

    const values = {
      ...content,
      asOf: content.asOf ? new Date(content.asOf) : null,
      holdings: content.holdings.map((holding) => {
        return { ...holding };
      }),
      links: content.links.map((link) => {
        return { ...link };
      }),
      sha256
    };

    const existing = await this.prismaService.patResearchNote.findUnique({
      select: { revision: true, sha256: true },
      where: { userId_key: { key, userId } }
    });

    if (existing?.sha256 === sha256) {
      return {
        changed: false,
        created: false,
        key,
        revision: existing.revision,
        sha256
      };
    }

    // A note published again after a delete continues its revisions
    const revision = existing
      ? existing.revision + 1
      : ((
          await this.prismaService.patResearchNoteRevision.findFirst({
            orderBy: { revision: 'desc' },
            select: { revision: true },
            where: { key, userId }
          })
        )?.revision ?? 0) + 1;

    try {
      await this.prismaService.$transaction(async (transaction) => {
        if (existing) {
          const { count } = await transaction.patResearchNote.updateMany({
            data: { ...values, revision },
            where: { key, sha256: existing.sha256, userId }
          });

          if (count === 0) {
            throw new ConflictException(
              `Note ${key} changed in the meantime. Read it and publish again.`
            );
          }
        } else {
          await transaction.patResearchNote.create({
            data: { ...values, key, revision, userId }
          });
        }

        await transaction.patResearchNoteRevision.create({
          data: {
            content: { ...content } as unknown as Prisma.InputJsonValue,
            key,
            revision,
            sha256,
            userId
          }
        });
      });
    } catch (error) {
      throw toConflictIfRaced(error, `Note ${key}`);
    }

    return { changed: true, created: !existing, key, revision, sha256 };
  }

  /** Gives the note as it was at the revision, also after a delete */
  public async getNoteRevision({
    key,
    revision,
    userId
  }: {
    key: string;
    revision: number;
    userId: string;
  }): Promise<PatResearchNoteRevision | undefined> {
    const row = await this.prismaService.patResearchNoteRevision.findUnique({
      where: { userId_key_revision: { key, revision, userId } }
    });

    return row ? toResearchNoteRevision(row) : undefined;
  }

  /**
   * Deletes the note and tells whether it existed. Its revisions stay. A
   * note which an open or approved ticket cites is not deleted, as Pat
   * decides that ticket by it.
   */
  public async deleteNote({ key, userId }: { key: string; userId: string }) {
    // A ticket published between this check and the delete fails safe: it
    // cannot be approved while its cited note is missing (see decide)
    const citingTickets = (
      await this.prismaService.patTradeTicket.findMany({
        select: { citations: true, key: true },
        where: { status: { in: ['APPROVED', 'PROPOSED'] }, userId }
      })
    ).filter(({ citations }) => {
      return parseCitations(citations).some(({ noteKey }) => {
        return noteKey === key;
      });
    });

    if (citingTickets.length > 0) {
      throw new ConflictException(
        `Note ${key} is cited by the open or approved tickets ${citingTickets
          .map((ticket) => {
            return ticket.key;
          })
          .join(', ')}. Withdraw them, or wait for Pat's decision, first.`
      );
    }

    const { count } = await this.prismaService.patResearchNote.deleteMany({
      where: { key, userId }
    });

    return count > 0;
  }
}
