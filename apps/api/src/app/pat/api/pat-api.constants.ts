/**
 * Fork (prob32/ghostfolio_PSR): constants of the full API tools.
 */
import { scopes } from '@ghostfolio/common/scopes';

/** Injection token of the PatApiConfig */
export const PAT_API_CONFIG = 'PAT_API_CONFIG';

/**
 * Scopes which only an access of the type MCP with the permission "View and
 * manage" has together. The tools are listed only for such an access, and
 * they run only if its alias is one of PAT_API_ACCESS_ALIASES in addition.
 */
export const FULL_API_SCOPES = [
  scopes.accountUpdate,
  scopes.activityCreate,
  scopes.portfolioReadValues
] as const;

/** Symbols which one run of gather-symbol-history gathers at most */
export const MAX_SYMBOLS_PER_RUN = 50;
