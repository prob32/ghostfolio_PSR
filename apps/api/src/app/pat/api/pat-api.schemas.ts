/**
 * Fork (prob32/ghostfolio_PSR): parameters of the full API tools.
 */
import { SYMBOL_MAXIMUM_LENGTH } from '@ghostfolio/common/config';
import { isValidDateAfter1970 } from '@ghostfolio/common/helper';

import { DataSource } from '@prisma/client';
import { z } from 'zod';

import { MAX_SYMBOLS_PER_RUN } from './pat-api.constants';
import { API_METHODS } from './pat-api.helper';

export const DEFAULT_MAX_RESPONSE_CHARS = 60_000;

const MAX_RESPONSE_CHARS_PARAMETER = z
  .number()
  .int()
  .min(1_000)
  .max(400_000)
  .default(DEFAULT_MAX_RESPONSE_CHARS)
  .describe(
    `Characters of the JSON of the response which are given (default: ${DEFAULT_MAX_RESPONSE_CHARS}). A longer response is cut and marked as truncated; narrow it with the query instead where the route allows it.`
  );

const REASON_PARAMETER = z
  .string()
  .trim()
  .max(500)
  .optional()
  .describe(
    'Why the write runs: the change, its thread and who approved it. Needed with dryRun false, at least 10 characters. It is kept in the audit log.'
  );

export const CALL_GHOSTFOLIO_API_PARAMETERS = z.object({
  body: z
    .any()
    .optional()
    .describe(
      'JSON body of a POST, PUT or PATCH, as the route of Ghostfolio expects it'
    ),
  confirm: z
    .string()
    .trim()
    .max(600)
    .optional()
    .describe(
      'Only for a write which the dry run marks with confirmRequired: its method and path exactly as given there'
    ),
  dryRun: z
    .boolean()
    .optional()
    .describe(
      'Only for a write (POST, PUT, PATCH, DELETE and the GET routes which change data). Default true: nothing is sent, except that a route which validates on its own (POST /api/v1/import) runs with dryRun=true. Set false to execute; a backup of the portfolio is kept first.'
    ),
  maxResponseChars: MAX_RESPONSE_CHARS_PARAMETER,
  method: z.enum(API_METHODS).default('GET').describe('HTTP method'),
  path: z
    .string()
    .trim()
    .min(1)
    .max(1_000)
    .describe(
      'Path of a route as list-ghostfolio-api-routes gives it, with the parameters filled in, e.g. /api/v1/admin/market-data/YAHOO/AAPL or /api/v2/portfolio/performance?range=1y. Without a version, version 1 is used.'
    ),
  query: z
    .record(
      z.string(),
      z.union([z.boolean(), z.number(), z.string(), z.array(z.string())])
    )
    .optional()
    .describe(
      'Query parameters, which are added to those of the path, e.g. { "range": "max" }'
    ),
  reason: REASON_PARAMETER
});

export const CREATE_GHOSTFOLIO_BACKUP_PARAMETERS = z.object({
  reason: z
    .string()
    .trim()
    .min(10)
    .max(500)
    .describe('Why the backup is taken, e.g. before a series of writes')
});

export const GATHER_SYMBOL_HISTORY_PARAMETERS = z.object({
  dryRun: z
    .boolean()
    .default(true)
    .describe(
      'Default true: gives the asset profile and the stored market data of each symbol, the memory and the queue, and gathers nothing. Set false to gather.'
    ),
  reason: REASON_PARAMETER,
  startDate: z.iso
    .date({ error: 'The start date must be an ISO 8601 date, e.g. 2015-01-02' })
    .refine(isValidDateAfter1970, {
      error: 'The start date must be after 1970-01-01'
    })
    .optional()
    .describe(
      'Gathers the history from this date on instead of from the first activity of each symbol, e.g. for a longer chart or an analysis'
    ),
  symbols: z
    .array(
      z.object({
        dataSource: z
          .enum(DataSource)
          .default(DataSource.YAHOO)
          .describe('Data source of the asset profile (default: YAHOO)'),
        symbol: z
          .string()
          .trim()
          .min(1)
          .max(SYMBOL_MAXIMUM_LENGTH)
          .describe('Symbol of the asset profile, e.g. AAPL or BRK-B')
      })
    )
    .min(1)
    .max(MAX_SYMBOLS_PER_RUN)
    .describe(
      `Asset profiles whose history is gathered, at most ${MAX_SYMBOLS_PER_RUN}`
    )
});

export const GET_GATHER_STATUS_PARAMETERS = z.object({
  runId: z
    .uuid()
    .optional()
    .describe(
      'Run of gather-symbol-history; without it the last five runs are given'
    )
});

export const GET_GHOSTFOLIO_API_AUDIT_LOG_PARAMETERS = z.object({
  limit: z.number().int().min(1).max(200).default(20),
  withDryRuns: z
    .boolean()
    .default(true)
    .describe('Gives the dry runs as well (default: true)')
});

export const GET_GHOSTFOLIO_BACKUP_PARAMETERS = z.object({
  id: z.uuid().describe('Backup as list-ghostfolio-backups gives it'),
  maxResponseChars: MAX_RESPONSE_CHARS_PARAMETER
});

export const LIST_GHOSTFOLIO_API_ROUTES_PARAMETERS = z.object({
  filter: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Part of the path, e.g. admin or activities'),
  method: z.enum(API_METHODS).optional()
});

export const LIST_GHOSTFOLIO_BACKUPS_PARAMETERS = z.object({
  limit: z.number().int().min(1).max(50).default(20)
});
