/**
 * Fork (prob32/ghostfolio_PSR): configuration of the trade tickets. It is read
 * here instead of in the ConfigurationService of upstream to keep the fork's
 * changes to upstream files minimal.
 */

export const PAT_TICKET_CONFIG = Symbol('PAT_TICKET_CONFIG');

export interface PatTicketConfig {
  /**
   * Ids of the Ghostfolio accounts which a ticket may trade in. Accounts
   * which an advisor manages (Iron Gate) are never listed, hence a ticket
   * cannot name them. Unset or empty: no ticket can be published.
   */
  accountIds: string[];
}

export function getPatTicketConfig(
  environment: NodeJS.ProcessEnv = process.env
): PatTicketConfig {
  const accountIds = (environment.PAT_TICKET_ACCOUNT_IDS ?? '')
    .split(',')
    .map((accountId) => {
      return accountId.trim();
    })
    .filter(Boolean);

  return { accountIds: [...new Set(accountIds)] };
}
