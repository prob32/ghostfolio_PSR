import {
  findFundSeries,
  findSeriesInHeader,
  getFilingHeaderUrl,
  getLookThroughHash,
  getNportFilings,
  MAX_FUND_HOLDINGS,
  parseFilingHeaderSeries,
  parseFullTextSearchHits,
  parseFundTickers,
  parseNportPortfolio
} from './fund-look-through.helper';

/** An N-PORT holding as the SEC publishes it in primary_doc.xml */
function security({
  assetCategory = '<assetCat>EC</assetCat>',
  country = 'US',
  name,
  payoff = 'Long',
  percentage
}: {
  assetCategory?: string;
  country?: string;
  name: string;
  payoff?: string;
  percentage: string;
}) {
  return `
    <invstOrSec>
      <name>${name}</name>
      <lei>N/A</lei>
      <title>${name}</title>
      <cusip>000000000</cusip>
      <balance>100</balance>
      <units>NS</units>
      <curCd>USD</curCd>
      <valUSD>1000</valUSD>
      <pctVal>${percentage}</pctVal>
      <payoffProfile>${payoff}</payoffProfile>
      ${assetCategory}
      <issuerCat>CORP</issuerCat>
      ${country ? `<invCountry>${country}</invCountry>` : ''}
      <isRestrictedSec>N</isRestrictedSec>
      <fairValLevel>1</fairValLevel>
    </invstOrSec>`;
}

function nportDocument(securities: string[], seriesId = 'S000070906') {
  return `<?xml version="1.0" encoding="UTF-8"?>
<edgarSubmission xmlns="http://www.sec.gov/edgar/nport" xmlns:com="http://www.sec.gov/edgar/common">
  <headerData>
    <submissionType>NPORT-P</submissionType>
    <seriesClassInfo>
      <seriesId>${seriesId}</seriesId>
      <classId>C000226034</classId>
    </seriesClassInfo>
  </headerData>
  <formData>
    <genInfo>
      <regName>Dimensional ETF Trust</regName>
      <seriesName>Example Fund</seriesName>
      <seriesId>${seriesId}</seriesId>
      <repPdEnd>2026-10-31</repPdEnd>
      <repPdDate>2026-08-31</repPdDate>
    </genInfo>
    <invstOrSecs>${securities.join('')}
    </invstOrSecs>
  </formData>
</edgarSubmission>`;
}

describe('Fund look-through helper', () => {
  describe('parseFundTickers', () => {
    it('maps the symbols to their series by the names of the fields', () => {
      const tickers = parseFundTickers({
        fields: ['cik', 'seriesId', 'classId', 'symbol'],
        data: [
          [1816125, 'S000070906', 'C000226034', 'dfas'],
          [1816125, 'S000075152', 'C000233886', 'DFIC'],
          [52848, 'S000004445', 'C000012167', 'VPU'],
          [52848, 'S000004445', 'C000999999', 'VPU'],
          [12345, 'NOT-A-SERIES', 'C000000001', 'BAD'],
          [12345, 'S000000001', 'C000000002', '']
        ]
      });

      expect([...tickers.keys()]).toEqual(['DFAS', 'DFIC', 'VPU']);
      expect(tickers.get('DFAS')).toEqual({
        cik: '1816125',
        classId: 'C000226034',
        seriesId: 'S000070906'
      });
      // The first row of a symbol wins
      expect(tickers.get('VPU').classId).toBe('C000012167');
    });

    it('follows the fields when their order changes', () => {
      const tickers = parseFundTickers({
        fields: ['symbol', 'cik', 'classId', 'seriesId'],
        data: [['XAR', 1064642, 'C000033403', 'S000012318']]
      });

      expect(tickers.get('XAR')).toEqual({
        cik: '1064642',
        classId: 'C000033403',
        seriesId: 'S000012318'
      });
    });

    it('gives an empty map for an unexpected answer', () => {
      expect(parseFundTickers(undefined).size).toBe(0);
      expect(parseFundTickers({ data: 'nope' }).size).toBe(0);
    });
  });

  describe('findFundSeries', () => {
    it('finds a symbol which Yahoo writes with a dash', () => {
      const tickers = parseFundTickers({
        fields: ['cik', 'seriesId', 'classId', 'symbol'],
        data: [[1, 'S000000001', 'C000000001', 'ABC.B']]
      });

      expect(findFundSeries(tickers, ' abc-b ')?.seriesId).toBe('S000000001');
      expect(findFundSeries(tickers, 'ABC')).toBeUndefined();
    });
  });

  describe('getNportFilings', () => {
    const submissions = {
      filings: {
        recent: {
          accessionNumber: [
            '0001137439-26-000101',
            '0001137439-26-000102',
            '0001137439-26-000103',
            '0001137439-25-000104',
            'not-an-accession',
            '0001137439-26-000106'
          ],
          filingDate: [
            '2026-08-28',
            '2026-10-27',
            '2026-10-27',
            '2025-11-27',
            '2026-10-27',
            '2026-09-30'
          ],
          form: [
            'NPORT-P',
            'NPORT-P',
            'N-CEN',
            'NPORT-P',
            'NPORT-P',
            'NPORT-P/A'
          ]
        }
      }
    };

    it('gives the N-PORT filings since a date, the newest first', () => {
      const filings = getNportFilings({
        submissions,
        cik: '0001816125',
        since: '2026-05-01'
      });

      expect(
        filings.map(({ accessionNumber }) => {
          return accessionNumber;
        })
      ).toEqual([
        '0001137439-26-000102',
        '0001137439-26-000106',
        '0001137439-26-000101'
      ]);

      expect(filings[0]).toEqual({
        accessionNumber: '0001137439-26-000102',
        filingDate: '2026-10-27',
        headerUrl:
          'https://www.sec.gov/Archives/edgar/data/1816125/000113743926000102/0001137439-26-000102.hdr.sgml',
        primaryDocumentUrl:
          'https://www.sec.gov/Archives/edgar/data/1816125/000113743926000102/primary_doc.xml'
      });
    });

    it('gives nothing for an invalid CIK or unexpected submissions', () => {
      expect(
        getNportFilings({ submissions, cik: 'abc', since: '2026-05-01' })
      ).toEqual([]);
      expect(
        getNportFilings({ cik: '1', since: '2026-05-01', submissions: {} })
      ).toEqual([]);
    });
  });

  describe('parseFilingHeaderSeries', () => {
    it('gives the series of a header with the tickers of their classes', () => {
      const header = `<SEC-HEADER>
<ACCESSION-NUMBER>0001137439-26-000102
<TYPE>NPORT-P
<SERIES-AND-CLASSES-CONTRACTS-DATA>
<EXISTING-SERIES-AND-CLASSES-CONTRACTS>
<SERIES>
<OWNER-CIK>0001816125
<SERIES-ID>S000086503
<SERIES-NAME>Dimensional US Mid Cap ETF
<CLASS-CONTRACT>
<CLASS-CONTRACT-ID>C000246012
<CLASS-CONTRACT-NAME>Dimensional US Mid Cap ETF
<CLASS-CONTRACT-TICKER-SYMBOL>dfmc
</CLASS-CONTRACT>
</SERIES>
<SERIES>
<OWNER-CIK>0001816125
<SERIES-ID>S000070906
<CLASS-CONTRACT>
<CLASS-CONTRACT-ID>C000226034
</CLASS-CONTRACT>
</SERIES>
</EXISTING-SERIES-AND-CLASSES-CONTRACTS>
</SERIES-AND-CLASSES-CONTRACTS-DATA>
</SEC-HEADER>`;

      expect([...parseFilingHeaderSeries(header).entries()]).toEqual([
        ['S000086503', ['DFMC']],
        ['S000070906', []]
      ]);
    });

    it('gives an empty map for a header without series', () => {
      expect(parseFilingHeaderSeries('<SEC-HEADER></SEC-HEADER>').size).toBe(0);
    });
  });

  describe('parseNportPortfolio', () => {
    it('weighs the countries by the long holdings and the holdings by the net assets', () => {
      const portfolio = parseNportPortfolio(
        nportDocument([
          security({ name: 'Apple Inc', percentage: '30' }),
          security({
            country: 'JP',
            name: 'Toyota Motor Corp',
            percentage: '10'
          }),
          security({
            country: 'JP',
            name: 'Sony Group Corp',
            percentage: '10'
          }),
          // Without a country it counts as a holding but not as a country
          security({ country: '', name: 'Some Trust', percentage: '5' }),
          // An unknown code is no country
          security({ country: 'XX', name: 'Unknown Ltd', percentage: '5' })
        ])
      );

      expect(portfolio.countries).toEqual([
        { code: 'US', weight: 0.6 },
        { code: 'JP', weight: 0.4 }
      ]);
      expect(portfolio.holdings).toEqual([
        { name: 'Apple Inc', weight: 0.3 },
        { name: 'Sony Group Corp', weight: 0.1 },
        { name: 'Toyota Motor Corp', weight: 0.1 },
        { name: 'Some Trust', weight: 0.05 },
        { name: 'Unknown Ltd', weight: 0.05 }
      ]);
      expect(portfolio.holdingsCounted).toBe(3);
      expect(portfolio.reportDate).toBe('2026-08-31');
      expect(portfolio.seriesId).toBe('S000070906');
    });

    it('leaves out derivatives, short positions, cash vehicles and empty weights', () => {
      const portfolio = parseNportPortfolio(
        nportDocument([
          security({ name: 'Nestle SA', country: 'CH', percentage: '2' }),
          security({
            assetCategory: '<assetCat>DFE</assetCat>',
            name: 'EUR/USD Forward',
            percentage: '1'
          }),
          security({
            assetCategory: '<assetCat>STIV</assetCat>',
            name: 'Securities Lending Collateral',
            percentage: '4'
          }),
          security({
            name: 'Short Position',
            payoff: 'Short',
            percentage: '1'
          }),
          security({ name: 'Worthless', percentage: '0' }),
          security({ name: 'Negative', percentage: '-0.5' }),
          security({
            assetCategory:
              '<assetConditional assetCat="OTHER" description="Rights"/>',
            country: 'GB',
            name: 'Rights Issue',
            percentage: '1'
          })
        ])
      );

      expect(portfolio.countries).toEqual([
        { code: 'CH', weight: 0.666667 },
        { code: 'GB', weight: 0.333333 }
      ]);
      expect(
        portfolio.holdings.map(({ name }) => {
          return name;
        })
      ).toEqual(['Nestle SA', 'Rights Issue']);
    });

    it('reads namespaced tags, decodes entities and adds up lines of a holding', () => {
      const xml = `<nport:edgarSubmission xmlns:nport="http://www.sec.gov/edgar/nport">
  <nport:genInfo><nport:seriesId>S000004445</nport:seriesId><nport:repPdDate>2026-09-30</nport:repPdDate></nport:genInfo>
  <nport:invstOrSec><nport:name>AT&amp;T   Inc</nport:name><nport:pctVal>1.5</nport:pctVal><nport:payoffProfile>Long</nport:payoffProfile><nport:assetCat>EC</nport:assetCat><nport:invCountry>us</nport:invCountry></nport:invstOrSec>
  <nport:invstOrSec><nport:name><![CDATA[AT&T Inc]]></nport:name><nport:pctVal>0.5</nport:pctVal><nport:assetCat>EC</nport:assetCat><nport:invCountry>US</nport:invCountry></nport:invstOrSec>
</nport:edgarSubmission>`;

      expect(parseNportPortfolio(xml)).toEqual({
        countries: [{ code: 'US', weight: 1 }],
        holdings: [{ name: 'AT&T Inc', weight: 0.02 }],
        holdingsCounted: 2,
        reportDate: '2026-09-30',
        seriesId: 'S000004445'
      });
    });

    it(`keeps the ${MAX_FUND_HOLDINGS} largest holdings`, () => {
      const securities = Array.from({ length: MAX_FUND_HOLDINGS + 20 }).map(
        (_, index) => {
          return security({
            name: `Company ${String(index).padStart(3, '0')}`,
            percentage: String((index + 1) / 100)
          });
        }
      );

      const { holdings } = parseNportPortfolio(nportDocument(securities));

      expect(holdings).toHaveLength(MAX_FUND_HOLDINGS);
      expect(holdings[0].name).toBe(`Company ${MAX_FUND_HOLDINGS + 19}`);
      expect(holdings.at(-1).name).toBe('Company 020');
    });

    it('gives no countries for a document without holdings', () => {
      expect(parseNportPortfolio('<edgarSubmission/>')).toEqual({
        countries: [],
        holdings: [],
        holdingsCounted: 0,
        reportDate: undefined,
        seriesId: undefined
      });
    });
  });

  describe('getLookThroughHash', () => {
    it('does not depend on the order of the keys', () => {
      expect(
        getLookThroughHash({
          countries: [{ code: 'US', weight: 0.6 }],
          holdings: [{ name: 'Apple Inc', weight: 0.3 }]
        })
      ).toBe(
        getLookThroughHash({
          holdings: [{ weight: 0.3, name: 'Apple Inc' }],
          countries: [{ weight: 0.6, code: 'US' }]
        })
      );
    });

    it('changes with a value or the order of an array', () => {
      const hash = getLookThroughHash({
        countries: [
          { code: 'US', weight: 0.6 },
          { code: 'JP', weight: 0.4 }
        ],
        holdings: []
      });

      expect(
        getLookThroughHash({
          countries: [
            { code: 'JP', weight: 0.4 },
            { code: 'US', weight: 0.6 }
          ],
          holdings: []
        })
      ).not.toBe(hash);
      expect(
        getLookThroughHash({
          countries: [
            { code: 'US', weight: 0.7 },
            { code: 'JP', weight: 0.3 }
          ],
          holdings: []
        })
      ).not.toBe(hash);
    });
  });
  describe('parseFullTextSearchHits', () => {
    it('gives the prospectuses among the hits, the newest first', () => {
      const hits = parseFullTextSearchHits({
        hits: {
          hits: [
            {
              _id: '0001137439-26-000010:d10.htm',
              _source: {
                ciks: ['0000355437'],
                file_date: '2026-03-20',
                form: '497K'
              }
            },
            {
              _id: '0001137439-26-000020:d20.htm',
              _source: {
                adsh: '0001137439-26-000020',
                ciks: ['0000355437', '0001816125'],
                file_date: '2026-06-30',
                form: '485BPOS/A',
                root_forms: ['485BPOS']
              }
            },
            // The same filing again, for another of its documents
            {
              _id: '0001137439-26-000010:d11.htm',
              _source: {
                ciks: ['0000355437'],
                file_date: '2026-03-20',
                form: '497K'
              }
            },
            // Not a prospectus
            {
              _id: '0000320193-26-000001:10k.htm',
              _source: {
                ciks: ['0000320193'],
                file_date: '2026-10-30',
                form: '10-K'
              }
            },
            // Without a valid accession number or CIK
            { _id: 'nope', _source: { ciks: ['1'], form: '497K' } },
            {
              _id: '0001137439-26-000030:d30.htm',
              _source: { ciks: ['abc'], form: '497K' }
            }
          ]
        }
      });

      expect(hits).toEqual([
        {
          accessionNumber: '0001137439-26-000020',
          cik: '355437',
          fileDate: '2026-06-30'
        },
        {
          accessionNumber: '0001137439-26-000010',
          cik: '355437',
          fileDate: '2026-03-20'
        }
      ]);

      expect(getFilingHeaderUrl(hits[0])).toBe(
        'https://www.sec.gov/Archives/edgar/data/355437/000113743926000020/0001137439-26-000020.hdr.sgml'
      );
    });

    it('gives nothing for an unexpected answer', () => {
      expect(parseFullTextSearchHits(undefined)).toEqual([]);
      expect(parseFullTextSearchHits({ hits: { hits: 'nope' } })).toEqual([]);
    });
  });

  describe('findSeriesInHeader', () => {
    it('finds the series by the ticker of a class', () => {
      expect(
        findSeriesInHeader(
          new Map([
            ['S000000001', ['DFSCX']],
            ['S000000002', ['DFMC', 'DFUSX']]
          ]),
          'dfmc'
        )
      ).toBe('S000000002');
    });

    it('takes the only series of a header without the ticker', () => {
      expect(
        findSeriesInHeader(new Map([['S000000001', ['DFSCX']]]), 'DFMC')
      ).toBe('S000000001');
    });

    it('gives nothing when several series lack the ticker', () => {
      expect(
        findSeriesInHeader(
          new Map([
            ['S000000001', ['DFSCX']],
            ['S000000002', []]
          ]),
          'DFMC'
        )
      ).toBeUndefined();
    });
  });
});
