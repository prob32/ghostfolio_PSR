/**
 * Fork (prob32/ghostfolio_PSR): values and limits of the Factors tab, shared
 * by the API and the client.
 */

/**
 * The factors of the Fama-French five-factor model. mkt is the beta to the
 * market; the others are tilts, where 0 is the market itself.
 */
export const PAT_FACTOR_KEYS = ['mkt', 'smb', 'hml', 'rmw', 'cma'] as const;

/** Markets whose own factors score a symbol, e.g. DFEM on Emerging factors */
export const PAT_FACTOR_REGIONS = [
  'US',
  'DEVELOPED_EX_US',
  'EMERGING'
] as const;

export const PAT_FACTOR_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;

/**
 * Parts of the portfolio which hold money. IRON_GATE: the accounts of
 * PAT_IRON_GATE_ACCOUNT_IDS, which an advisor manages; OWN: every other
 * account.
 */
export const PAT_FACTOR_HOLDING_BLOCKS = ['IRON_GATE', 'OWN'] as const;

/** The parts which hold money, then TOTAL, which is both of them */
export const PAT_FACTOR_BLOCKS = [
  ...PAT_FACTOR_HOLDING_BLOCKS,
  'TOTAL'
] as const;

/**
 * What a guardrail measures, each as a share of the invested money (cash and
 * money market funds left out):
 * - LARGEST_POSITION: the largest single name, i.e. a stock held directly;
 *   funds hold many names and are left out
 * - GROUP_SHARE: the symbols of the guardrail together, held directly (not
 *   through funds, as in the baseline of the framework)
 * - NON_US_SHARE: the countries other than the United States, by the
 *   countries of each holding or, without them, by the market of its factor
 *   score (developed ex US and emerging count as outside the US)
 * - SECTOR_VS_BENCHMARK: the share of a sector, divided by its share of the
 *   benchmark (e.g. 0.5 is half the weight of the S&P 500); without a sector,
 *   the sector with the largest ratio
 * - EXPENSE_RATIO: the expense ratio of the funds, weighted by value
 */
export const PAT_GUARDRAIL_METRICS = [
  'LARGEST_POSITION',
  'GROUP_SHARE',
  'NON_US_SHARE',
  'SECTOR_VS_BENCHMARK',
  'EXPENSE_RATIO'
] as const;

export const PAT_GUARDRAIL_COMPARISONS = ['AT_MOST', 'AT_LEAST'] as const;

/** A guardrail id, e.g. mega-7 */
export const PAT_GUARDRAIL_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/**
 * Days after asOf of a model when its scores count as stale. They are
 * refreshed once a month, so this leaves two weeks of slack.
 */
export const PAT_FACTOR_MODEL_STALE_AFTER_DAYS = 45;

export const PAT_FACTOR_BENCHMARK_SECTORS_MAXIMUM_COUNT = 30;
export const PAT_FACTOR_CASH_LIKE_SYMBOLS_MAXIMUM_COUNT = 20;
export const PAT_FACTOR_CATEGORY_MAXIMUM_LENGTH = 60;
export const PAT_FACTOR_GROUP_SYMBOLS_MAXIMUM_COUNT = 50;
export const PAT_FACTOR_GUARDRAILS_MAXIMUM_COUNT = 20;
export const PAT_FACTOR_LABEL_MAXIMUM_LENGTH = 100;
export const PAT_FACTOR_METHOD_MAXIMUM_LENGTH = 1000;
export const PAT_FACTOR_NAME_MAXIMUM_LENGTH = 200;
export const PAT_FACTOR_SCORES_MAXIMUM_COUNT = 300;
export const PAT_FACTOR_SOURCE_MAXIMUM_LENGTH = 500;

/**
 * Size of a loading or t-stat which is refused as a typo, far beyond what a
 * regression of a stock or fund gives
 */
export const PAT_FACTOR_LOADING_MAXIMUM_ABSOLUTE = 10;
export const PAT_FACTOR_T_STAT_MAXIMUM_ABSOLUTE = 1000;

/** |t| below this: the loading is not clearly different from 0 */
export const PAT_FACTOR_T_STAT_THRESHOLD = 2;
