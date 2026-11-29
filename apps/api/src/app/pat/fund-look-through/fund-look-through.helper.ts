/**
 * Fork (prob32/ghostfolio_PSR): pure helpers of the fund look-through, which
 * reads the countries and the holdings of a fund from its latest N-PORT
 * filing at the SEC. They hold no state and do no I/O.
 */
import { countries as countryList } from 'countries-list';
import { createHash } from 'node:crypto';

export interface FundSeries {
  cik: string;
  classId: string;
  seriesId: string;
}

export interface FundCountry {
  code: string;
  /** Share of the holdings with a country, as a fraction */
  weight: number;
}

export interface FundHolding {
  name: string;
  /** Share of the net assets of the fund, as a fraction */
  weight: number;
}

export interface NportPortfolio {
  countries: FundCountry[];
  holdings: FundHolding[];
  /** Holdings which count towards the countries */
  holdingsCounted: number;
  reportDate?: string;
  seriesId?: string;
}

/** Holdings kept per fund, the largest first */
export const MAX_FUND_HOLDINGS = 100;

/**
 * Categories of N-PORT which say nothing about the country exposure of a
 * fund: derivatives (DCO, DCR, DE, DFE, DIR, DO) and short-term investment
 * vehicles (STIV), e.g. the cash collateral of securities lending
 */
const EXCLUDED_ASSET_CATEGORIES = new Set([
  'DCO',
  'DCR',
  'DE',
  'DFE',
  'DIR',
  'DO',
  'STIV'
]);

/**
 * Maps the tickers of company_tickers_mf.json, whose rows are
 * [cik, seriesId, classId, symbol], to their series
 */
export function parseFundTickers(json: unknown) {
  const tickers = new Map<string, FundSeries>();
  const { data, fields } = (json ?? {}) as {
    data?: unknown[][];
    fields?: string[];
  };

  const index = (field: string, fallback: number) => {
    const position = fields?.indexOf(field) ?? -1;

    return position >= 0 ? position : fallback;
  };

  const cikIndex = index('cik', 0);
  const seriesIdIndex = index('seriesId', 1);
  const classIdIndex = index('classId', 2);
  const symbolIndex = index('symbol', 3);

  for (const row of Array.isArray(data) ? data : []) {
    const symbol = toText(row?.[symbolIndex]).toUpperCase();
    const seriesId = toText(row?.[seriesIdIndex]);

    if (symbol && /^S\d{9}$/.test(seriesId) && !tickers.has(symbol)) {
      tickers.set(symbol, {
        seriesId,
        cik: toText(row[cikIndex]),
        classId: toText(row[classIdIndex])
      });
    }
  }

  return tickers;
}

/** The series of a Yahoo symbol, which writes BRK.B as BRK-B */
export function findFundSeries(
  tickers: Map<string, FundSeries>,
  symbol: string
) {
  const normalized = symbol.trim().toUpperCase();

  return tickers.get(normalized) ?? tickers.get(normalized.replace(/-/g, '.'));
}

export interface NportFiling {
  accessionNumber: string;
  filingDate: string;
  /** The SGML header, which names the series of the filing */
  headerUrl: string;
  primaryDocumentUrl: string;
}

/**
 * The N-PORT filings in the submissions of a registrant (data.sec.gov), the
 * newest first, filed on or after the given date. A trust files one per
 * series, and only the header of a filing says which series it is.
 */
export function getNportFilings({
  cik,
  since,
  submissions
}: {
  cik: string;
  since: string;
  submissions: unknown;
}): NportFiling[] {
  const recent = (
    submissions as {
      filings?: {
        recent?: {
          accessionNumber?: string[];
          filingDate?: string[];
          form?: string[];
        };
      };
    }
  )?.filings?.recent;

  const filings: NportFiling[] = [];
  const cikNumber = String(Number(cik));

  (recent?.form ?? []).forEach((form, index) => {
    const accessionNumber = recent.accessionNumber?.[index] ?? '';
    const filingDate = recent.filingDate?.[index] ?? '';

    if (
      !form?.startsWith('NPORT-P') ||
      !/^\d{10}-\d{2}-\d{6}$/.test(accessionNumber) ||
      filingDate < since ||
      cikNumber === 'NaN'
    ) {
      return;
    }

    const folder = getFilingFolder({ accessionNumber, cik: cikNumber });

    filings.push({
      accessionNumber,
      filingDate,
      headerUrl: getFilingHeaderUrl({ accessionNumber, cik: cikNumber }),
      primaryDocumentUrl: `${folder}/primary_doc.xml`
    });
  });

  return filings.sort((a, b) => {
    return b.filingDate.localeCompare(a.filingDate);
  });
}

/** The header (.hdr.sgml) of a filing, which names its series and classes */
export function getFilingHeaderUrl({
  accessionNumber,
  cik
}: {
  accessionNumber: string;
  cik: string;
}) {
  return `${getFilingFolder({ accessionNumber, cik })}/${accessionNumber}.hdr.sgml`;
}

export interface FullTextSearchHit {
  accessionNumber: string;
  cik: string;
  fileDate: string;
}

/** Forms of a prospectus, which name the ticker of every class they offer */
const PROSPECTUS_FORMS = new Set(['485BPOS', '497', '497K']);

/**
 * The prospectuses among the hits of the full-text search of EDGAR
 * (efts.sec.gov), the newest first. A new share class, e.g. the ETF class of
 * a mutual fund, can be missing from the list of tickers for months, while
 * its prospectus names its ticker from the start.
 */
export function parseFullTextSearchHits(json: unknown): FullTextSearchHit[] {
  const hits = (json as { hits?: { hits?: unknown } })?.hits?.hits;
  const results: FullTextSearchHit[] = [];

  for (const hit of Array.isArray(hits) ? hits : []) {
    const { _id, _source } = (hit ?? {}) as {
      _id?: unknown;
      _source?: {
        adsh?: unknown;
        ciks?: unknown;
        file_date?: unknown;
        form?: unknown;
        root_forms?: unknown;
      };
    };

    const forms = [
      _source?.form,
      ...(Array.isArray(_source?.root_forms)
        ? (_source.root_forms as unknown[])
        : [])
    ].map(toText);

    const accessionNumber = toText(_source?.adsh) || toText(_id).split(':')[0];
    const cik = toText(
      Array.isArray(_source?.ciks) ? _source.ciks[0] : undefined
    );

    if (
      !forms.some((form) => {
        return PROSPECTUS_FORMS.has(form.toUpperCase());
      }) ||
      !/^\d{10}-\d{2}-\d{6}$/.test(accessionNumber) ||
      !/^\d{1,10}$/.test(cik) ||
      results.some((result) => {
        return result.accessionNumber === accessionNumber;
      })
    ) {
      continue;
    }

    results.push({
      accessionNumber,
      cik: String(Number(cik)),
      fileDate: toText(_source?.file_date)
    });
  }

  return results.sort((a, b) => {
    return b.fileDate.localeCompare(a.fileDate);
  });
}

/**
 * The series of a symbol in a filing header: the series with a class of that
 * ticker, or else the only series of the header, as a new class may not have
 * its ticker in the header yet
 */
export function findSeriesInHeader(
  tickersBySeries: Map<string, string[]>,
  symbol: string
) {
  const normalized = symbol.trim().toUpperCase();

  for (const [seriesId, tickers] of tickersBySeries) {
    if (tickers.includes(normalized)) {
      return seriesId;
    }
  }

  return tickersBySeries.size === 1
    ? [...tickersBySeries.keys()][0]
    : undefined;
}

/** The series of a filing header (.hdr.sgml) with the tickers of their classes */
export function parseFilingHeaderSeries(sgml: string) {
  const tickersBySeries = new Map<string, string[]>();

  for (const [, series] of sgml.matchAll(/<SERIES>([\s\S]*?)<\/SERIES>/g)) {
    const seriesId = /<SERIES-ID>\s*(S\d{9})/.exec(series)?.[1];

    if (!seriesId) {
      continue;
    }

    tickersBySeries.set(
      seriesId,
      [...series.matchAll(/<CLASS-CONTRACT-TICKER-SYMBOL>\s*([^\s<]+)/g)].map(
        ([, ticker]) => {
          return ticker.toUpperCase();
        }
      )
    );
  }

  return tickersBySeries;
}

/**
 * Countries and holdings of an N-PORT filing (primary_doc.xml). A country
 * weighs the share of the long holdings with that country, without
 * derivatives and short-term investment vehicles; a holding weighs its
 * share of the net assets.
 */
export function parseNportPortfolio(xml: string): NportPortfolio {
  const valueByCountry = new Map<string, number>();
  const weightByName = new Map<string, number>();
  let holdingsCounted = 0;
  let totalValue = 0;

  for (const [, security] of xml.matchAll(
    /<(?:[\w-]+:)?invstOrSec>([\s\S]*?)<\/(?:[\w-]+:)?invstOrSec>/g
  )) {
    const percentage = Number(getTagText(security, 'pctVal'));
    const assetCategory = (
      getTagText(security, 'assetCat') ??
      /<(?:[\w-]+:)?assetConditional\b[^>]*\bassetCat="([^"]*)"/.exec(
        security
      )?.[1] ??
      ''
    ).toUpperCase();

    if (
      !(percentage > 0) ||
      getTagText(security, 'payoffProfile')?.toLowerCase() === 'short' ||
      EXCLUDED_ASSET_CATEGORIES.has(assetCategory)
    ) {
      continue;
    }

    const name = (
      getTagText(security, 'name') ??
      getTagText(security, 'title') ??
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    if (name && name.toUpperCase() !== 'N/A') {
      weightByName.set(name, (weightByName.get(name) ?? 0) + percentage / 100);
    }

    const code = getTagText(security, 'invCountry')?.toUpperCase();

    if (code && code in countryList) {
      valueByCountry.set(code, (valueByCountry.get(code) ?? 0) + percentage);
      totalValue += percentage;
      holdingsCounted++;
    }
  }

  const countries = [...valueByCountry.entries()]
    .map(([code, value]) => {
      return { code, weight: round(value / totalValue) };
    })
    .filter(({ weight }) => {
      return weight > 0;
    })
    .sort((a, b) => {
      return b.weight - a.weight || a.code.localeCompare(b.code);
    });

  const holdings = [...weightByName.entries()]
    .map(([name, weight]) => {
      return { name, weight: round(weight) };
    })
    .sort((a, b) => {
      return b.weight - a.weight || a.name.localeCompare(b.name);
    })
    .slice(0, MAX_FUND_HOLDINGS);

  return {
    countries,
    holdings,
    holdingsCounted,
    reportDate: getTagText(xml, 'repPdDate'),
    seriesId: getTagText(xml, 'seriesId')
  };
}

/**
 * A hash of countries and holdings which does not depend on the order of
 * the keys, as Postgres stores a JSON object with its keys reordered
 */
export function getLookThroughHash({
  countries,
  holdings
}: {
  countries: unknown;
  holdings: unknown;
}) {
  return createHash('sha256')
    .update(toCanonicalJson({ countries, holdings }))
    .digest('hex');
}

export function isNonEmptyArray(value: unknown) {
  return Array.isArray(value) && value.length > 0;
}

function toCanonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(toCanonicalJson).join(',')}]`;
  }

  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => {
        return `${JSON.stringify(key)}:${toCanonicalJson(value[key])}`;
      })
      .join(',')}}`;
  }

  return JSON.stringify(value ?? null);
}

function getFilingFolder({
  accessionNumber,
  cik
}: {
  accessionNumber: string;
  cik: string;
}) {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionNumber.replace(/-/g, '')}`;
}

function getTagText(xml: string, tag: string) {
  const match = new RegExp(
    `<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`
  ).exec(xml);

  return match ? decodeEntities(match[1]).trim() : undefined;
}

function decodeEntities(text: string) {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      return String.fromCharCode(Number(code));
    })
    .replace(/&amp;/g, '&');
}

/** A string or a number of a JSON row as trimmed text, else empty */
function toText(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}

function round(value: number) {
  return Math.round(value * 1e6) / 1e6;
}
