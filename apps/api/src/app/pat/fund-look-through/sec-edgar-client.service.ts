/**
 * Fork (prob32/ghostfolio_PSR): read-only client of the public EDGAR data of
 * the SEC. It sends the contact which the SEC asks for and stays well under
 * its limit of 10 requests a second.
 */
import { Injectable } from '@nestjs/common';

const ALLOWED_HOSTS = new Set(['data.sec.gov', 'www.sec.gov']);

/** Time between two requests, which keeps them at 4 a second or less */
const MIN_INTERVAL_IN_MILLISECONDS = 250;

const MAX_RESPONSE_SIZE_IN_BYTES = 64 * 1024 * 1024;

const TIMEOUT_IN_MILLISECONDS = 60_000;

export class SecRequestError extends Error {
  public constructor(
    public readonly status: number,
    url: string
  ) {
    super(`SEC answered ${status} for ${new URL(url).pathname}`);
  }
}

@Injectable()
export class SecEdgarClientService {
  private nextRequestAt = 0;

  public async getJson(url: string, userAgent: string): Promise<unknown> {
    return JSON.parse(await this.getText(url, userAgent));
  }

  public async getText(url: string, userAgent: string) {
    const { hostname, protocol } = new URL(url);

    if (protocol !== 'https:' || !ALLOWED_HOSTS.has(hostname)) {
      throw new Error(`Refused a request to ${hostname}`);
    }

    await this.waitForTurn();

    const response = await fetch(url, {
      headers: { Accept: '*/*', 'User-Agent': userAgent },
      method: 'GET',
      signal: AbortSignal.timeout(TIMEOUT_IN_MILLISECONDS)
    });

    if (!response.ok) {
      throw new SecRequestError(response.status, url);
    }

    const contentLength = Number(response.headers.get('content-length'));

    if (contentLength > MAX_RESPONSE_SIZE_IN_BYTES) {
      throw new Error(`Refused a response of ${contentLength} bytes`);
    }

    return response.text();
  }

  private async waitForTurn() {
    const now = Date.now();
    const wait = Math.max(0, this.nextRequestAt - now);

    this.nextRequestAt =
      Math.max(now, this.nextRequestAt) + MIN_INTERVAL_IN_MILLISECONDS;

    if (wait > 0) {
      await new Promise((resolve) => {
        setTimeout(resolve, wait);
      });
    }
  }
}
