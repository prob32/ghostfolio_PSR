/**
 * Fork (prob32/ghostfolio_PSR): parameters of the read-only market tools.
 */
import { isValidEncodedDataSource } from '@ghostfolio/api/helper/data-source.helper';
import {
  SEARCH_QUERY_MAXIMUM_LENGTH,
  SEARCH_QUERY_MINIMUM_LENGTH,
  SYMBOL_MAXIMUM_LENGTH
} from '@ghostfolio/common/config';
import { isValidDateAfter1970 } from '@ghostfolio/common/helper';

import { DataSource } from '@prisma/client';
import { z } from 'zod';

export const MAX_HISTORY_IN_YEARS = 20;
export const MAX_PRICE_POINTS = 600;
export const MAX_TICKERS = 10;

const DATA_SOURCE_PARAMETER_ERROR = `Invalid option: expected one of ${Object.values(DataSource).join('|')} or a data source as given by a tool`;

const TICKER_PARAMETERS = {
  dataSource: z
    .union(
      [
        z.enum(DataSource),
        z.string().refine(isValidEncodedDataSource, {
          error: DATA_SOURCE_PARAMETER_ERROR
        })
      ],
      { error: DATA_SOURCE_PARAMETER_ERROR }
    )
    .default(DataSource.YAHOO)
    .describe(
      'The data source of the ticker as lookup-ticker gives it (default: YAHOO)'
    ),
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(SYMBOL_MAXIMUM_LENGTH)
    .describe(
      'The symbol in the notation of the data source, for example VTI, BRK-B or ^GSPC for YAHOO'
    )
};

const DATE_PARAMETER = z.iso
  .date({
    abort: true,
    error: 'The date must be an ISO 8601 date, for example 2024-01-01'
  })
  .refine(isValidDateAfter1970, {
    error: 'The date must be after 1970-01-01'
  });

export const LOOKUP_TICKER_PARAMETERS = z.object({
  query: z
    .string()
    .trim()
    .min(SEARCH_QUERY_MINIMUM_LENGTH)
    .max(SEARCH_QUERY_MAXIMUM_LENGTH)
    .describe(
      'The name, ticker symbol or ISIN, for example Vanguard Total Stock Market, VTI, S&P 500 or US9229087690'
    )
});

export const GET_TICKER_PROFILE_PARAMETERS = z.object(TICKER_PARAMETERS);

export const GET_TICKER_HISTORY_PARAMETERS = z.object({
  ...TICKER_PARAMETERS,
  from: DATE_PARAMETER.describe(
    `The first date of the range, at most ${MAX_HISTORY_IN_YEARS} years ago`
  ),
  interval: z
    .enum(['day', 'week', 'month'])
    .default('week')
    .describe(
      `The spacing of the prices in the answer (default: week, the last price of each week). The statistics always use the daily prices. At most ${MAX_PRICE_POINTS} prices are given, the most recent ones.`
    ),
  to: DATE_PARAMETER.optional().describe(
    'The last date of the range (default: today)'
  )
});
