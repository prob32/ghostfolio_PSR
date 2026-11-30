import { format, subDays } from 'date-fns';

import { getLookThroughHash } from './fund-look-through.helper';
import { FundLookThroughService } from './fund-look-through.service';
import { SecRequestError } from './sec-edgar-client.service';

interface WhereSymbolProfile {
  where: { symbolProfileId: string };
}

const DIMENSIONAL_CIK = '1816125';
const VANGUARD_CIK = '52848';

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers_mf.json';

function getFolder(cik: string, accessionNumber: string) {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionNumber.replace(/-/g, '')}`;
}

function getHeader(seriesId: string, tickers: string[] = []) {
  return `<SEC-HEADER>
<SERIES>
<SERIES-ID>${seriesId}
<CLASS-CONTRACT>
${tickers
  .map((ticker) => {
    return `<CLASS-CONTRACT-TICKER-SYMBOL>${ticker}`;
  })
  .join('\n')}
</CLASS-CONTRACT>
</SERIES>
</SEC-HEADER>`;
}

function getDocument(
  seriesId: string,
  holdings: { country: string; name: string; percentage: number }[]
) {
  return `<edgarSubmission>
  <genInfo><seriesId>${seriesId}</seriesId><repPdDate>2026-08-31</repPdDate></genInfo>
  <invstOrSecs>${holdings
    .map(({ country, name, percentage }) => {
      return `<invstOrSec><name>${name}</name><pctVal>${percentage}</pctVal><payoffProfile>Long</payoffProfile><assetCat>EC</assetCat><invCountry>${country}</invCountry></invstOrSec>`;
    })
    .join('')}</invstOrSecs>
</edgarSubmission>`;
}

const DFAS_SERIES = 'S000070906';
const DFMC_SERIES = 'S000086503';

const DFAS_FILING = '0001137439-26-000200';
const DFMC_FILING = '0001137439-26-000300';

const DFAS_DOCUMENT = getDocument(DFAS_SERIES, [
  { country: 'US', name: 'Small Cap Co', percentage: 60 },
  { country: 'CA', name: 'Maple Co', percentage: 40 }
]);

function createService({
  funds = [
    { id: 'dfas', symbol: 'DFAS' },
    { id: 'dfmc', symbol: 'DFMC' },
    { id: 'vpu', symbol: 'VPU' },
    { id: 'xyz', symbol: 'XYZ' }
  ],
  overrides = {},
  previousRecords = {},
  responses = {}
}: {
  funds?: { id: string; symbol: string }[];
  overrides?: Record<string, { countries: unknown; holdings: unknown }>;
  previousRecords?: Record<string, Record<string, unknown>>;
  responses?: Record<string, unknown>;
} = {}) {
  const recentDate = format(subDays(new Date(), 30), 'yyyy-MM-dd');
  const olderDate = format(subDays(new Date(), 60), 'yyyy-MM-dd');

  const allResponses: Record<string, unknown> = {
    [TICKERS_URL]: {
      fields: ['cik', 'seriesId', 'classId', 'symbol'],
      data: [
        [Number(DIMENSIONAL_CIK), DFAS_SERIES, 'C000226034', 'DFAS'],
        [Number(VANGUARD_CIK), 'S000004445', 'C000012167', 'VPU']
      ]
    },
    [`https://data.sec.gov/submissions/CIK000${DIMENSIONAL_CIK}.json`]: {
      filings: {
        recent: {
          accessionNumber: [DFMC_FILING, DFAS_FILING],
          filingDate: [recentDate, olderDate],
          form: ['NPORT-P', 'NPORT-P']
        }
      }
    },
    [`${getFolder(DIMENSIONAL_CIK, DFMC_FILING)}/${DFMC_FILING}.hdr.sgml`]:
      getHeader(DFMC_SERIES, ['DFMC']),
    [`${getFolder(DIMENSIONAL_CIK, DFAS_FILING)}/${DFAS_FILING}.hdr.sgml`]:
      getHeader(DFAS_SERIES, ['DFAS']),
    [`${getFolder(DIMENSIONAL_CIK, DFAS_FILING)}/primary_doc.xml`]:
      DFAS_DOCUMENT,
    [`${getFolder(DIMENSIONAL_CIK, DFMC_FILING)}/primary_doc.xml`]: getDocument(
      DFMC_SERIES,
      [{ country: 'US', name: 'Mid Cap Co', percentage: 100 }]
    ),
    ...responses
  };

  const requestedUrls: string[] = [];

  const respond = (url: string) => {
    requestedUrls.push(url);

    if (!(url in allResponses)) {
      return Promise.reject(new SecRequestError(404, url));
    }

    return Promise.resolve(allResponses[url]);
  };

  const secEdgarClientService = {
    getJson: jest.fn().mockImplementation(respond),
    getText: jest.fn().mockImplementation(respond)
  };

  const records: Record<string, Record<string, unknown>> = {};

  const prismaService = {
    $transaction: jest.fn().mockImplementation((operations) => {
      return Promise.all(operations);
    }),
    assetProfileOverrides: {
      findUnique: jest
        .fn()
        .mockImplementation(({ where }: WhereSymbolProfile) => {
          return Promise.resolve(overrides[where.symbolProfileId] ?? null);
        }),
      upsert: jest.fn().mockResolvedValue({})
    },
    patFundLookThrough: {
      findUnique: jest
        .fn()
        .mockImplementation(({ where }: WhereSymbolProfile) => {
          return Promise.resolve(
            previousRecords[where.symbolProfileId] ?? null
          );
        }),
      upsert: jest.fn().mockImplementation(
        ({
          create,
          update,
          where
        }: WhereSymbolProfile & {
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          records[where.symbolProfileId] = previousRecords[
            where.symbolProfileId
          ]
            ? { ...previousRecords[where.symbolProfileId], ...update }
            : { countries: 0, holdings: 0, reportDate: null, ...create };

          return Promise.resolve(records[where.symbolProfileId]);
        }
      )
    },
    symbolProfile: {
      findMany: jest.fn().mockResolvedValue(funds)
    }
  };

  const service = new FundLookThroughService(
    prismaService as any,
    { addCronJob: jest.fn() } as any,
    secEdgarClientService as any
  );

  return { prismaService, records, requestedUrls, service };
}

describe('FundLookThroughService', () => {
  const environment = process.env;

  beforeEach(() => {
    process.env = {
      ...environment,
      SEC_USER_AGENT: 'ghostfolio-psr contact@example.com'
    };
  });

  afterEach(() => {
    process.env = environment;
  });

  it('refuses to run without a contact for the SEC', async () => {
    delete process.env.SEC_USER_AGENT;

    const { requestedUrls, service } = createService();

    await expect(service.refresh()).rejects.toThrow('SEC_USER_AGENT');
    expect(requestedUrls).toEqual([]);
  });

  it('fills the funds, keeps a manual override and fails only the trust it cannot read', async () => {
    const { prismaService, records, requestedUrls, service } = createService({
      overrides: {
        dfmc: { countries: [{ code: 'US', weight: 1 }], holdings: [] }
      }
    });

    const results = await service.refresh();

    expect(
      results.map(({ status, symbol }) => {
        return `${symbol} ${status}`;
      })
    ).toEqual([
      'DFAS UPDATED',
      // Not in the list of tickers, found by the ticker of its class
      'DFMC MANUAL_OVERRIDE',
      'VPU FAILED',
      'XYZ NO_FILING'
    ]);

    expect(prismaService.assetProfileOverrides.upsert).toHaveBeenCalledTimes(1);
    expect(prismaService.assetProfileOverrides.upsert).toHaveBeenCalledWith({
      create: {
        countries: [
          { code: 'US', weight: 0.6 },
          { code: 'CA', weight: 0.4 }
        ],
        holdings: [
          { name: 'Small Cap Co', weight: 0.6 },
          { name: 'Maple Co', weight: 0.4 }
        ],
        symbolProfileId: 'dfas'
      },
      update: {
        countries: [
          { code: 'US', weight: 0.6 },
          { code: 'CA', weight: 0.4 }
        ],
        holdings: [
          { name: 'Small Cap Co', weight: 0.6 },
          { name: 'Maple Co', weight: 0.4 }
        ]
      },
      where: { symbolProfileId: 'dfas' }
    });
    expect(prismaService.$transaction).toHaveBeenCalledTimes(1);

    expect(records.dfas).toMatchObject({
      accessionNumber: DFAS_FILING,
      countries: 2,
      holdings: 2,
      reportDate: '2026-08-31',
      seriesId: DFAS_SERIES,
      status: 'UPDATED',
      writtenHash: getLookThroughHash({
        countries: [
          { code: 'US', weight: 0.6 },
          { code: 'CA', weight: 0.4 }
        ],
        holdings: [
          { name: 'Small Cap Co', weight: 0.6 },
          { name: 'Maple Co', weight: 0.4 }
        ]
      })
    });
    expect(records.dfmc).toMatchObject({
      accessionNumber: DFMC_FILING,
      status: 'MANUAL_OVERRIDE',
      writtenHash: null
    });
    expect(records.vpu.error).toContain(
      `Could not read the filings of CIK ${VANGUARD_CIK}`
    );

    // The large document of a fund with a manual override is never read
    expect(
      requestedUrls.filter((url) => {
        return url.endsWith('primary_doc.xml');
      })
    ).toEqual([`${getFolder(DIMENSIONAL_CIK, DFAS_FILING)}/primary_doc.xml`]);
  });

  it('finds a fund missing from the list of tickers by its prospectus', async () => {
    const mutualFundCik = '355437';
    const microCapSeries = 'S000009999';
    const prospectus = '0001137439-26-000400';
    const nport = '0001137439-26-000500';

    const { records, service } = createService({
      funds: [{ id: 'dfmc', symbol: 'DFMC' }],
      responses: {
        'https://efts.sec.gov/LATEST/search-index?q=%22DFMC%22&forms=485BPOS,497,497K':
          {
            hits: {
              hits: [
                {
                  _id: `${prospectus}:d497k.htm`,
                  _source: {
                    ciks: [`000${mutualFundCik}`.padStart(10, '0')],
                    file_date: '2026-03-20',
                    form: '497K'
                  }
                }
              ]
            }
          },
        [`${getFolder(mutualFundCik, prospectus)}/${prospectus}.hdr.sgml`]:
          getHeader(microCapSeries, ['DFSCX', 'DFMC']),
        [`https://data.sec.gov/submissions/CIK0000${mutualFundCik}.json`]: {
          filings: {
            recent: {
              accessionNumber: [nport],
              filingDate: [format(subDays(new Date(), 40), 'yyyy-MM-dd')],
              form: ['NPORT-P']
            }
          }
        },
        [`${getFolder(mutualFundCik, nport)}/${nport}.hdr.sgml`]: getHeader(
          microCapSeries,
          ['DFSCX', 'DFMC']
        ),
        [`${getFolder(mutualFundCik, nport)}/primary_doc.xml`]: getDocument(
          microCapSeries,
          [{ country: 'US', name: 'Micro Cap Co', percentage: 100 }]
        )
      }
    });

    const [result] = await service.refresh();

    expect(result).toMatchObject({ countries: 1, status: 'UPDATED' });
    expect(records.dfmc).toMatchObject({
      accessionNumber: nport,
      seriesId: microCapSeries
    });
  });

  it('does not read the filing again while the override is still its own', async () => {
    const countries = [
      { code: 'US', weight: 0.6 },
      { code: 'CA', weight: 0.4 }
    ];
    const holdings = [
      { name: 'Small Cap Co', weight: 0.6 },
      { name: 'Maple Co', weight: 0.4 }
    ];

    const { prismaService, requestedUrls, service } = createService({
      funds: [{ id: 'dfas', symbol: 'DFAS' }],
      // Postgres gives the keys of a JSON object in its own order
      overrides: {
        dfas: {
          countries: countries.map(({ code, weight }) => {
            return { weight, code };
          }),
          holdings
        }
      },
      previousRecords: {
        dfas: {
          accessionNumber: DFAS_FILING,
          countries: 2,
          holdings: 2,
          reportDate: '2026-08-31',
          status: 'UPDATED',
          writtenHash: getLookThroughHash({ countries, holdings })
        }
      }
    });

    expect(await service.refresh()).toEqual([
      {
        countries: 2,
        holdings: 2,
        reportDate: '2026-08-31',
        status: 'UNCHANGED',
        symbol: 'DFAS'
      }
    ]);
    expect(prismaService.assetProfileOverrides.upsert).not.toHaveBeenCalled();
    expect(
      requestedUrls.some((url) => {
        return url.endsWith('primary_doc.xml');
      })
    ).toBe(false);
  });

  it('replaces its own override with a newer filing', async () => {
    const countries = [{ code: 'US', weight: 1 }];
    const holdings = [{ name: 'Old Co', weight: 1 }];

    const { prismaService, service } = createService({
      funds: [{ id: 'dfas', symbol: 'DFAS' }],
      overrides: { dfas: { countries, holdings } },
      previousRecords: {
        dfas: {
          accessionNumber: '0001137439-26-000100',
          status: 'UPDATED',
          writtenHash: getLookThroughHash({ countries, holdings })
        }
      }
    });

    const [result] = await service.refresh();

    expect(result.status).toBe('UPDATED');
    expect(prismaService.assetProfileOverrides.upsert).toHaveBeenCalledTimes(1);
  });

  it('keeps an override which it has no hash of', async () => {
    const { prismaService, service } = createService({
      funds: [{ id: 'dfas', symbol: 'DFAS' }],
      overrides: {
        dfas: { countries: [], holdings: [{ name: 'By hand', weight: 1 }] }
      },
      previousRecords: {
        dfas: { accessionNumber: null, status: 'FAILED', writtenHash: null }
      }
    });

    const [result] = await service.refresh();

    expect(result.status).toBe('MANUAL_OVERRIDE');
    expect(prismaService.assetProfileOverrides.upsert).not.toHaveBeenCalled();
  });

  it('fails a fund whose document is of another series and keeps its hash', async () => {
    const { prismaService, records, service } = createService({
      funds: [{ id: 'dfas', symbol: 'DFAS' }],
      previousRecords: {
        dfas: { status: 'UPDATED', writtenHash: 'previous-hash' }
      },
      responses: {
        [`${getFolder(DIMENSIONAL_CIK, DFAS_FILING)}/primary_doc.xml`]:
          getDocument('S000099999', [
            { country: 'US', name: 'Other Co', percentage: 100 }
          ])
      }
    });

    const [result] = await service.refresh();

    expect(result.status).toBe('FAILED');
    expect(records.dfas.error).toContain('S000099999');
    expect(records.dfas.writtenHash).toBe('previous-hash');
    expect(prismaService.assetProfileOverrides.upsert).not.toHaveBeenCalled();
  });

  it('runs one refresh at a time', async () => {
    const { service } = createService({ funds: [] });

    const first = service.refresh();

    await expect(service.refresh()).rejects.toThrow('already running');
    await expect(first).resolves.toEqual([]);
  });
});
