/**
 * Fork (prob32/ghostfolio_PSR): research notes of the Research tab of the
 * portfolio. Claude publishes decision memos, reports and the strategy
 * framework here through the full API tools, which keep a dry run and an
 * entry of the audit log for each write. A publish with unchanged content
 * keeps the revision, so publishing again is harmless.
 */
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import type {
  PatResearchListResponse,
  PatResearchNote,
  PatResearchUpsertResponse
} from '@ghostfolio/common/pat/research';

import { Injectable } from '@nestjs/common';

import { UpsertPatResearchNoteDto } from './research.dto';
import {
  getResearchContentHash,
  normalizeAsOf,
  PatResearchContent,
  toResearchNote,
  toResearchNoteSummary
} from './research.helper';

@Injectable()
export class PatResearchService {
  public constructor(private readonly prismaService: PrismaService) {}

  /** Gives the notes of the user without their bodies, newest first */
  public async getNotes(userId: string): Promise<PatResearchListResponse> {
    const rows = await this.prismaService.patResearchNote.findMany({
      omit: { body: true, sha256: true },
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

    if (!existing) {
      const created = await this.prismaService.patResearchNote.create({
        data: { ...values, key, userId },
        select: { revision: true }
      });

      return {
        changed: true,
        created: true,
        key,
        revision: created.revision,
        sha256
      };
    }

    if (existing.sha256 === sha256) {
      return {
        changed: false,
        created: false,
        key,
        revision: existing.revision,
        sha256
      };
    }

    const { revision } = await this.prismaService.patResearchNote.update({
      data: { ...values, revision: { increment: 1 } },
      select: { revision: true },
      where: { userId_key: { key, userId } }
    });

    return { changed: true, created: false, key, revision, sha256 };
  }

  /** Deletes the note and tells whether it existed */
  public async deleteNote({ key, userId }: { key: string; userId: string }) {
    const { count } = await this.prismaService.patResearchNote.deleteMany({
      where: { key, userId }
    });

    return count > 0;
  }
}
