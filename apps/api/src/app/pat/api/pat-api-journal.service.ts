/**
 * Fork (prob32/ghostfolio_PSR): the audit log and the backups of the full API
 * tools. Each call which changes data, and each dry run of one, gets an entry
 * in the audit log. Before a write is sent, an export of the portfolio is kept
 * as a backup, which POST /v1/import can bring back. An unchanged portfolio
 * reuses its last backup, so that a series of writes keeps one copy per state.
 */
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';

import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { getExportFingerprint, redactSecrets } from './pat-api.helper';

/** Backups kept per user; the oldest are removed */
export const MAX_BACKUPS_PER_USER = 50;

/** Characters of a body which the audit log keeps */
const MAX_BODY_CHARS_IN_AUDIT_LOG = 20_000;

export interface PatApiAuditEntry {
  accessAlias: string;
  backupId?: string;
  body?: unknown;
  durationMs?: number;
  dryRun: boolean;
  error?: string;
  method: string;
  path: string;
  query?: unknown;
  reason?: string;
  route?: string;
  statusCode?: number;
  userId: string;
}

@Injectable()
export class PatApiJournalService {
  private readonly logger = new Logger(PatApiJournalService.name);

  public constructor(private readonly prismaService: PrismaService) {}

  public async createBackup({
    data,
    reason,
    userId
  }: {
    data: unknown;
    reason: string;
    userId: string;
  }) {
    const sha256 = getExportFingerprint(data);

    const latestBackup = await this.prismaService.patApiBackup.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, id: true, sha256: true, sizeBytes: true },
      where: { userId }
    });

    if (latestBackup?.sha256 === sha256) {
      return { ...latestBackup, reused: true };
    }

    const json = JSON.stringify(data);

    const backup = await this.prismaService.patApiBackup.create({
      data: {
        reason,
        sha256,
        userId,
        data: JSON.parse(json) as Prisma.InputJsonValue,
        sizeBytes: Buffer.byteLength(json)
      },
      select: { createdAt: true, id: true, sha256: true, sizeBytes: true }
    });

    await this.removeOldBackups({ userId });

    return { ...backup, reused: false };
  }

  public async getAuditLog({
    limit,
    userId,
    withDryRuns
  }: {
    limit: number;
    userId: string;
    withDryRuns: boolean;
  }) {
    return this.prismaService.patApiAuditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      where: { userId, ...(!withDryRuns && { dryRun: false }) }
    });
  }

  public async getBackup({ id, userId }: { id: string; userId: string }) {
    return this.prismaService.patApiBackup.findFirst({
      where: { id, userId }
    });
  }

  public async listBackups({
    limit,
    userId
  }: {
    limit: number;
    userId: string;
  }) {
    return this.prismaService.patApiBackup.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        createdAt: true,
        id: true,
        reason: true,
        sha256: true,
        sizeBytes: true
      },
      take: limit,
      where: { userId }
    });
  }

  /**
   * Writes an entry of the audit log. Secrets in the query and in the body are
   * replaced, and a large body is cut.
   */
  public async record(entry: PatApiAuditEntry) {
    const { id } = await this.prismaService.patApiAuditLog.create({
      data: {
        ...entry,
        body: toAuditJson(entry.body),
        query: toAuditJson(entry.query)
      },
      select: { id: true }
    });

    this.logger.log(
      `${entry.dryRun ? 'Dry run of' : 'Sent'} ${entry.method} ${entry.path} for the access ${entry.accessAlias}${
        entry.statusCode ? ` (status ${entry.statusCode})` : ''
      }${entry.error ? ` failed: ${entry.error}` : ''}, audit entry ${id}`
    );

    return id;
  }

  private async removeOldBackups({ userId }: { userId: string }) {
    const oldBackups = await this.prismaService.patApiBackup.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true },
      skip: MAX_BACKUPS_PER_USER,
      where: { userId }
    });

    if (oldBackups.length > 0) {
      await this.prismaService.patApiBackup.deleteMany({
        where: {
          id: {
            in: oldBackups.map(({ id }) => {
              return id;
            })
          }
        }
      });
    }
  }
}

function toAuditJson(value: unknown) {
  if (value === undefined || value === null) {
    return undefined;
  }

  const json = JSON.stringify(redactSecrets(value));

  if (json.length > MAX_BODY_CHARS_IN_AUDIT_LOG) {
    return {
      cut: true,
      text: json.slice(0, MAX_BODY_CHARS_IN_AUDIT_LOG),
      totalChars: json.length
    } as Prisma.InputJsonValue;
  }

  return JSON.parse(json) as Prisma.InputJsonValue;
}
