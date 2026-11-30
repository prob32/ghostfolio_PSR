/**
 * Fork (prob32/ghostfolio_PSR): research notes of the Research tab, as the
 * API gives them to the client.
 */
import { DataSource } from '@ghostfolio/prisma/enums';

import {
  PAT_RESEARCH_KINDS,
  PAT_RESEARCH_STATUSES
} from './research.constants';

export type PatResearchKind = (typeof PAT_RESEARCH_KINDS)[number];

export type PatResearchStatus = (typeof PAT_RESEARCH_STATUSES)[number];

/** A holding which the note is about, opened in the holding detail dialog */
export interface PatResearchHolding {
  dataSource: DataSource;
  symbol: string;
}

export interface PatResearchLink {
  label: string;
  url: string;
}

/** A note without its body, as the list gives it */
export interface PatResearchNoteSummary {
  /** Time of the ledger snapshot which the research is based on */
  asOf: string | null;
  createdAt: string;
  holdings: PatResearchHolding[];
  key: string;
  kind: PatResearchKind;
  links: PatResearchLink[];
  revision: number;
  /**
   * Hash of the content, which tells whether a publish changed anything and
   * whether a ticket cites the current content
   */
  sha256: string;
  /** Where the full research lives, e.g. the path of an evidence pack */
  source: string | null;
  status: PatResearchStatus | null;
  summary: string;
  title: string;
  updatedAt: string;
}

export interface PatResearchNote extends PatResearchNoteSummary {
  /** Markdown */
  body: string;
}

/** A note as it was at one revision */
export interface PatResearchNoteRevision {
  content: Omit<
    PatResearchNote,
    'createdAt' | 'key' | 'revision' | 'sha256' | 'updatedAt'
  >;
  createdAt: string;
  key: string;
  revision: number;
  sha256: string;
}

export interface PatResearchListResponse {
  notes: PatResearchNoteSummary[];
}

export interface PatResearchUpsertResponse {
  changed: boolean;
  created: boolean;
  key: string;
  revision: number;
  sha256: string;
}
