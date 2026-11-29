/**
 * Fork (prob32/ghostfolio_PSR): pure functions of the full API tools: the
 * normalization and matching of a path, the policy of each route, the
 * redaction of secrets, the size limit of a response, the fingerprint of an
 * export and the evaluation of the memory pressure.
 */
import { createHash } from 'node:crypto';

import type { PatGatherLimits } from './pat-api.config';

export const API_METHODS = ['DELETE', 'GET', 'PATCH', 'POST', 'PUT'] as const;

export type ApiMethod = (typeof API_METHODS)[number];

export interface ApiRoute {
  /** How the route authenticates the caller */
  authentication: 'api-key' | 'jwt' | 'none';
  method: ApiMethod;
  /** Path with the version and without the prefix, e.g. /v1/tags/:id */
  path: string;
  /** Permission of the role which the route requires */
  permission?: string;
  /** Scopes of an access which the route requires */
  scopes?: string[];
}

export interface NormalizedApiPath {
  /** Path with the version and percent-encoded segments, e.g. /v1/tags */
  path: string;
  query: Record<string, string | string[]>;
  /** Decoded segments of the path, e.g. ['v1', 'tags'] */
  segments: string[];
}

export type RoutePolicy =
  | { kind: 'read' }
  | { kind: 'refused'; message: string }
  | {
      /** The route has to be confirmed by its method and path */
      irreversible: boolean;
      kind: 'write';
      /** The route validates without writing if the query has dryRun=true */
      nativeDryRun: boolean;
    };

const CREDENTIAL_MESSAGE =
  'This route creates, lists or uses a credential (an access, an API key, a security token or a sign-in), hence the tool refuses it, so that no credential ends up in a transcript. Manage credentials on the server or in the app.';

/**
 * Prefixes of the paths whose routes create, list or use credentials. An
 * access of the type MCP is a bearer token and GET /accesses lists them.
 */
const CREDENTIAL_PATH_PREFIXES = [
  '/access',
  '/accesses',
  '/api-keys',
  '/auth',
  '/auth-device',
  '/auth-devices',
  '/public',
  '/subscription'
];

/** Routes which give a new security token or a new user with one */
const CREDENTIAL_ROUTES = [
  'POST /user',
  'POST /user/:id/access-token',
  'POST /user/access-token',
  'POST /users/:id/access-token'
];

/**
 * Routes of the trade tickets which only Pat may call, in the app: the
 * approval or rejection of a ticket and the mark that its orders are placed.
 * Claude proposes the tickets, hence the tools must not decide them.
 */
export const PAT_DECISION_ROUTES = [
  'POST /pat/tickets/:key/decision',
  'POST /pat/tickets/:key/placed'
];

/**
 * Routes which enqueue the historical market data of many symbols at once. A
 * gather of all symbols ran Ghostfolio out of memory on the server, which has
 * to keep Home Assistant up, hence these go through gather-symbol-history.
 */
const GATHER_ROUTES = [
  'POST /admin/gather',
  'POST /admin/gather/:dataSource/:symbol',
  'POST /admin/gather/max',
  'POST /admin/gather/profile-data'
];

/** Routes of the method GET which change data nevertheless */
const GET_ROUTES_WHICH_WRITE = [
  'GET /admin/demo-user/sync',
  'GET /admin/queue/job/:id/execute'
];

/**
 * Routes whose effect the backup of the portfolio cannot undo, or which
 * remove many records at once, hence the call has to name them in confirm
 */
const IRREVERSIBLE_ROUTES = [
  'DELETE /activities',
  'DELETE /admin/profile-data/:dataSource/:symbol',
  'DELETE /pat/research/:key',
  'DELETE /user',
  'DELETE /user/:id',
  'DELETE /users/:id',
  'POST /pat/tickets/:key/withdraw'
];

/** Routes which validate a write without storing it with dryRun=true */
const NATIVE_DRY_RUN_ROUTES = ['POST /import'];

/**
 * Names of the properties whose values are secrets. The values are replaced
 * in the responses and in the audit log.
 */
const SECRET_KEY_PATTERN =
  /(access[-_]?token|access[-_]?url|api[-_]?key|auth[-_]?token|authorization|jwt|password|refresh[-_]?token|secret|security[-_]?token)/i;

export const REDACTED = '[redacted]';

const MAX_DEPTH_OF_REDACTION = 64;

/**
 * Normalizes the path of a call, which can be given with or without the
 * prefix /api and the version, e.g. /api/v1/tags, v1/tags or /tags, and can
 * carry a query. A path without a version gets the default version 1.
 */
export function normalizeApiPath(input: string): NormalizedApiPath {
  const value = input.trim();

  if (!value || value.includes('#') || value.includes('\\')) {
    throw new Error('The path is empty or holds # or \\');
  }

  const indexOfQuery = value.indexOf('?');
  const rawPath = indexOfQuery >= 0 ? value.slice(0, indexOfQuery) : value;
  const rawQuery = indexOfQuery >= 0 ? value.slice(indexOfQuery + 1) : '';

  let segments = rawPath.replace(/^\/+/, '').replace(/\/+$/, '').split('/');

  if (segments.some((segment) => segment === '')) {
    throw new Error('The path holds an empty segment');
  }

  segments = segments.map((segment) => {
    let decoded: string;

    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error(`The segment ${segment} of the path is not encoded well`);
    }

    // eslint-disable-next-line no-control-regex
    if (['.', '..'].includes(decoded) || /[/\\\u0000-\u001f]/.test(decoded)) {
      throw new Error(`The segment ${segment} of the path is not allowed`);
    }

    return decoded;
  });

  if (segments[0] === 'api') {
    segments = segments.slice(1);
  }

  if (!/^v\d+$/.test(segments[0] ?? '')) {
    segments = ['v1', ...segments];
  }

  if (segments.length < 2) {
    throw new Error('The path names no route');
  }

  const query: Record<string, string | string[]> = {};

  for (const [key, entry] of new URLSearchParams(rawQuery)) {
    const existing = query[key];

    query[key] =
      existing === undefined
        ? entry
        : [...(Array.isArray(existing) ? existing : [existing]), entry];
  }

  return {
    query,
    segments,
    path: `/${segments
      .map((segment) => {
        return encodeURIComponent(segment);
      })
      .join('/')}`
  };
}

/**
 * Gives the route which matches the method and the segments of a path. A
 * static segment wins over a parameter, e.g. /admin/gather/max over
 * /admin/gather/:dataSource/:symbol.
 */
export function matchApiRoute(
  routes: ApiRoute[],
  method: ApiMethod,
  segments: string[]
) {
  let bestMatch:
    { params: Record<string, string>; route: ApiRoute } | undefined;
  let bestScore = -1;

  for (const route of routes) {
    if (route.method !== method) {
      continue;
    }

    const routeSegments = route.path.split('/').filter(Boolean);

    if (routeSegments.length !== segments.length) {
      continue;
    }

    const params: Record<string, string> = {};
    let score = 0;
    let isMatch = true;

    for (let index = 0; index < routeSegments.length; index++) {
      const routeSegment = routeSegments[index];

      if (routeSegment.startsWith(':')) {
        params[routeSegment.slice(1)] = segments[index];
      } else if (routeSegment === segments[index]) {
        score++;
      } else {
        isMatch = false;
        break;
      }
    }

    if (isMatch && score > bestScore) {
      bestMatch = { params, route };
      bestScore = score;
    }
  }

  return bestMatch;
}

/**
 * Gives the key of a route without its version, e.g. DELETE /tags/:id
 */
export function getRouteKey({
  method,
  path
}: Pick<ApiRoute, 'method' | 'path'>) {
  return `${method} ${path.replace(/^\/v\d+(?=\/|$)/, '') || '/'}`;
}

/**
 * Tells how the tool treats a route: it reads, it writes (with a dry run by
 * default, a backup and an entry in the audit log), or it is refused
 */
export function getRoutePolicy(route: ApiRoute): RoutePolicy {
  const key = getRouteKey(route);
  const pathWithoutVersion = key.slice(key.indexOf(' ') + 1);

  const isCredentialRoute =
    CREDENTIAL_ROUTES.includes(key) ||
    CREDENTIAL_PATH_PREFIXES.some((prefix) => {
      return (
        pathWithoutVersion === prefix ||
        pathWithoutVersion.startsWith(`${prefix}/`)
      );
    });

  if (isCredentialRoute) {
    return { kind: 'refused', message: CREDENTIAL_MESSAGE };
  }

  if (PAT_DECISION_ROUTES.includes(key)) {
    return {
      kind: 'refused',
      message:
        'This route approves, rejects or marks as placed a trade ticket. Only Pat decides a ticket, in the Research tab of the app, hence the tool refuses it.'
    };
  }

  if (route.authentication === 'api-key') {
    return {
      kind: 'refused',
      message:
        'This route serves other instances with the API key of the Ghostfolio data provider and not a user, hence the tool cannot call it.'
    };
  }

  if (GATHER_ROUTES.includes(key)) {
    return {
      kind: 'refused',
      message:
        'This route enqueues historical market data in bulk, which ran Ghostfolio out of memory on this server. Use gather-symbol-history, which gathers one symbol at a time and stops if memory runs low.'
    };
  }

  if (route.method === 'GET' && !GET_ROUTES_WHICH_WRITE.includes(key)) {
    return { kind: 'read' };
  }

  return {
    irreversible: IRREVERSIBLE_ROUTES.includes(key),
    kind: 'write',
    nativeDryRun: NATIVE_DRY_RUN_ROUTES.includes(key)
  };
}

/**
 * Gives a copy of the value in which the value of each property with the name
 * of a secret is replaced
 */
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH_OF_REDACTION) {
    return REDACTED;
  }

  if (Array.isArray(value)) {
    return value.map((item) => {
      return redactSecrets(item, depth + 1);
    });
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        return [
          key,
          SECRET_KEY_PATTERN.test(key) && item !== null && item !== ''
            ? REDACTED
            : redactSecrets(item, depth + 1)
        ];
      })
    );
  }

  return value;
}

/**
 * Keeps a response within the given number of characters of its JSON. A
 * larger response is cut and marked, so that a call can narrow its query.
 */
export function limitResponse(body: unknown, maxChars: number) {
  const text = body === undefined ? '' : JSON.stringify(body);

  if (text.length <= maxChars) {
    return { body, truncated: false as const };
  }

  return {
    bodyText: text.slice(0, maxChars),
    totalChars: text.length,
    truncated: true as const
  };
}

/**
 * Gives the JSON of a value with the properties of each object sorted, so that
 * equal data gives an equal text
 */
export function stableStringify(value: unknown) {
  return JSON.stringify(sortKeys(value));
}

/**
 * Gives the SHA-256 of an export of the portfolio without its meta data,
 * which holds the time of the export, so that an unchanged portfolio keeps
 * its fingerprint
 */
export function getExportFingerprint(exportResponse: unknown) {
  const data = { ...((exportResponse ?? {}) as Record<string, unknown>) };

  delete data.meta;

  return createHash('sha256').update(stableStringify(data)).digest('hex');
}

export interface MemorySnapshot {
  /** Memory of the container in use without the inactive page cache, in MB */
  cgroupUsedMb?: number;
  /** Memory limit of the container, in MB */
  cgroupLimitMb?: number;
  heapLimitMb?: number;
  heapUsedMb?: number;
  /** Memory which the host has available, in MB */
  hostAvailableMb?: number;
}

/**
 * Gives the reasons why the memory is too low to gather more market data, or
 * none
 */
export function getMemoryPressureReasons(
  {
    cgroupLimitMb,
    cgroupUsedMb,
    heapLimitMb,
    heapUsedMb,
    hostAvailableMb
  }: MemorySnapshot,
  { maxCgroupRatio, maxHeapRatio, minHostAvailableMb }: PatGatherLimits
) {
  const reasons: string[] = [];

  if (heapLimitMb && heapUsedMb !== undefined) {
    const ratio = heapUsedMb / heapLimitMb;

    if (ratio > maxHeapRatio) {
      reasons.push(
        `The heap of Ghostfolio is at ${formatPercent(ratio)} of its limit (at most ${formatPercent(maxHeapRatio)})`
      );
    }
  }

  if (cgroupLimitMb && cgroupUsedMb !== undefined) {
    const ratio = cgroupUsedMb / cgroupLimitMb;

    if (ratio > maxCgroupRatio) {
      reasons.push(
        `The container of Ghostfolio uses ${formatPercent(ratio)} of its memory limit (at most ${formatPercent(maxCgroupRatio)})`
      );
    }
  }

  if (hostAvailableMb !== undefined && hostAvailableMb < minHostAvailableMb) {
    reasons.push(
      `The host has ${Math.round(hostAvailableMb)} MB of memory available (at least ${minHostAvailableMb} MB)`
    );
  }

  return reasons;
}

/** Gives MemAvailable of /proc/meminfo in MB */
export function parseMemAvailableMb(meminfo: string) {
  const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo);

  return match ? Number(match[1]) / 1024 : undefined;
}

/** Gives a value of memory.max or memory.current of cgroup v2 in bytes */
export function parseCgroupBytes(text: string) {
  const value = text.trim();

  if (!/^\d+$/.test(value)) {
    // "max" means that no limit is set
    return undefined;
  }

  return Number(value);
}

/** Gives inactive_file of memory.stat of cgroup v2 in bytes */
export function parseInactiveFileBytes(memoryStat: string) {
  const match = /^inactive_file (\d+)$/m.exec(memoryStat);

  return match ? Number(match[1]) : 0;
}

function formatPercent(ratio: number) {
  return `${Math.round(ratio * 100)}%`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }

  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => {
          return [key, sortKeys((value as Record<string, unknown>)[key])];
        })
    );
  }

  return value;
}
