/**
 * Fork (prob32/ghostfolio_PSR): limits and values of the research notes of
 * the Research tab, shared by the API and the client.
 */

/** Kinds of a research note, in the order of the filter of the tab */
export const PAT_RESEARCH_KINDS = [
  'MEMO',
  'REPORT',
  'FRAMEWORK',
  'NOTE'
] as const;

/**
 * Statuses of a research note. A decision memo runs DRAFT, PROPOSED, then
 * ACCEPTED or REJECTED, and SUPERSEDED once a newer memo replaces it. A
 * report or the framework which is in force is CURRENT.
 */
export const PAT_RESEARCH_STATUSES = [
  'DRAFT',
  'PROPOSED',
  'ACCEPTED',
  'REJECTED',
  'SUPERSEDED',
  'CURRENT'
] as const;

/** A key names a note in the path, e.g. CP-001 or xray-2026-11 */
export const PAT_RESEARCH_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const PAT_RESEARCH_BODY_MAXIMUM_LENGTH = 200000;
export const PAT_RESEARCH_HOLDINGS_MAXIMUM_COUNT = 50;
export const PAT_RESEARCH_LABEL_MAXIMUM_LENGTH = 100;
export const PAT_RESEARCH_LINKS_MAXIMUM_COUNT = 20;
export const PAT_RESEARCH_SOURCE_MAXIMUM_LENGTH = 500;
export const PAT_RESEARCH_SUMMARY_MAXIMUM_LENGTH = 1000;
export const PAT_RESEARCH_TITLE_MAXIMUM_LENGTH = 200;
export const PAT_RESEARCH_URL_MAXIMUM_LENGTH = 2000;
