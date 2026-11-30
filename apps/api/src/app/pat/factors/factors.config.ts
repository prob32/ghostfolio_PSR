/**
 * Fork (prob32/ghostfolio_PSR): configuration of the Factors tab. It is read
 * here instead of in the ConfigurationService of upstream to keep the fork's
 * changes to upstream files minimal.
 */

export const PAT_FACTORS_CONFIG = Symbol('PAT_FACTORS_CONFIG');

export interface PatFactorsConfig {
  /**
   * Ids of the Ghostfolio accounts which an advisor manages (Iron Gate: the
   * Joint account and both Roth IRAs). Every other account is the own money.
   * Unset or empty: every account counts as the own money.
   */
  ironGateAccountIds: string[];
}

export function getPatFactorsConfig(
  environment: NodeJS.ProcessEnv = process.env
): PatFactorsConfig {
  const ironGateAccountIds = (environment.PAT_IRON_GATE_ACCOUNT_IDS ?? '')
    .split(',')
    .map((accountId) => {
      return accountId.trim();
    })
    .filter(Boolean);

  return { ironGateAccountIds: [...new Set(ironGateAccountIds)] };
}
