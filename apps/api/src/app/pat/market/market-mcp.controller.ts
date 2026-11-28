/**
 * Fork (prob32/ghostfolio_PSR): read-only tools of the model context protocol
 * for the market data of any ticker, held or not. They need the scope to read
 * the watchlist, which every access of the type MCP has, and they read public
 * market data only, never the portfolio.
 */
import { Impersonation } from '@ghostfolio/api/decorators/impersonation.decorator';
import { RequiresScopeOfAccess } from '@ghostfolio/api/decorators/requires-scope-of-access.decorator';
import { McpToolExceptionFilter } from '@ghostfolio/api/filters/mcp-tool-exception.filter';
import { scopes } from '@ghostfolio/common/scopes';
import type { ImpersonationContext } from '@ghostfolio/common/types';

import { UseFilters } from '@nestjs/common';
import { Payload } from '@nestjs/microservices';
import { McpController, Tool } from '@rekog/mcp-nest';
import { z } from 'zod';

import {
  GET_TICKER_HISTORY_PARAMETERS,
  GET_TICKER_PROFILE_PARAMETERS,
  LOOKUP_TICKER_PARAMETERS,
  MAX_TICKERS
} from './market.schemas';
import { PatMarketService } from './market.service';

@McpController()
@UseFilters(McpToolExceptionFilter)
export class PatMarketMcpController {
  public constructor(private readonly patMarketService: PatMarketService) {}

  @RequiresScopeOfAccess(scopes.watchlistRead)
  @Tool({
    annotations: {
      openWorldHint: true,
      readOnlyHint: true,
      title: 'Look up ticker'
    },
    description: `Searches stocks, ETFs, mutual funds, indices and cryptocurrencies by name, symbol or ISIN, whether the user holds them or not, and gives at most ${MAX_TICKERS} candidates. Pass the symbol and the dataSource of a candidate unchanged to get-ticker-profile or get-ticker-history.`,
    name: 'lookup-ticker',
    parameters: LOOKUP_TICKER_PARAMETERS
  })
  public async lookupTicker(
    @Impersonation() { userId }: ImpersonationContext,
    @Payload() parameters: z.infer<typeof LOOKUP_TICKER_PARAMETERS>
  ) {
    return this.patMarketService.lookupTicker({ ...parameters, userId });
  }

  @RequiresScopeOfAccess(scopes.watchlistRead)
  @Tool({
    annotations: {
      openWorldHint: true,
      readOnlyHint: true,
      title: 'Get ticker profile'
    },
    description:
      'Gives the profile of any ticker from the data provider: name, currency, asset class and sub class, sectors and countries with their weights, and for an ETF or a mutual fund its largest holdings with their weights (Yahoo Finance gives about 10). A weight is a fraction, 0.25 is 25%. Use it to compare an asset with the holdings of the portfolio, for example the overlap of two funds.',
    name: 'get-ticker-profile',
    parameters: GET_TICKER_PROFILE_PARAMETERS
  })
  public async getTickerProfile(
    @Payload() parameters: z.infer<typeof GET_TICKER_PROFILE_PARAMETERS>
  ) {
    return this.patMarketService.getTickerProfile(parameters);
  }

  @RequiresScopeOfAccess(scopes.watchlistRead)
  @Tool({
    annotations: {
      openWorldHint: true,
      readOnlyHint: true,
      title: 'Get ticker history'
    },
    description:
      'Gives the price history of any ticker in a date range with statistics from the daily closing prices: price return, annualized price return (for a range of a year or more), annualized volatility, maximum drawdown with its dates, high, low and the change from the high. The prices are adjusted for splits but not for dividends, hence the dividends per share in the range and the trailing 12-month dividend yield are given separately. Ratios are fractions, -0.25 is -25%. The prices are in the currency of the ticker.',
    name: 'get-ticker-history',
    parameters: GET_TICKER_HISTORY_PARAMETERS
  })
  public async getTickerHistory(
    @Payload() parameters: z.infer<typeof GET_TICKER_HISTORY_PARAMETERS>
  ) {
    return this.patMarketService.getTickerHistory(parameters);
  }
}
