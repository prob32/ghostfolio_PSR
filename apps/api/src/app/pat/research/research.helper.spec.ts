import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import 'reflect-metadata';

import { UpsertPatResearchNoteDto } from './research.dto';
import {
  getResearchContentHash,
  isValidResearchKey,
  normalizeAsOf,
  PatResearchContent,
  parseHoldings,
  parseLinks
} from './research.helper';

const CONTENT: PatResearchContent = {
  asOf: '2026-11-29T03:40:02.000Z',
  body: 'Body',
  holdings: [
    { dataSource: 'YAHOO', symbol: 'DFAC' },
    { dataSource: 'YAHOO', symbol: 'VPU' }
  ],
  kind: 'MEMO',
  links: [{ label: 'Memo', url: 'https://claude.ai/artifact/abc' }],
  source: null,
  status: 'DRAFT',
  summary: 'Summary',
  title: 'Title'
};

/** Validates a body as the ValidationPipe of the API does */
function getErrors(body: Record<string, unknown>) {
  return validateSync(plainToInstance(UpsertPatResearchNoteDto, body), {
    forbidNonWhitelisted: true,
    whitelist: true
  }).map(({ property }) => {
    return property;
  });
}

const VALID_BODY = {
  body: 'Body',
  holdings: [{ dataSource: 'YAHOO', symbol: 'VPU' }],
  kind: 'REPORT',
  links: [{ label: 'Pack', url: 'http://desktop:8445/outbox/EP-900' }],
  status: 'CURRENT',
  summary: 'Summary',
  title: 'Title'
};

describe('isValidResearchKey', () => {
  it.each([
    ['CP-001', true],
    ['xray-2026-11', true],
    ['framework_v1.2', true],
    ['', false],
    ['-CP', false],
    ['CP 001', false],
    ['../etc', false],
    ['a'.repeat(64), true],
    ['a'.repeat(65), false]
  ])('%s is %s', (key, expected) => {
    expect(isValidResearchKey(key)).toBe(expected);
  });
});

describe('getResearchContentHash', () => {
  it('ignores the order of the properties', () => {
    const reordered = Object.fromEntries(
      Object.entries(CONTENT).reverse()
    ) as unknown as PatResearchContent;

    expect(getResearchContentHash(reordered)).toBe(
      getResearchContentHash(CONTENT)
    );
  });

  it('changes with any field', () => {
    const hash = getResearchContentHash(CONTENT);

    expect(getResearchContentHash({ ...CONTENT, status: 'PROPOSED' })).not.toBe(
      hash
    );
    expect(getResearchContentHash({ ...CONTENT, asOf: null })).not.toBe(hash);
    expect(
      getResearchContentHash({
        ...CONTENT,
        holdings: [...CONTENT.holdings].reverse()
      })
    ).not.toBe(hash);
  });
});

describe('normalizeAsOf', () => {
  it('gives ISO 8601 in UTC', () => {
    expect(normalizeAsOf('2026-11-29T03:40:02Z')).toBe(
      '2026-11-29T03:40:02.000Z'
    );
    expect(normalizeAsOf('2026-11-28T22:40:02-05:00')).toBe(
      '2026-11-29T03:40:02.000Z'
    );
    expect(normalizeAsOf(undefined)).toBeNull();
    expect(normalizeAsOf('')).toBeNull();
  });
});

describe('parseHoldings and parseLinks', () => {
  it('skip entries which are not well-formed', () => {
    expect(
      parseHoldings([
        { dataSource: 'YAHOO', symbol: 'VPU' },
        { dataSource: 'NOWHERE', symbol: 'X' },
        { symbol: 'Y' },
        null,
        'VPU'
      ])
    ).toEqual([{ dataSource: 'YAHOO', symbol: 'VPU' }]);
    expect(parseHoldings({})).toEqual([]);

    expect(
      parseLinks([{ label: 'A', url: 'https://a.example' }, { label: 'B' }])
    ).toEqual([{ label: 'A', url: 'https://a.example' }]);
  });
});

describe('UpsertPatResearchNoteDto', () => {
  it('accepts a well-formed body', () => {
    expect(getErrors(VALID_BODY)).toEqual([]);
  });

  it.each([
    ['kind', { kind: 'TRADE' }],
    ['status', { status: 'DONE' }],
    ['title', { title: '' }],
    ['summary', { summary: undefined }],
    ['asOf', { asOf: 'yesterday' }],
    ['holdings', { holdings: [{ dataSource: 'NOWHERE', symbol: 'VPU' }] }],
    ['links', { links: [{ label: 'Script', url: 'javascript:alert(1)' }] }],
    ['links', { links: [{ label: 'File', url: 'file:///etc/passwd' }] }],
    ['body', { body: 'x'.repeat(200001) }]
  ])('refuses a wrong %s', (property, change) => {
    expect(getErrors({ ...VALID_BODY, ...change })).toContain(property);
  });

  it('refuses unknown properties', () => {
    expect(getErrors({ ...VALID_BODY, userId: 'someone-else' })).toContain(
      'userId'
    );
  });
});
