/**
 * Fork (prob32/ghostfolio_PSR): configuration of the fund look-through. It is
 * on only with SEC_USER_AGENT, as the SEC asks every client to name a contact
 * (https://www.sec.gov/os/accessing-edgar-data). The contact stays in the
 * environment of the server and never in the repository.
 */
export interface FundLookThroughConfig {
  /** Cron expression (UTC) of the monthly refresh */
  cron: string;
  enabled: boolean;
  /** For example "ghostfolio-psr contact@example.com" */
  userAgent?: string;
}

export function getFundLookThroughConfig(
  environment: NodeJS.ProcessEnv = process.env
): FundLookThroughConfig {
  const userAgent = environment.SEC_USER_AGENT?.trim() || undefined;

  return {
    userAgent,
    cron: environment.FUND_LOOK_THROUGH_CRON?.trim() || '30 12 5 * *',
    enabled: Boolean(userAgent && /\S+@\S+\.\S+/.test(userAgent))
  };
}
