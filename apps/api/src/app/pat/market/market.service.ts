/**
 * Fork (prob32/ghostfolio_PSR): read-only market data of any ticker, for the
 * analysis of assets which the user does not hold. It reads through the data
 * providers of Ghostfolio and stores nothing.
 */
import { CallerFacingError } from '@ghostfolio/api/errors/caller-facing.error';
import {
  transformDataSourceInRequest,
  transformDataSourceInResponse
} from '@ghostfolio/api/helper/data-source.helper';
import { ConfigurationService } from '@ghostfolio/api/services/configuration/configuration.service';
import { DataProviderService } from '@ghostfolio/api/services/data-provider/data-provider.service';
import { SymbolService } from '@ghostfolio/api/services/symbol/symbol.service';
import { UserService } from '@ghostfolio/api/services/user/user.service';
import {
  DATE_FORMAT,
  getAssetProfileIdentifier
} from '@ghostfolio/common/helper';

import { Injectable } from '@nestjs/common';
import { DataSource } from '@prisma/client';
import { format, isAfter, min, parseISO, startOfDay, subYears } from 'date-fns';
import { z } from 'zod';

import {
  getDividendStatistics,
  getPriceStatistics,
  samplePrices,
  toPricePoints
} from './market.helper';
import {
  GET_TICKER_HISTORY_PARAMETERS,
  GET_TICKER_PROFILE_PARAMETERS,
  LOOKUP_TICKER_PARAMETERS,
  MAX_HISTORY_IN_YEARS,
  MAX_PRICE_POINTS,
  MAX_TICKERS
} from './market.schemas';

@Injectable()
export class PatMarketService {
  public constructor(
    private readonly configurationService: ConfigurationService,
    private readonly dataProviderService: DataProviderService,
    private readonly symbolService: SymbolService,
    private readonly userService: UserService
  ) {}

  public async lookupTicker({
    query,
    userId
  }: z.infer<typeof LOOKUP_TICKER_PARAMETERS> & { userId: string }) {
    const user = await this.userService.user({ id: userId });

    const { items } = await this.symbolService.lookup({
      query,
      user,
      includeIndices: true
    });

    const tickers = items
      .filter(({ dataProviderInfo, dataSource }) => {
        return dataSource && !dataProviderInfo?.isPremium;
      })
      .slice(0, MAX_TICKERS)
      .map(
        ({ assetClass, assetSubClass, currency, dataSource, name, symbol }) => {
          return {
            assetClass,
            assetSubClass,
            currency,
            name,
            symbol,
            dataSource: transformDataSourceInResponse({
              dataSource,
              configurationService: this.configurationService
            })
          };
        }
      );

    return { tickers };
  }

  public async getTickerProfile(
    parameters: z.infer<typeof GET_TICKER_PROFILE_PARAMETERS>
  ) {
    const { dataSource, symbol } = this.getAssetProfileIdentifier(parameters);

    const assetProfiles = await this.dataProviderService.getAssetProfiles([
      { dataSource, symbol }
    ]);

    const assetProfile =
      assetProfiles[getAssetProfileIdentifier({ dataSource, symbol })];

    if (!assetProfile?.currency && !assetProfile?.name) {
      throw new CallerFacingError(
        `No asset profile found for ${symbol}, use lookup-ticker to find the symbol`
      );
    }

    return {
      symbol,
      assetClass: assetProfile.assetClass,
      assetSubClass: assetProfile.assetSubClass,
      countries: assetProfile.countries ?? [],
      currency: assetProfile.currency,
      holdings: assetProfile.holdings ?? [],
      name: assetProfile.name,
      sectors: assetProfile.sectors ?? [],
      url: assetProfile.url
    };
  }

  public async getTickerHistory(
    parameters: z.infer<typeof GET_TICKER_HISTORY_PARAMETERS>
  ) {
    const { dataSource, symbol } = this.getAssetProfileIdentifier(parameters);
    const { interval } = parameters;

    const today = startOfDay(new Date());
    const from = parseISO(parameters.from);
    const to = parameters.to ? parseISO(parameters.to) : today;

    if (isAfter(from, to)) {
      throw new CallerFacingError(
        'The date from must not be after the date to'
      );
    }

    if (from < subYears(today, MAX_HISTORY_IN_YEARS)) {
      throw new CallerFacingError(
        `The range must not start more than ${MAX_HISTORY_IN_YEARS} years ago`
      );
    }

    const [historical, dividends] = await Promise.all([
      this.dataProviderService.getHistoricalRaw({
        from,
        to,
        assetProfileIdentifiers: [{ dataSource, symbol }]
      }),
      // The trailing yield needs the whole year before the end of the range,
      // even if the range is shorter
      this.dataProviderService
        .getDividends({
          dataSource,
          symbol,
          to,
          from: min([from, subYears(to, 1)]),
          granularity: 'day'
        })
        .catch(() => {
          return {};
        })
    ]);

    const prices = toPricePoints(
      historical[getAssetProfileIdentifier({ dataSource, symbol })]
    );

    const statistics = getPriceStatistics(prices);

    if (!statistics) {
      throw new CallerFacingError(
        `Not sufficient market data for ${symbol} in the range, use lookup-ticker to find the symbol`
      );
    }

    return {
      statistics,
      symbol,
      dividends: getDividendStatistics({
        dividends: toPricePoints(dividends),
        endDate: statistics.endDate,
        endPrice: statistics.endPrice,
        startDate: format(from, DATE_FORMAT)
      }),
      prices: samplePrices(prices, interval).slice(-MAX_PRICE_POINTS)
    };
  }

  private getAssetProfileIdentifier({
    dataSource,
    symbol
  }: {
    dataSource: string;
    symbol: string;
  }) {
    const dataSourceOfRequest = transformDataSourceInRequest({
      dataSource,
      configurationService: this.configurationService
    });

    return {
      dataSource: dataSourceOfRequest,
      // Yahoo Finance knows its symbols in capitals only, while other data
      // sources, for example CoinGecko, use lowercase identifiers
      symbol:
        dataSourceOfRequest === DataSource.YAHOO ? symbol.toUpperCase() : symbol
    };
  }
}
