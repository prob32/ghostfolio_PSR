/**
 * Fork (prob32/ghostfolio_PSR): read-only client of SimpleFIN Bridge. It only
 * issues GET /accounts, which cannot move money, and never logs the access
 * URL, since the URL contains the credentials.
 */
import { Injectable, Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';

import { parseAccessUrl } from './simplefin.helper';
import type { SimplefinAccountSet } from './simplefin.interfaces';

// SimpleFIN Bridge sits behind Cloudflare, which refuses the default user
// agents of some HTTP libraries
const USER_AGENT = 'Mozilla/5.0 (compatible; ghostfolio-psr-simplefin/1.0)';

const TIMEOUT_IN_MILLISECONDS = 60_000;

export class SimplefinRequestError extends Error {
  public constructor(public readonly status: number) {
    super(`SimpleFIN request failed with status ${status}`);
  }
}

@Injectable()
export class SimplefinClientService {
  private readonly logger = new Logger(SimplefinClientService.name);

  public async getAccounts({
    accessUrlFile,
    balancesOnly = false,
    endDate,
    startDate
  }: {
    accessUrlFile: string;
    balancesOnly?: boolean;
    endDate?: Date;
    startDate?: Date;
  }): Promise<SimplefinAccountSet> {
    const { authorization, baseUrl } = parseAccessUrl(
      await readFile(accessUrlFile, 'utf8')
    );

    const searchParams = new URLSearchParams();

    if (balancesOnly) {
      searchParams.set('balances-only', '1');
    }

    if (startDate) {
      searchParams.set('start-date', toUnixTime(startDate));
    }

    if (endDate) {
      searchParams.set('end-date', toUnixTime(endDate));
    }

    const query = searchParams.toString();

    const response = await fetch(
      `${baseUrl}/accounts${query ? `?${query}` : ''}`,
      {
        headers: {
          Accept: 'application/json',
          Authorization: authorization,
          'User-Agent': USER_AGENT
        },
        method: 'GET',
        signal: AbortSignal.timeout(TIMEOUT_IN_MILLISECONDS)
      }
    );

    if (!response.ok) {
      this.logger.warn(`GET /accounts answered ${response.status}`);

      throw new SimplefinRequestError(response.status);
    }

    const accountSet = (await response.json()) as SimplefinAccountSet;

    return {
      accounts: accountSet?.accounts ?? [],
      errors: accountSet?.errors ?? []
    };
  }
}

function toUnixTime(date: Date) {
  return Math.floor(date.getTime() / 1000).toString();
}
