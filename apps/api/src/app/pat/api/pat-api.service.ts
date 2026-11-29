/**
 * Fork (prob32/ghostfolio_PSR): the full API tools. A tool runs only for an
 * access of the type MCP whose alias is one of PAT_API_ACCESS_ALIASES, and it
 * calls the REST API as the user who granted the access. Hence the tools
 * reach every route which that user reaches in the app, with the same
 * permissions and validation, and nothing more. Guardrails:
 *
 * - A read (GET) runs at once.
 * - A write runs as a dry run unless dryRun is false. A dry run sends nothing,
 *   except to a route which validates on its own with dryRun=true (import).
 * - A write which runs needs a reason. Before it is sent, an export of the
 *   portfolio is kept as a backup, and without a backup it is not sent.
 * - A write whose effect the backup cannot undo, or which removes many records
 *   at once, needs its method and path once more in confirm.
 * - Each write and each dry run gets an entry in the audit log.
 * - Routes of credentials are refused, so that no token reaches a transcript,
 *   and secrets in responses are replaced.
 * - Bulk gathers of market data are refused in favor of the paced
 *   gather-symbol-history.
 *
 * Ghostfolio tracks a portfolio and cannot move money or place a trade, hence
 * the worst case of a wrong write is a wrong ledger, which a backup restores.
 */
import { CallerFacingError } from '@ghostfolio/api/errors/caller-facing.error';
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import type { ImpersonationContext } from '@ghostfolio/common/types';

import { Inject, Injectable } from '@nestjs/common';

import { PatApiClientService } from './pat-api-client.service';
import { PatApiJournalService } from './pat-api-journal.service';
import { PatApiRouteCatalogService } from './pat-api-route-catalog.service';
import { PatApiConfig } from './pat-api.config';
import { PAT_API_CONFIG } from './pat-api.constants';
import {
  ApiMethod,
  getRouteKey,
  getRoutePolicy,
  limitResponse,
  matchApiRoute,
  normalizeApiPath,
  redactSecrets
} from './pat-api.helper';

export interface PatApiCaller {
  accessAlias: string;
  userId: string;
}

export const MIN_REASON_LENGTH = 10;

@Injectable()
export class PatApiService {
  public constructor(
    @Inject(PAT_API_CONFIG) private readonly config: PatApiConfig,
    private readonly patApiClientService: PatApiClientService,
    private readonly patApiJournalService: PatApiJournalService,
    private readonly patApiRouteCatalogService: PatApiRouteCatalogService,
    private readonly prismaService: PrismaService
  ) {}

  /**
   * Gives the caller of a tool if its access may use the full API
   */
  public async getCaller({
    accessId,
    userId
  }: Pick<ImpersonationContext, 'accessId' | 'userId'>): Promise<PatApiCaller> {
    if (!this.config.enabled) {
      throw new CallerFacingError(
        this.config.problems.length > 0
          ? `The full API tools are off: ${this.config.problems.join('; ')}`
          : 'The full API tools are off. Set PAT_API_ACCESS_ALIASES on the server to the alias of the access.'
      );
    }

    const access = accessId
      ? await this.prismaService.access.findUnique({
          select: { alias: true, type: true, userId: true },
          where: { id: accessId }
        })
      : undefined;

    const accessAlias = access?.alias?.trim();

    if (
      access?.type !== 'MCP' ||
      access.userId !== userId ||
      !accessAlias ||
      !this.config.accessAliases.includes(accessAlias)
    ) {
      throw new CallerFacingError(
        'This access may not use the full API. Its alias has to be listed in PAT_API_ACCESS_ALIASES on the server.'
      );
    }

    return { accessAlias, userId };
  }

  public async call(
    caller: PatApiCaller,
    {
      body,
      confirm,
      dryRun,
      maxResponseChars,
      method,
      path,
      query = {},
      reason
    }: {
      body?: unknown;
      confirm?: string;
      dryRun?: boolean;
      maxResponseChars: number;
      method: ApiMethod;
      path: string;
      query?: Record<string, boolean | number | string | string[]>;
      reason?: string;
    }
  ) {
    let normalizedPath: ReturnType<typeof normalizeApiPath>;

    try {
      normalizedPath = normalizeApiPath(path);
    } catch (error) {
      throw new CallerFacingError(`The path is invalid: ${error.message}`);
    }

    const match = matchApiRoute(
      this.patApiRouteCatalogService.getRoutes(),
      method,
      normalizedPath.segments
    );

    if (!match) {
      throw new CallerFacingError(
        `Ghostfolio has no route ${method} ${normalizedPath.path}. list-ghostfolio-api-routes lists the routes.`
      );
    }

    const route = getRouteKey({ method, path: match.route.path });
    const policy = getRoutePolicy(match.route);

    if (policy.kind === 'refused') {
      throw new CallerFacingError(policy.message);
    }

    const request = {
      body,
      method,
      baseUrl: this.config.baseUrl,
      path: normalizedPath.path,
      query: { ...normalizedPath.query, ...query },
      userId: caller.userId
    };

    if (policy.kind === 'read') {
      const readResponse = await this.send(request);

      return {
        route: `${method} ${match.route.path}`,
        statusCode: readResponse.statusCode,
        ...limitResponse(redactSecrets(readResponse.body), maxResponseChars)
      };
    }

    const confirmation = `${method} ${normalizedPath.path}`;

    const auditEntry = {
      body,
      method,
      reason,
      route,
      accessAlias: caller.accessAlias,
      path: normalizedPath.path,
      query: request.query,
      userId: caller.userId
    };

    if (dryRun ?? true) {
      if (policy.nativeDryRun) {
        const validation = await this.send({
          ...request,
          query: { ...request.query, dryRun: 'true' }
        });

        return {
          auditId: await this.patApiJournalService.record({
            ...auditEntry,
            dryRun: true,
            durationMs: validation.durationMs,
            statusCode: validation.statusCode
          }),
          dryRun: true,
          route: `${method} ${match.route.path}`,
          statusCode: validation.statusCode,
          ...limitResponse(redactSecrets(validation.body), maxResponseChars),
          next:
            validation.statusCode < 400
              ? 'Ghostfolio validated the call with dryRun=true and stored nothing. Call again with dryRun false and a reason to execute it.'
              : 'Ghostfolio refused the call and stored nothing. Fix it before you execute it.'
        };
      }

      return {
        auditId: await this.patApiJournalService.record({
          ...auditEntry,
          dryRun: true
        }),
        dryRun: true,
        permission: match.route.permission,
        route: `${method} ${match.route.path}`,
        wouldSend: {
          body,
          method,
          path: normalizedPath.path,
          query: request.query
        },
        ...(policy.irreversible && { confirmRequired: confirmation }),
        next: `Nothing was sent. To execute it, call again with dryRun false and a reason${
          policy.irreversible ? `, and confirm "${confirmation}"` : ''
        }. An export of the portfolio is kept as a backup before it is sent.`
      };
    }

    const reasonOfWrite = this.getReasonOfWrite(reason);

    if (policy.irreversible && confirm?.trim() !== confirmation) {
      throw new CallerFacingError(
        `The backup cannot undo this write, or it removes many records at once. To execute it, pass confirm "${confirmation}".`
      );
    }

    let backup: Awaited<ReturnType<PatApiService['takeBackup']>>;

    try {
      backup = await this.takeBackup(caller, {
        reason: `Before ${confirmation}: ${reasonOfWrite}`
      });
    } catch (error) {
      await this.patApiJournalService.record({
        ...auditEntry,
        dryRun: false,
        error: `The backup failed: ${error.message}`
      });

      throw new CallerFacingError(
        'The backup of the portfolio failed, hence the write was not sent'
      );
    }

    let response: Awaited<ReturnType<PatApiClientService['send']>>;

    try {
      response = await this.patApiClientService.send(request);
    } catch (error) {
      await this.patApiJournalService.record({
        ...auditEntry,
        backupId: backup.id,
        dryRun: false,
        error: error.message
      });

      throw new CallerFacingError(
        `The call failed before Ghostfolio answered: ${error.message}. Check the data before you call again.`
      );
    }

    const auditId = await this.patApiJournalService.record({
      ...auditEntry,
      backupId: backup.id,
      dryRun: false,
      durationMs: response.durationMs,
      statusCode: response.statusCode
    });

    return {
      auditId,
      backup,
      dryRun: false,
      route: `${method} ${match.route.path}`,
      statusCode: response.statusCode,
      ...limitResponse(redactSecrets(response.body), maxResponseChars)
    };
  }

  public async createBackup(
    caller: PatApiCaller,
    { reason }: { reason: string }
  ) {
    try {
      return await this.takeBackup(caller, { reason });
    } catch (error) {
      if (error instanceof CallerFacingError) {
        throw error;
      }

      throw new CallerFacingError(`The backup failed: ${error.message}`);
    }
  }

  public async getAuditLog(
    caller: PatApiCaller,
    { limit, withDryRuns }: { limit: number; withDryRuns: boolean }
  ) {
    const entries = await this.patApiJournalService.getAuditLog({
      limit,
      withDryRuns,
      userId: caller.userId
    });

    return { entries };
  }

  public async getBackup(
    caller: PatApiCaller,
    { id, maxResponseChars }: { id: string; maxResponseChars: number }
  ) {
    const backup = await this.patApiJournalService.getBackup({
      id,
      userId: caller.userId
    });

    if (!backup) {
      throw new CallerFacingError(
        'The backup is unknown. list-ghostfolio-backups lists the backups.'
      );
    }

    const { data, ...metadata } = backup;

    return {
      ...metadata,
      restore:
        'To restore activities, send the accounts, activities, platforms and tags of the backup to POST /v1/import, first as a dry run. An activity equal to one in the portfolio is skipped.',
      ...limitResponse(data, maxResponseChars)
    };
  }

  /**
   * Gives the reason of a write which runs, which has to name the change and
   * its approval
   */
  public getReasonOfWrite(reason?: string) {
    const value = reason?.trim() ?? '';

    if (value.length < MIN_REASON_LENGTH) {
      throw new CallerFacingError(
        `A write needs a reason of at least ${MIN_REASON_LENGTH} characters, e.g. the change and who approved it`
      );
    }

    return value;
  }

  public listRoutes({ filter, method }: { filter?: string; method?: string }) {
    const needle = filter?.trim().toLowerCase();

    const routes = this.patApiRouteCatalogService
      .getRoutes()
      .filter((route) => {
        return (
          (!method || route.method === method) &&
          (!needle || route.path.toLowerCase().includes(needle))
        );
      })
      .map((route) => {
        const policy = getRoutePolicy(route);

        return {
          permission: route.permission,
          policy:
            policy.kind === 'write'
              ? policy.irreversible
                ? 'write (dry run first, confirm needed)'
                : policy.nativeDryRun
                  ? 'write (dry run validates in Ghostfolio)'
                  : 'write (dry run first)'
              : policy.kind,
          route: `${route.method} /api${route.path}`
        };
      });

    return { count: routes.length, routes };
  }

  public async listBackups(caller: PatApiCaller, { limit }: { limit: number }) {
    return {
      backups: await this.patApiJournalService.listBackups({
        limit,
        userId: caller.userId
      })
    };
  }

  /**
   * Keeps an export of the portfolio of the caller as a backup
   */
  public async takeBackup(
    caller: PatApiCaller,
    { reason }: { reason: string }
  ) {
    const response = await this.patApiClientService.send({
      baseUrl: this.config.baseUrl,
      method: 'GET',
      path: '/v1/export',
      userId: caller.userId
    });

    if (response.statusCode !== 200 || !response.body) {
      throw new Error(
        `The export answered with the status ${response.statusCode}`
      );
    }

    return this.patApiJournalService.createBackup({
      reason,
      data: response.body,
      userId: caller.userId
    });
  }

  private async send(request: Parameters<PatApiClientService['send']>[0]) {
    try {
      return await this.patApiClientService.send(request);
    } catch (error) {
      throw new CallerFacingError(
        `The call to ${request.method} ${request.path} failed: ${error.message}`
      );
    }
  }
}
