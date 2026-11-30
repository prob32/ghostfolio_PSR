/**
 * Fork (prob32/ghostfolio_PSR): the full API tools of the model context
 * protocol. The transport lists them only for an access of the type MCP with
 * the permission "View and manage", and each tool runs only if the alias of
 * the access is one of PAT_API_ACCESS_ALIASES as well. See PatApiService for
 * the guardrails and PatGatherService for the paced gathers.
 */
import { Impersonation } from '@ghostfolio/api/decorators/impersonation.decorator';
import { RequiresScopeOfAccess } from '@ghostfolio/api/decorators/requires-scope-of-access.decorator';
import { McpToolExceptionFilter } from '@ghostfolio/api/filters/mcp-tool-exception.filter';
import type { ImpersonationContext } from '@ghostfolio/common/types';

import { UseFilters } from '@nestjs/common';
import { Payload } from '@nestjs/microservices';
import { McpController, Tool } from '@rekog/mcp-nest';
import { z } from 'zod';

import { FULL_API_SCOPES, MAX_SYMBOLS_PER_RUN } from './pat-api.constants';
import {
  CALL_GHOSTFOLIO_API_PARAMETERS,
  CREATE_GHOSTFOLIO_BACKUP_PARAMETERS,
  GATHER_SYMBOL_HISTORY_PARAMETERS,
  GET_GATHER_STATUS_PARAMETERS,
  GET_GHOSTFOLIO_API_AUDIT_LOG_PARAMETERS,
  GET_GHOSTFOLIO_BACKUP_PARAMETERS,
  LIST_GHOSTFOLIO_API_ROUTES_PARAMETERS,
  LIST_GHOSTFOLIO_BACKUPS_PARAMETERS
} from './pat-api.schemas';
import { PatApiService } from './pat-api.service';
import { PatGatherService } from './pat-gather.service';

@McpController()
@UseFilters(McpToolExceptionFilter)
export class PatApiMcpController {
  public constructor(
    private readonly patApiService: PatApiService,
    private readonly patGatherService: PatGatherService
  ) {}

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
      title: 'Call Ghostfolio API'
    },
    description:
      'Calls any route of the REST API of Ghostfolio as the user who granted the access, with the permissions of that user, e.g. the admin routes of the market data, the asset profiles, the settings and the queue, the activities, accounts, platforms, tags, benchmarks, watchlist and the user settings. list-ghostfolio-api-routes lists the routes. A GET runs at once. A write (POST, PUT, PATCH, DELETE) is a dry run unless dryRun is false; to execute it, give a reason, and for a write the dry run marks with confirmRequired the confirmation as well. Before a write is sent, an export of the portfolio is kept as a backup. Each write and each dry run is written to the audit log. Routes of credentials are refused and secrets in responses are replaced. Bulk gathers of market data are refused, use gather-symbol-history. Ask the user before a write which changes many records.',
    name: 'call-ghostfolio-api',
    parameters: CALL_GHOSTFOLIO_API_PARAMETERS
  })
  public async callGhostfolioApi(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload() parameters: z.infer<typeof CALL_GHOSTFOLIO_API_PARAMETERS>
  ) {
    const caller = await this.patApiService.getCaller(impersonation);

    return this.patApiService.call(caller, parameters);
  }

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      openWorldHint: false,
      readOnlyHint: true,
      title: 'List Ghostfolio API routes'
    },
    description:
      'Lists the routes of the REST API of this Ghostfolio instance with the permission each needs and how call-ghostfolio-api treats it: read, write (dry run first), write with a confirmation, or refused. Filter by a part of the path and by the method.',
    name: 'list-ghostfolio-api-routes',
    parameters: LIST_GHOSTFOLIO_API_ROUTES_PARAMETERS
  })
  public async listGhostfolioApiRoutes(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload() parameters: z.infer<typeof LIST_GHOSTFOLIO_API_ROUTES_PARAMETERS>
  ) {
    await this.patApiService.getCaller(impersonation);

    return this.patApiService.listRoutes(parameters);
  }

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
      readOnlyHint: false,
      title: 'Gather symbol history'
    },
    description: `Gathers the historical market data of the given asset profiles, from their first activity on (or from startDate), one symbol at a time: it waits until the data gathering queue is idle and the memory of the server suffices, waits for each job to end, checks the stored prices and pauses between two symbols. It stops the remaining symbols if the memory stays short. Default is a dry run, which gives the stored market data of each symbol. With dryRun false and a reason it starts a run in the background and gives its id; follow it with get-gather-status. At most ${MAX_SYMBOLS_PER_RUN} symbols per run.`,
    name: 'gather-symbol-history',
    parameters: GATHER_SYMBOL_HISTORY_PARAMETERS
  })
  public async gatherSymbolHistory(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload() parameters: z.infer<typeof GATHER_SYMBOL_HISTORY_PARAMETERS>
  ) {
    const caller = await this.patApiService.getCaller(impersonation);

    return parameters.dryRun
      ? this.patGatherService.preview({
          ...caller,
          startDate: parameters.startDate,
          symbols: parameters.symbols
        })
      : this.patGatherService.start({
          ...caller,
          reason: this.patApiService.getReasonOfWrite(parameters.reason),
          startDate: parameters.startDate,
          symbols: parameters.symbols
        });
  }

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      openWorldHint: false,
      readOnlyHint: true,
      title: 'Get gather status'
    },
    description:
      'Gives the runs of gather-symbol-history with the state of each symbol (queued, running, done, partial, retrying, failed, not-gatherable, stopped, timeout) and its stored market data (first date, last date, days), the memory of the server and the counts of the data gathering queue.',
    name: 'get-gather-status',
    parameters: GET_GATHER_STATUS_PARAMETERS
  })
  public async getGatherStatus(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload() parameters: z.infer<typeof GET_GATHER_STATUS_PARAMETERS>
  ) {
    await this.patApiService.getCaller(impersonation);

    return this.patGatherService.getStatus(parameters);
  }

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      openWorldHint: false,
      readOnlyHint: true,
      title: 'Get Ghostfolio API audit log'
    },
    description:
      'Gives the latest entries of the audit log of the full API tools, the most recent first: each write and each dry run with its time, access, route, query, body (secrets replaced), reason, status, duration and backup.',
    name: 'get-ghostfolio-api-audit-log',
    parameters: GET_GHOSTFOLIO_API_AUDIT_LOG_PARAMETERS
  })
  public async getGhostfolioApiAuditLog(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload()
    parameters: z.infer<typeof GET_GHOSTFOLIO_API_AUDIT_LOG_PARAMETERS>
  ) {
    const caller = await this.patApiService.getCaller(impersonation);

    return this.patApiService.getAuditLog(caller, parameters);
  }

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: false,
      title: 'Create Ghostfolio backup'
    },
    description:
      'Keeps an export of the portfolio (accounts, activities, platforms, tags and settings) as a backup and gives its id and its SHA-256. An unchanged portfolio reuses its last backup. call-ghostfolio-api takes one before each write on its own; use this one before a series of writes.',
    name: 'create-ghostfolio-backup',
    parameters: CREATE_GHOSTFOLIO_BACKUP_PARAMETERS
  })
  public async createGhostfolioBackup(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload() parameters: z.infer<typeof CREATE_GHOSTFOLIO_BACKUP_PARAMETERS>
  ) {
    const caller = await this.patApiService.getCaller(impersonation);

    return this.patApiService.createBackup(caller, parameters);
  }

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      openWorldHint: false,
      readOnlyHint: true,
      title: 'List Ghostfolio backups'
    },
    description:
      'Lists the backups of the portfolio, the most recent first, with their time, reason, SHA-256 and size. The last 50 are kept.',
    name: 'list-ghostfolio-backups',
    parameters: LIST_GHOSTFOLIO_BACKUPS_PARAMETERS
  })
  public async listGhostfolioBackups(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload() parameters: z.infer<typeof LIST_GHOSTFOLIO_BACKUPS_PARAMETERS>
  ) {
    const caller = await this.patApiService.getCaller(impersonation);

    return this.patApiService.listBackups(caller, parameters);
  }

  @RequiresScopeOfAccess(...FULL_API_SCOPES)
  @Tool({
    annotations: {
      openWorldHint: false,
      readOnlyHint: true,
      title: 'Get Ghostfolio backup'
    },
    description:
      'Gives a backup of the portfolio, i.e. the export of Ghostfolio, which POST /api/v1/import can bring back.',
    name: 'get-ghostfolio-backup',
    parameters: GET_GHOSTFOLIO_BACKUP_PARAMETERS
  })
  public async getGhostfolioBackup(
    @Impersonation() impersonation: ImpersonationContext,
    @Payload() parameters: z.infer<typeof GET_GHOSTFOLIO_BACKUP_PARAMETERS>
  ) {
    const caller = await this.patApiService.getCaller(impersonation);

    return this.patApiService.getBackup(caller, parameters);
  }
}
