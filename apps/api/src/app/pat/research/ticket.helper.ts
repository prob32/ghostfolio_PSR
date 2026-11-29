/**
 * Fork (prob32/ghostfolio_PSR): pure functions of the trade tickets.
 */
import {
  PAT_TICKET_ACTIONS,
  PAT_TICKET_ORDER_TYPES,
  PAT_TICKET_SIZING_TYPES,
  PAT_TICKET_STATUSES,
  PAT_TICKET_TIMES_IN_FORCE
} from '@ghostfolio/common/pat/research';
import type {
  PatTicketCitation,
  PatTicketLeg,
  PatTicketStatus,
  PatTradeTicket
} from '@ghostfolio/common/pat/research';

import {
  DataSource,
  PatTradeTicket as PatTradeTicketRow
} from '@prisma/client';
import { createHash } from 'node:crypto';

/** The content of a ticket, which its hash covers */
export interface PatTicketContent {
  citations: PatTicketCitation[];
  executionNotes: string;
  legs: PatTicketLeg[];
  reasoning: string;
  summary: string;
  title: string;
}

function isOneOf<T extends string>(values: readonly T[], value: unknown) {
  return (
    typeof value === 'string' && (values as readonly string[]).includes(value)
  );
}

/**
 * Gives the rules which the legs and citations break, which the validation of
 * single fields cannot see, e.g. "Leg 1: ALL is only for SELL"
 */
export function getTicketProblems({
  citations,
  legs
}: Pick<PatTicketContent, 'citations' | 'legs'>) {
  const problems: string[] = [];

  legs.forEach(({ action, limitPrice, orderType, sizing }, index) => {
    const leg = `Leg ${index + 1}`;

    if (['ALL', 'FRACTION'].includes(sizing.type) && action !== 'SELL') {
      problems.push(`${leg}: ${sizing.type} is only for SELL`);
    }

    if (sizing.type === 'ALL' && sizing.value !== undefined) {
      problems.push(`${leg}: ALL takes no value`);
    }

    if (sizing.type !== 'ALL' && sizing.value === undefined) {
      problems.push(`${leg}: ${sizing.type} needs a value`);
    }

    if (sizing.type === 'FRACTION' && sizing.value > 1) {
      problems.push(`${leg}: FRACTION is at most 1 (all of the position)`);
    }

    if (orderType === 'LIMIT' && limitPrice === undefined) {
      problems.push(`${leg}: LIMIT needs a limitPrice`);
    }

    if (orderType === 'MARKET' && limitPrice !== undefined) {
      problems.push(`${leg}: MARKET takes no limitPrice`);
    }
  });

  citations.forEach(({ noteKey, url }, index) => {
    if (!noteKey && !url) {
      problems.push(`Citation ${index + 1}: needs a noteKey or a url`);
    }
  });

  return problems;
}

/**
 * Gives the sha256 of the content. The fields are hashed in a fixed order,
 * hence the same content gives the same hash, however the caller orders the
 * properties of the body. Pat's decision names this hash, so that a ticket
 * which changed after Pat opened it cannot be approved by mistake.
 */
export function getTicketContentHash(content: PatTicketContent) {
  const canonical = [
    content.citations.map(({ label, noteKey, url }) => {
      return [label, noteKey ?? null, url ?? null];
    }),
    content.executionNotes,
    content.legs.map((leg) => {
      return [
        leg.accountId,
        leg.action,
        leg.dataSource,
        leg.limitPrice ?? null,
        leg.note ?? null,
        leg.orderType,
        leg.sizing.type,
        leg.sizing.value ?? null,
        leg.symbol,
        leg.timeInForce
      ];
    }),
    content.reasoning,
    content.summary,
    content.title
  ];

  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Reads the legs of a row, skipping entries which are not well-formed */
export function parseLegs(value: unknown): PatTicketLeg[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    const leg = (entry ?? {}) as Record<string, unknown>;
    const sizing = (leg.sizing ?? {}) as Record<string, unknown>;

    if (
      typeof leg.accountId !== 'string' ||
      !isOneOf(PAT_TICKET_ACTIONS, leg.action) ||
      typeof leg.dataSource !== 'string' ||
      !(leg.dataSource in DataSource) ||
      !isOneOf(PAT_TICKET_ORDER_TYPES, leg.orderType) ||
      !isOneOf(PAT_TICKET_SIZING_TYPES, sizing.type) ||
      typeof leg.symbol !== 'string' ||
      !isOneOf(PAT_TICKET_TIMES_IN_FORCE, leg.timeInForce)
    ) {
      return [];
    }

    return [
      {
        accountId: leg.accountId,
        action: leg.action,
        dataSource: leg.dataSource as DataSource,
        ...(typeof leg.limitPrice === 'number'
          ? { limitPrice: leg.limitPrice }
          : {}),
        ...(typeof leg.note === 'string' ? { note: leg.note } : {}),
        orderType: leg.orderType,
        sizing: {
          type: sizing.type,
          ...(typeof sizing.value === 'number' ? { value: sizing.value } : {})
        },
        symbol: leg.symbol,
        timeInForce: leg.timeInForce
      } as PatTicketLeg
    ];
  });
}

/** Reads the citations of a row, skipping entries which are not well-formed */
export function parseCitations(value: unknown): PatTicketCitation[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    const { label, noteKey, url } = (entry ?? {}) as Record<string, unknown>;

    if (typeof label !== 'string') {
      return [];
    }

    return [
      {
        label,
        ...(typeof noteKey === 'string' ? { noteKey } : {}),
        ...(typeof url === 'string' ? { url } : {})
      }
    ];
  });
}

export function toTicketStatus(status: string): PatTicketStatus {
  return isOneOf(PAT_TICKET_STATUSES, status)
    ? (status as PatTicketStatus)
    : 'WITHDRAWN';
}

export function toTradeTicket(
  row: PatTradeTicketRow,
  accountNames: Map<string, string | null>
): PatTradeTicket {
  return {
    citations: parseCitations(row.citations),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionNote: row.decisionNote ?? null,
    executionNotes: row.executionNotes,
    key: row.key,
    legs: parseLegs(row.legs).map((leg) => {
      return { ...leg, accountName: accountNames.get(leg.accountId) ?? null };
    }),
    placedAt: row.placedAt?.toISOString() ?? null,
    placedNote: row.placedNote ?? null,
    reasoning: row.reasoning,
    revision: row.revision,
    sha256: row.sha256,
    status: toTicketStatus(row.status),
    summary: row.summary,
    title: row.title,
    updatedAt: row.updatedAt.toISOString(),
    withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
    withdrawnNote: row.withdrawnNote ?? null
  };
}
