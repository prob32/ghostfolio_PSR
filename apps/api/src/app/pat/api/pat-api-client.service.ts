/**
 * Fork (prob32/ghostfolio_PSR): sends a call of the full API tools to the REST
 * API of this instance over the loopback interface, as the user who granted
 * the access. Each call gets its own token of two minutes, which is never
 * given to the caller, logged or stored. The routes then apply their own
 * guards, permissions and validation, exactly as for the app.
 */
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { ApiMethod } from './pat-api.helper';

export interface PatApiResponse {
  body: unknown;
  durationMs: number;
  statusCode: number;
}

const TIMEOUT_IN_MS = 60_000;

@Injectable()
export class PatApiClientService {
  public constructor(private readonly jwtService: JwtService) {}

  public async send({
    baseUrl,
    body,
    method,
    path,
    query = {},
    userId
  }: {
    baseUrl: string;
    body?: unknown;
    method: ApiMethod;
    /** Versioned path, e.g. /v1/tags */
    path: string;
    query?: Record<string, boolean | number | string | string[]>;
    userId: string;
  }): Promise<PatApiResponse> {
    const url = new URL(`/api${path}`, baseUrl);

    for (const [key, value] of Object.entries(query)) {
      for (const item of [value].flat()) {
        url.searchParams.append(key, String(item));
      }
    }

    // Same payload as the token of a sign-in, see AuthService
    const token = this.jwtService.sign({ id: userId }, { expiresIn: '2m' });

    const hasBody = body !== undefined && method !== 'GET';
    const startedAt = Date.now();

    const response = await fetch(url, {
      method,
      body: hasBody ? JSON.stringify(body) : undefined,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(hasBody && { 'Content-Type': 'application/json' }),
        'User-Agent': 'ghostfolio-psr-pat-api'
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_IN_MS)
    });

    const text = await response.text();
    let responseBody: unknown = text || undefined;

    if (text) {
      try {
        responseBody = JSON.parse(text);
      } catch {
        // A response which is not JSON is given as its text
      }
    }

    return {
      body: responseBody,
      durationMs: Date.now() - startedAt,
      statusCode: response.status
    };
  }
}
