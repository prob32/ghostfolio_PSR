import { REQUIRES_SCOPE_KEY } from '@ghostfolio/api/decorators/requires-scope.decorator';
import { CallerFacingError } from '@ghostfolio/api/errors/caller-facing.error';
import { McpToolExceptionFilter } from '@ghostfolio/api/filters/mcp-tool-exception.filter';
import { scopes } from '@ghostfolio/common/scopes';
import type { ImpersonationContext } from '@ghostfolio/common/types';

import { EXCEPTION_FILTERS_METADATA } from '@nestjs/common/constants';
import { MCP_TOOL_METADATA_KEY, ToolMetadata } from '@rekog/mcp-nest';

import { PatApiMcpController } from './pat-api-mcp.controller';

const methodsByName = PatApiMcpController.prototype as unknown as Record<
  string,
  object
>;

function getToolMethodNames() {
  return Object.getOwnPropertyNames(PatApiMcpController.prototype).filter(
    (methodName) => {
      return Boolean(
        Reflect.getMetadata(MCP_TOOL_METADATA_KEY, methodsByName[methodName])
      );
    }
  );
}

function getTool(methodName: string) {
  return Reflect.getMetadata(
    MCP_TOOL_METADATA_KEY,
    methodsByName[methodName]
  ) as ToolMetadata;
}

const impersonation = {
  accessId: 'access-1',
  isActive: true,
  scopes: [],
  userId: 'user-1',
  userSettings: {}
} as ImpersonationContext;

describe('PatApiMcpController', () => {
  it('has the eight tools of the full API', () => {
    expect(
      getToolMethodNames()
        .map((methodName) => {
          return getTool(methodName).name;
        })
        .sort()
    ).toEqual([
      'call-ghostfolio-api',
      'create-ghostfolio-backup',
      'gather-symbol-history',
      'get-gather-status',
      'get-ghostfolio-api-audit-log',
      'get-ghostfolio-backup',
      'list-ghostfolio-api-routes',
      'list-ghostfolio-backups'
    ]);
  });

  it('marks the tools which only read as read-only, and only those', () => {
    const readOnlyTools = getToolMethodNames()
      .map((methodName) => {
        return getTool(methodName);
      })
      .filter(({ annotations }) => {
        return annotations?.readOnlyHint;
      })
      .map(({ name }) => {
        return name;
      })
      .sort();

    expect(readOnlyTools).toEqual([
      'get-gather-status',
      'get-ghostfolio-api-audit-log',
      'get-ghostfolio-backup',
      'list-ghostfolio-api-routes',
      'list-ghostfolio-backups'
    ]);

    expect(getTool('callGhostfolioApi').annotations?.destructiveHint).toBe(
      true
    );
  });

  // Only an access with the permission "View and manage" lists the tools
  it('requires the scopes of an access which views and manages', () => {
    for (const methodName of getToolMethodNames()) {
      expect(
        Reflect.getMetadata(REQUIRES_SCOPE_KEY, methodsByName[methodName])
      ).toEqual([
        scopes.accountUpdate,
        scopes.activityCreate,
        scopes.portfolioReadValues
      ]);
    }
  });

  it('applies the filter of the exceptions of the tools', () => {
    expect(
      Reflect.getMetadata(EXCEPTION_FILTERS_METADATA, PatApiMcpController)
    ).toEqual([McpToolExceptionFilter]);
  });

  it('runs no tool for an access which may not use the full API', async () => {
    const patApiService = {
      call: jest.fn(),
      getAuditLog: jest.fn(),
      getCaller: jest
        .fn()
        .mockRejectedValue(new CallerFacingError('This access may not')),
      listRoutes: jest.fn()
    };

    const patGatherService = {
      getStatus: jest.fn(),
      preview: jest.fn(),
      start: jest.fn()
    };

    const controller = new PatApiMcpController(
      patApiService as never,
      patGatherService as never
    );

    await expect(
      controller.callGhostfolioApi(impersonation, {
        maxResponseChars: 1_000,
        method: 'GET',
        path: '/api/v1/user'
      })
    ).rejects.toThrow(CallerFacingError);

    await expect(
      controller.listGhostfolioApiRoutes(impersonation, {})
    ).rejects.toThrow(CallerFacingError);

    await expect(
      controller.gatherSymbolHistory(impersonation, {
        dryRun: false,
        reason: 'Backfill the history lost in the crash',
        symbols: [{ dataSource: 'YAHOO', symbol: 'AAPL' }]
      })
    ).rejects.toThrow(CallerFacingError);

    await expect(controller.getGatherStatus(impersonation, {})).rejects.toThrow(
      CallerFacingError
    );

    expect(patApiService.call).not.toHaveBeenCalled();
    expect(patApiService.listRoutes).not.toHaveBeenCalled();
    expect(patGatherService.start).not.toHaveBeenCalled();
    expect(patGatherService.getStatus).not.toHaveBeenCalled();
  });

  it('gathers only after a dry run is turned off and with a reason', async () => {
    const caller = { accessAlias: 'claude-ops', userId: 'user-1' };

    const patApiService = {
      getCaller: jest.fn().mockResolvedValue(caller),
      getReasonOfWrite: jest.fn().mockImplementation((reason?: string) => {
        if (!reason) {
          throw new CallerFacingError('A write needs a reason');
        }

        return reason;
      })
    };

    const patGatherService = {
      preview: jest.fn().mockResolvedValue({ dryRun: true }),
      start: jest.fn().mockResolvedValue({ id: 'run-1' })
    };

    const controller = new PatApiMcpController(
      patApiService as never,
      patGatherService as never
    );

    const symbols = [{ dataSource: 'YAHOO' as const, symbol: 'AAPL' }];

    await controller.gatherSymbolHistory(impersonation, {
      symbols,
      dryRun: true
    });

    expect(patGatherService.preview).toHaveBeenCalledWith({
      ...caller,
      symbols,
      startDate: undefined
    });
    expect(patGatherService.start).not.toHaveBeenCalled();

    await expect(
      controller.gatherSymbolHistory(impersonation, { symbols, dryRun: false })
    ).rejects.toThrow('A write needs a reason');

    await controller.gatherSymbolHistory(impersonation, {
      symbols,
      dryRun: false,
      reason: 'Backfill the history lost in the crash'
    });

    expect(patGatherService.start).toHaveBeenCalledWith({
      ...caller,
      symbols,
      reason: 'Backfill the history lost in the crash',
      startDate: undefined
    });
  });
});
