/**
 * Fork (prob32/ghostfolio_PSR): configuration of the SimpleFIN connector. It is
 * read here instead of in the ConfigurationService of upstream to keep the
 * fork's changes to upstream files minimal.
 */
import { bool, cleanEnv, num, str } from 'envalid';

export interface SimplefinConfig {
  /** File with the SimpleFIN access URL, which contains the credentials */
  accessUrlFile: string;
  /** Cron expression (UTC) of the daily sync */
  cron: string;
  /** Writes nothing to the portfolio, only records what it would do */
  dryRun: boolean;
  enabled: boolean;
  /**
   * Words of account names which are not synced, e.g. the checking account
   * of a brokerage, whose cash belongs to the budget and not to the portfolio
   */
  excludedAccountNames: string[];
  /** Days of transactions to fetch before the previous successful sync */
  lookbackDays: number;
  /** SimpleFIN Bridge asks for at most 24 requests a day */
  maxRequestsPerDay: number;
  /**
   * Organizations whose accounts are synced, e.g. only the brokerage and not
   * the bank and credit card accounts of the same SimpleFIN connection
   */
  organizations: string[];
  /** Platform of the accounts which the connector creates */
  platformName: string;
  platformUrl: string;
  /** Runs one sync shortly after the application has started */
  syncOnStartup: boolean;
  /** Ghostfolio user who owns the synced accounts */
  userId: string;
}

export function getSimplefinConfig(
  environment: NodeJS.ProcessEnv = process.env
): SimplefinConfig {
  const values = cleanEnv(
    environment,
    {
      SIMPLEFIN_ACCESS_URL_FILE: str({
        default: '/run/secrets/simplefin-access-url'
      }),
      SIMPLEFIN_CRON: str({ default: '20 11 * * *' }),
      SIMPLEFIN_DRY_RUN: bool({ default: true }),
      SIMPLEFIN_ENABLED: bool({ default: false }),
      SIMPLEFIN_EXCLUDED_ACCOUNT_NAMES: str({ default: 'checking' }),
      SIMPLEFIN_LOOKBACK_DAYS: num({ default: 7 }),
      SIMPLEFIN_MAX_REQUESTS_PER_DAY: num({ default: 6 }),
      SIMPLEFIN_ORGANIZATIONS: str({ default: 'schwab' }),
      SIMPLEFIN_PLATFORM_NAME: str({ default: 'Charles Schwab' }),
      SIMPLEFIN_PLATFORM_URL: str({ default: 'https://www.schwab.com' }),
      SIMPLEFIN_SYNC_ON_STARTUP: bool({ default: false }),
      SIMPLEFIN_USER_ID: str({ default: '' })
    },
    {
      // The default reporter would end the process, and with it Ghostfolio.
      // Only the names are reported, as a value may hold a secret.
      reporter: ({ errors }) => {
        const names = Object.keys(errors).sort();

        if (names.length > 0) {
          throw new Error(
            `Invalid configuration of the SimpleFIN connector: ${names.join(', ')}`
          );
        }
      }
    }
  );

  return {
    accessUrlFile: values.SIMPLEFIN_ACCESS_URL_FILE,
    cron: values.SIMPLEFIN_CRON,
    dryRun: values.SIMPLEFIN_DRY_RUN,
    enabled: values.SIMPLEFIN_ENABLED,
    excludedAccountNames: toList(values.SIMPLEFIN_EXCLUDED_ACCOUNT_NAMES),
    lookbackDays: values.SIMPLEFIN_LOOKBACK_DAYS,
    maxRequestsPerDay: Math.min(values.SIMPLEFIN_MAX_REQUESTS_PER_DAY, 24),
    organizations: toList(values.SIMPLEFIN_ORGANIZATIONS),
    platformName: values.SIMPLEFIN_PLATFORM_NAME,
    platformUrl: values.SIMPLEFIN_PLATFORM_URL,
    syncOnStartup: values.SIMPLEFIN_SYNC_ON_STARTUP,
    userId: values.SIMPLEFIN_USER_ID
  };
}

function toList(value: string) {
  return value
    .split(',')
    .map((item) => {
      return item.trim();
    })
    .filter(Boolean);
}
