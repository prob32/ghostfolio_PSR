import { REQUIRES_SCOPE_KEY } from '@ghostfolio/api/decorators/requires-scope.decorator';
import { McpToolExceptionFilter } from '@ghostfolio/api/filters/mcp-tool-exception.filter';
import { scopes } from '@ghostfolio/common/scopes';

import { EXCEPTION_FILTERS_METADATA } from '@nestjs/common/constants';
import { MCP_TOOL_METADATA_KEY, ToolMetadata } from '@rekog/mcp-nest';

import { PatMarketMcpController } from './market-mcp.controller';

const methodsByName = PatMarketMcpController.prototype as unknown as Record<
  string,
  object
>;

function getToolMethodNames() {
  return Object.getOwnPropertyNames(PatMarketMcpController.prototype).filter(
    (methodName) => {
      return Boolean(
        Reflect.getMetadata(MCP_TOOL_METADATA_KEY, methodsByName[methodName])
      );
    }
  );
}

describe('PatMarketMcpController', () => {
  it('has the three market tools', () => {
    expect(getToolMethodNames().sort()).toEqual([
      'getTickerHistory',
      'getTickerProfile',
      'lookupTicker'
    ]);
  });

  // The tools must never change data
  it('marks every tool as read-only', () => {
    for (const methodName of getToolMethodNames()) {
      const { annotations } = Reflect.getMetadata(
        MCP_TOOL_METADATA_KEY,
        methodsByName[methodName]
      ) as ToolMetadata;

      expect(annotations?.readOnlyHint).toBe(true);
      expect(annotations?.destructiveHint).toBeFalsy();
    }
  });

  it('requires only the scope to read the watchlist', () => {
    for (const methodName of getToolMethodNames()) {
      expect(
        Reflect.getMetadata(REQUIRES_SCOPE_KEY, methodsByName[methodName])
      ).toEqual([scopes.watchlistRead]);
    }
  });

  it('applies the filter of the exceptions of the tools', () => {
    expect(
      Reflect.getMetadata(EXCEPTION_FILTERS_METADATA, PatMarketMcpController)
    ).toEqual([McpToolExceptionFilter]);
  });
});
