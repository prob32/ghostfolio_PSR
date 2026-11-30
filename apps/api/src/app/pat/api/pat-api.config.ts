/**
 * Fork (prob32/ghostfolio_PSR): configuration of the full API tools of the
 * model context protocol. They are off unless PAT_API_ACCESS_ALIASES names the
 * alias of at least one access, so that no access gains the full API by
 * accident.
 */
import { DEFAULT_PORT } from '@ghostfolio/common/config';

export interface PatApiConfig {
  /**
   * Aliases of the accesses of the type MCP which may use the full API, for
   * example "claude-ops". An alias is a label and not a credential.
   */
  accessAliases: string[];
  /**
   * Origin of the REST API of this instance. It has to be a loopback address,
   * so that the short-lived token of a call never leaves the server.
   */
  baseUrl: string;
  enabled: boolean;
  gather: PatGatherLimits;
  /** Reasons why the tools stay off despite an alias */
  problems: string[];
}

export interface PatGatherLimits {
  /** Share of the memory limit of the container which may be in use */
  maxCgroupRatio: number;
  /** Share of the heap limit of Node.js which may be in use */
  maxHeapRatio: number;
  /**
   * Memory of the host which has to stay available, in MB. It protects the
   * other services of the host, e.g. Home Assistant.
   */
  minHostAvailableMb: number;
}

const LOOPBACK_HOSTNAMES = ['127.0.0.1', '::1', '[::1]', 'localhost'];

export function getPatApiConfig(
  environment: NodeJS.ProcessEnv = process.env
): PatApiConfig {
  const problems: string[] = [];

  const accessAliases = [
    ...new Set(
      (environment.PAT_API_ACCESS_ALIASES ?? '')
        .split(',')
        .map((alias) => {
          return alias.trim();
        })
        .filter(Boolean)
    )
  ];

  const port = environment.PORT?.trim() || DEFAULT_PORT.toString();
  const baseUrl =
    environment.PAT_API_BASE_URL?.trim() || `http://127.0.0.1:${port}`;

  if (!isLoopbackUrl(baseUrl)) {
    problems.push(
      'PAT_API_BASE_URL has to be an http URL of a loopback address, e.g. http://127.0.0.1:3333'
    );
  }

  const minHostAvailableMb = parsePositiveNumber(
    environment.PAT_API_GATHER_MIN_HOST_MEMORY_MB,
    400
  );

  return {
    accessAliases,
    baseUrl,
    problems,
    enabled: accessAliases.length > 0 && problems.length === 0,
    gather: {
      minHostAvailableMb,
      maxCgroupRatio: 0.85,
      maxHeapRatio: 0.75
    }
  };
}

export function isLoopbackUrl(value: string) {
  try {
    const url = new URL(value);

    return (
      url.protocol === 'http:' &&
      LOOPBACK_HOSTNAMES.includes(url.hostname) &&
      !url.username &&
      !url.password &&
      (url.pathname === '/' || url.pathname === '') &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function parsePositiveNumber(value: string | undefined, fallback: number) {
  const number = Number(value?.trim());

  return value?.trim() && Number.isFinite(number) && number > 0
    ? number
    : fallback;
}
