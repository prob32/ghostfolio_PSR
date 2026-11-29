import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import 'reflect-metadata';

import { getPatTicketConfig } from './ticket.config';
import { DecidePatTradeTicketDto, UpsertPatTradeTicketDto } from './ticket.dto';
import {
  getTicketContentHash,
  getTicketProblems,
  parseLegs,
  PatTicketContent
} from './ticket.helper';

const SELL_ALL = {
  accountId: 'acc-individual',
  action: 'SELL',
  dataSource: 'YAHOO',
  orderType: 'MARKET',
  sizing: { type: 'ALL' },
  symbol: 'DFAC',
  timeInForce: 'DAY'
} as const;

const CONTENT: PatTicketContent = {
  citations: [{ label: 'Memo', noteKey: 'CP-001' }],
  executionNotes: '',
  legs: [SELL_ALL],
  reasoning: 'Reasoning',
  summary: 'Summary',
  title: 'Title'
};

function getErrors(dto: object, body: Record<string, unknown>) {
  return validateSync(plainToInstance(dto as any, body) as object, {
    forbidNonWhitelisted: true,
    whitelist: true
  }).map(({ property }) => {
    return property;
  });
}

describe('getPatTicketConfig', () => {
  it('reads the list of the accounts', () => {
    expect(getPatTicketConfig({}).accountIds).toEqual([]);
    expect(
      getPatTicketConfig({ PAT_TICKET_ACCOUNT_IDS: ' a, ,b,a ' }).accountIds
    ).toEqual(['a', 'b']);
  });
});

describe('getTicketProblems', () => {
  it('accepts well-formed legs', () => {
    expect(getTicketProblems(CONTENT)).toEqual([]);
    expect(
      getTicketProblems({
        ...CONTENT,
        legs: [
          {
            ...SELL_ALL,
            limitPrice: 0.2912,
            orderType: 'LIMIT',
            sizing: { type: 'SHARES', value: 12.345 }
          },
          {
            ...SELL_ALL,
            action: 'BUY',
            sizing: { type: 'AMOUNT', value: 1000.29 }
          }
        ]
      })
    ).toEqual([]);
  });

  it.each([
    [{ ...SELL_ALL, action: 'BUY' as const }, 'Leg 1: ALL is only for SELL'],
    [
      { ...SELL_ALL, sizing: { type: 'ALL' as const, value: 3 } },
      'Leg 1: ALL takes no value'
    ],
    [
      { ...SELL_ALL, sizing: { type: 'SHARES' as const } },
      'Leg 1: SHARES needs a value'
    ],
    [
      { ...SELL_ALL, sizing: { type: 'FRACTION' as const, value: 1.5 } },
      'Leg 1: FRACTION is at most 1 (all of the position)'
    ],
    [
      { ...SELL_ALL, orderType: 'LIMIT' as const },
      'Leg 1: LIMIT needs a limitPrice'
    ],
    [{ ...SELL_ALL, limitPrice: 10 }, 'Leg 1: MARKET takes no limitPrice'],
    // More decimals would be rounded on the order ticket at Schwab
    [
      { ...SELL_ALL, sizing: { type: 'SHARES' as const, value: 1.2345 } },
      'Leg 1: SHARES has at most 3 decimals'
    ],
    [
      {
        ...SELL_ALL,
        action: 'BUY' as const,
        sizing: { type: 'AMOUNT' as const, value: 1000.005 }
      },
      'Leg 1: AMOUNT has at most 2 decimals'
    ],
    [
      { ...SELL_ALL, limitPrice: 35.12345, orderType: 'LIMIT' as const },
      'Leg 1: limitPrice has at most 4 decimals'
    ]
  ])('finds %j', (leg, problem) => {
    expect(getTicketProblems({ ...CONTENT, legs: [leg] })).toEqual([problem]);
  });

  it('needs a note or a link in each citation', () => {
    expect(
      getTicketProblems({ ...CONTENT, citations: [{ label: 'Trust me' }] })
    ).toEqual(['Citation 1: needs a noteKey or a url']);
  });
});

describe('getTicketContentHash', () => {
  it('ignores the order of the properties and sees every field', () => {
    const hash = getTicketContentHash(CONTENT);

    expect(
      getTicketContentHash(
        Object.fromEntries(
          Object.entries(CONTENT).reverse()
        ) as unknown as PatTicketContent
      )
    ).toBe(hash);
    expect(
      getTicketContentHash({
        ...CONTENT,
        legs: [{ ...SELL_ALL, symbol: 'DFAU' }]
      })
    ).not.toBe(hash);
    expect(getTicketContentHash({ ...CONTENT, executionNotes: 'x' })).not.toBe(
      hash
    );
  });
});

describe('parseLegs', () => {
  it('skips legs which are not well-formed', () => {
    expect(
      parseLegs([SELL_ALL, { ...SELL_ALL, action: 'SHORT' }, null])
    ).toEqual([SELL_ALL]);
  });
});

describe('UpsertPatTradeTicketDto', () => {
  const body = { ...CONTENT, legs: [SELL_ALL] };

  it('accepts a well-formed ticket', () => {
    expect(getErrors(UpsertPatTradeTicketDto, body)).toEqual([]);
  });

  it.each([
    ['citations', { citations: [] }],
    ['legs', { legs: [] }],
    ['legs', { legs: [{ ...SELL_ALL, sizing: { type: 'ALL', value: -1 } }] }],
    ['legs', { legs: [{ ...SELL_ALL, timeInForce: 'FOREVER' }] }],
    ['legs', { legs: [{ ...SELL_ALL, sizing: undefined }] }],
    ['legs', { legs: [{ ...SELL_ALL, sizing: 'ALL' }] }],
    ['citations', { citations: [{ label: 'X', url: 'javascript:alert(1)' }] }],
    ['citations', { citations: [{ label: 'X', noteKey: '../etc' }] }],
    ['reasoning', { reasoning: '' }]
  ])('refuses a wrong %s', (property, change) => {
    expect(
      getErrors(UpsertPatTradeTicketDto, { ...body, ...change })
    ).toContain(property);
  });

  // The status belongs to the decision route, which only Pat can call
  // The API sets the revision and hash of a cited note, never the caller
  it('refuses the revision or hash of a cited note', () => {
    expect(
      getErrors(UpsertPatTradeTicketDto, {
        ...body,
        citations: [{ label: 'Memo', noteKey: 'CP-001', noteRevision: 1 }]
      })
    ).toContain('citations');
  });

  it('refuses a status in the ticket', () => {
    expect(
      getErrors(UpsertPatTradeTicketDto, { ...body, status: 'APPROVED' })
    ).toContain('status');
  });
});

describe('DecidePatTradeTicketDto', () => {
  it('needs a decision and the hash of the content', () => {
    expect(
      getErrors(DecidePatTradeTicketDto, {
        decision: 'APPROVED',
        sha256: 'a'.repeat(64)
      })
    ).toEqual([]);
    expect(
      getErrors(DecidePatTradeTicketDto, {
        decision: 'PLACED',
        sha256: 'a'.repeat(63)
      })
    ).toEqual(['decision', 'sha256']);
  });
});
