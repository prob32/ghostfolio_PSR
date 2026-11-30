/**
 * Fork (prob32/ghostfolio_PSR): pure functions of the research notes.
 */
import {
  PAT_RESEARCH_KEY_PATTERN,
  PAT_RESEARCH_KINDS,
  PAT_RESEARCH_STATUSES
} from '@ghostfolio/common/pat/research';
import type {
  PatResearchHolding,
  PatResearchKind,
  PatResearchLink,
  PatResearchNote,
  PatResearchNoteRevision,
  PatResearchNoteSummary,
  PatResearchStatus
} from '@ghostfolio/common/pat/research';

import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  DataSource,
  Prisma,
  PatResearchNote as PatResearchNoteRow,
  PatResearchNoteRevision as PatResearchNoteRevisionRow
} from '@prisma/client';
import { createHash } from 'node:crypto';

const DATA_SOURCES = Object.values(DataSource) as string[];

/** Tells whether the value is a data source, e.g. YAHOO */
export function isDataSource(value: unknown): value is DataSource {
  return typeof value === 'string' && DATA_SOURCES.includes(value);
}

/**
 * Turns the error of a unique constraint, e.g. of two first publishes of the
 * same key at once, into a conflict which tells the caller to try again
 */
export function toConflictIfRaced(error: unknown, subject: string) {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    return new ConflictException(
      `${subject} was published twice at once. Read it and publish again.`
    );
  }

  return error;
}

/** The content of a note, which its hash covers */
export interface PatResearchContent {
  asOf: string | null;
  body: string;
  holdings: PatResearchHolding[];
  kind: PatResearchKind;
  links: PatResearchLink[];
  source: string | null;
  status: PatResearchStatus | null;
  summary: string;
  title: string;
}

export function isValidResearchKey(key: string) {
  return typeof key === 'string' && PAT_RESEARCH_KEY_PATTERN.test(key);
}

/**
 * Gives the key of a path, or throws a 400 if it is not one. A note, a
 * ticket and a factor model take keys of the same form.
 */
export function assertResearchKey(key: string) {
  if (!isValidResearchKey(key)) {
    throw new BadRequestException(
      'The key has 1 to 64 letters, digits, dots, dashes or underscores and starts with a letter or a digit'
    );
  }

  return key;
}

/**
 * Gives the sha256 of the content. The fields are hashed in a fixed order,
 * hence the same content gives the same hash, however the caller orders the
 * properties of the body. The order of the holdings and of the links counts,
 * as the tab shows them in that order.
 */
export function getResearchContentHash(content: PatResearchContent) {
  const canonical = [
    content.asOf,
    content.body,
    content.holdings.map(({ dataSource, symbol }) => {
      return [dataSource, symbol];
    }),
    content.kind,
    content.links.map(({ label, url }) => {
      return [label, url];
    }),
    content.source,
    content.status,
    content.summary,
    content.title
  ];

  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Normalizes a timestamp to ISO 8601 in UTC, or null */
export function normalizeAsOf(asOf?: string | null) {
  if (!asOf) {
    return null;
  }

  const date = new Date(asOf);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Reads the holdings of a row, skipping entries which are not well-formed */
export function parseHoldings(value: unknown): PatResearchHolding[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    const { dataSource, symbol } = (entry ?? {}) as Record<string, unknown>;

    if (isDataSource(dataSource) && typeof symbol === 'string' && symbol) {
      return [{ dataSource, symbol }];
    }

    return [];
  });
}

/** Reads the links of a row, skipping entries which are not well-formed */
export function parseLinks(value: unknown): PatResearchLink[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    const { label, url } = (entry ?? {}) as Record<string, unknown>;

    if (typeof label === 'string' && typeof url === 'string') {
      return [{ label, url }];
    }

    return [];
  });
}

function toKind(kind: string): PatResearchKind {
  return (PAT_RESEARCH_KINDS as readonly string[]).includes(kind)
    ? (kind as PatResearchKind)
    : 'NOTE';
}

function toStatus(status: string | null): PatResearchStatus | null {
  return (PAT_RESEARCH_STATUSES as readonly string[]).includes(status)
    ? (status as PatResearchStatus)
    : null;
}

export function toResearchNoteSummary(
  row: Omit<PatResearchNoteRow, 'body'>
): PatResearchNoteSummary {
  return {
    asOf: row.asOf?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    holdings: parseHoldings(row.holdings),
    key: row.key,
    kind: toKind(row.kind),
    links: parseLinks(row.links),
    revision: row.revision,
    sha256: row.sha256,
    source: row.source ?? null,
    status: toStatus(row.status),
    summary: row.summary,
    title: row.title,
    updatedAt: row.updatedAt.toISOString()
  };
}

export function toResearchNote(row: PatResearchNoteRow): PatResearchNote {
  return {
    ...toResearchNoteSummary(row),
    body: row.body
  };
}

export function toResearchNoteRevision(
  row: PatResearchNoteRevisionRow
): PatResearchNoteRevision {
  const content = (row.content ?? {}) as Record<string, unknown>;

  return {
    content: {
      asOf: typeof content.asOf === 'string' ? content.asOf : null,
      body: typeof content.body === 'string' ? content.body : '',
      holdings: parseHoldings(content.holdings),
      kind: toKind(String(content.kind)),
      links: parseLinks(content.links),
      source: typeof content.source === 'string' ? content.source : null,
      status: toStatus(
        typeof content.status === 'string' ? content.status : null
      ),
      summary: typeof content.summary === 'string' ? content.summary : '',
      title: typeof content.title === 'string' ? content.title : ''
    },
    createdAt: row.createdAt.toISOString(),
    key: row.key,
    revision: row.revision,
    sha256: row.sha256
  };
}
