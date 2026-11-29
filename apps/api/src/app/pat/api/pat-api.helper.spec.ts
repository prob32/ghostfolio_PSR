import {
  ApiRoute,
  getExportFingerprint,
  getMemoryPressureReasons,
  getRoutePolicy,
  limitResponse,
  matchApiRoute,
  normalizeApiPath,
  parseCgroupBytes,
  parseInactiveFileBytes,
  parseMemAvailableMb,
  REDACTED,
  redactSecrets
} from './pat-api.helper';

function route(
  method: ApiRoute['method'],
  path: string,
  authentication: ApiRoute['authentication'] = 'jwt'
): ApiRoute {
  return { authentication, method, path };
}

describe('normalizeApiPath', () => {
  it.each([
    ['/api/v1/tags', '/v1/tags'],
    ['api/v1/tags', '/v1/tags'],
    ['/v1/tags/', '/v1/tags'],
    ['/tags', '/v1/tags'],
    ['tags', '/v1/tags'],
    ['/api/v2/portfolio/performance', '/v2/portfolio/performance']
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeApiPath(input).path).toBe(expected);
  });

  it('splits off the query', () => {
    expect(
      normalizeApiPath('/api/v2/portfolio/performance?range=1y&tags=a&tags=b')
    ).toEqual({
      path: '/v2/portfolio/performance',
      query: { range: '1y', tags: ['a', 'b'] },
      segments: ['v2', 'portfolio', 'performance']
    });
  });

  it('encodes the segments and keeps them decoded for the match', () => {
    expect(normalizeApiPath('/api/v1/symbol/YAHOO/^GSPC')).toMatchObject({
      path: '/v1/symbol/YAHOO/%5EGSPC',
      segments: ['v1', 'symbol', 'YAHOO', '^GSPC']
    });

    expect(normalizeApiPath('/api/v1/symbol/YAHOO/%5EGSPC').path).toBe(
      '/v1/symbol/YAHOO/%5EGSPC'
    );
  });

  it.each([
    '',
    '/api/v1/../admin',
    '/api/v1/%2e%2e/admin',
    '/api/v1/tags//1',
    '/api/v1/tags#x',
    '/api/v1/a%2Fb',
    '/api/v1\\tags',
    '/api/v1/%E0%A4%A',
    '/api/v1'
  ])('refuses %s', (input) => {
    expect(() => {
      return normalizeApiPath(input);
    }).toThrow();
  });
});

describe('matchApiRoute', () => {
  const routes = [
    route('POST', '/v1/admin/gather'),
    route('POST', '/v1/admin/gather/:dataSource/:symbol'),
    route('POST', '/v1/admin/gather/:dataSource/:symbol/:dateString'),
    route('POST', '/v1/admin/gather/max'),
    route('POST', '/v1/admin/gather/profile-data'),
    route('POST', '/v1/admin/gather/profile-data/:dataSource/:symbol'),
    route('GET', '/v1/tags'),
    route('DELETE', '/v1/tags/:id')
  ];

  it('prefers a static segment over a parameter', () => {
    expect(
      matchApiRoute(routes, 'POST', ['v1', 'admin', 'gather', 'max'])?.route
        .path
    ).toBe('/v1/admin/gather/max');

    expect(
      matchApiRoute(routes, 'POST', [
        'v1',
        'admin',
        'gather',
        'profile-data',
        'YAHOO',
        'AAPL'
      ])
    ).toEqual({
      params: { dataSource: 'YAHOO', symbol: 'AAPL' },
      route: routes[5]
    });

    expect(
      matchApiRoute(routes, 'POST', [
        'v1',
        'admin',
        'gather',
        'YAHOO',
        'AAPL',
        '2026-11-20'
      ])
    ).toEqual({
      params: { dataSource: 'YAHOO', dateString: '2026-11-20', symbol: 'AAPL' },
      route: routes[2]
    });
  });

  it('matches the method', () => {
    expect(matchApiRoute(routes, 'DELETE', ['v1', 'tags'])).toBeUndefined();
    expect(matchApiRoute(routes, 'DELETE', ['v1', 'tags', '1'])).toEqual({
      params: { id: '1' },
      route: routes[7]
    });
  });

  it('matches the version', () => {
    expect(matchApiRoute(routes, 'GET', ['v2', 'tags'])).toBeUndefined();
  });
});

describe('getRoutePolicy', () => {
  it('reads with GET', () => {
    expect(
      getRoutePolicy(route('GET', '/v1/admin/market-data/markets'))
    ).toEqual({ kind: 'read' });
  });

  it('writes with the other methods', () => {
    expect(getRoutePolicy(route('PUT', '/v1/tags/:id'))).toEqual({
      irreversible: false,
      kind: 'write',
      nativeDryRun: false
    });
  });

  it('treats a GET which changes data as a write', () => {
    expect(
      getRoutePolicy(route('GET', '/v1/admin/queue/job/:id/execute')).kind
    ).toBe('write');
  });

  it('validates an import natively in the dry run', () => {
    expect(getRoutePolicy(route('POST', '/v1/import'))).toMatchObject({
      kind: 'write',
      nativeDryRun: true
    });
  });

  it.each([
    ['DELETE', '/v1/activities'],
    ['DELETE', '/v1/user'],
    ['DELETE', '/v1/admin/profile-data/:dataSource/:symbol']
  ] as const)('needs a confirmation for %s %s', (method, path) => {
    expect(getRoutePolicy(route(method, path))).toMatchObject({
      irreversible: true,
      kind: 'write'
    });
  });

  it.each([
    ['GET', '/v1/accesses'],
    ['GET', '/v1/access'],
    ['POST', '/v1/accesses'],
    ['DELETE', '/v1/accesses/:id'],
    ['POST', '/v1/api-keys'],
    ['POST', '/v1/auth/anonymous'],
    ['DELETE', '/v1/auth-devices/:id'],
    ['GET', '/v1/public/:accessId/portfolio'],
    ['POST', '/v1/user'],
    ['POST', '/v1/user/access-token'],
    ['POST', '/v1/users/:id/access-token']
  ] as const)('refuses the credential route %s %s', (method, path) => {
    expect(getRoutePolicy(route(method, path)).kind).toBe('refused');
  });

  // Claude proposes the trade tickets, hence only Pat may decide them
  it.each([
    ['POST', '/v1/pat/tickets/:key/decision'],
    ['POST', '/v1/pat/tickets/:key/placed']
  ] as const)('refuses the decision route %s %s', (method, path) => {
    expect(getRoutePolicy(route(method, path)).kind).toBe('refused');
  });

  it('lets the tools propose and withdraw a trade ticket', () => {
    expect(getRoutePolicy(route('PUT', '/v1/pat/tickets/:key'))).toMatchObject({
      irreversible: false,
      kind: 'write'
    });
    expect(getRoutePolicy(route('GET', '/v1/pat/tickets')).kind).toBe('read');
  });

  // The export which the tools keep as a backup holds no research or tickets
  it.each([
    ['DELETE', '/v1/pat/research/:key'],
    ['POST', '/v1/pat/tickets/:key/withdraw']
  ] as const)('needs a confirmation for %s %s', (method, path) => {
    expect(getRoutePolicy(route(method, path))).toMatchObject({
      irreversible: true,
      kind: 'write'
    });
  });

  it('keeps the routes of the user which hold no credential', () => {
    expect(getRoutePolicy(route('GET', '/v1/user')).kind).toBe('read');
    expect(getRoutePolicy(route('PUT', '/v1/user/setting')).kind).toBe('write');
    expect(getRoutePolicy(route('GET', '/v1/accounts')).kind).toBe('read');
  });

  it.each([
    '/v1/admin/gather',
    '/v1/admin/gather/max',
    '/v1/admin/gather/profile-data',
    '/v1/admin/gather/:dataSource/:symbol'
  ])('refuses the bulk gather %s', (path) => {
    const policy = getRoutePolicy(route('POST', path));

    expect(policy.kind).toBe('refused');
    expect(policy).toMatchObject({
      message: expect.stringContaining('gather-symbol-history')
    });
  });

  it('keeps the light gathers of one symbol', () => {
    expect(
      getRoutePolicy(
        route('POST', '/v1/admin/gather/:dataSource/:symbol/:dateString')
      ).kind
    ).toBe('write');
    expect(
      getRoutePolicy(
        route('POST', '/v1/admin/gather/profile-data/:dataSource/:symbol')
      ).kind
    ).toBe('write');
  });

  it('refuses a route of an API key', () => {
    expect(
      getRoutePolicy(
        route('GET', '/v2/data-providers/ghostfolio/quotes', 'api-key')
      ).kind
    ).toBe('refused');
  });
});

describe('redactSecrets', () => {
  it('replaces the values of secrets at any depth', () => {
    expect(
      redactSecrets({
        accessToken: 'abc',
        items: [{ apiKey: 'def', name: 'x' }],
        settings: { API_KEY_GHOSTFOLIO: 'ghi', BASE_CURRENCY: 'USD' },
        user: { password: 'jkl', securityToken: 'mno' }
      })
    ).toEqual({
      accessToken: REDACTED,
      items: [{ apiKey: REDACTED, name: 'x' }],
      settings: { API_KEY_GHOSTFOLIO: REDACTED, BASE_CURRENCY: 'USD' },
      user: { password: REDACTED, securityToken: REDACTED }
    });
  });

  it('keeps empty values and other data', () => {
    expect(
      redactSecrets({ apiKey: null, quantity: 2, symbol: 'AAPL' })
    ).toEqual({
      apiKey: null,
      quantity: 2,
      symbol: 'AAPL'
    });
    expect(redactSecrets('text')).toBe('text');
  });
});

describe('limitResponse', () => {
  it('keeps a small response', () => {
    expect(limitResponse({ a: 1 }, 100)).toEqual({
      body: { a: 1 },
      truncated: false
    });
  });

  it('cuts a large response', () => {
    expect(limitResponse({ text: 'x'.repeat(50) }, 20)).toEqual({
      bodyText: '{"text":"xxxxxxxxxxx',
      totalChars: 61,
      truncated: true
    });
  });
});

describe('getExportFingerprint', () => {
  it('ignores the meta data and the order of the properties', () => {
    expect(
      getExportFingerprint({
        activities: [{ quantity: 1, symbol: 'AAPL' }],
        meta: { date: '2026-11-29T04:00:00.000Z' }
      })
    ).toBe(
      getExportFingerprint({
        activities: [{ symbol: 'AAPL', quantity: 1 }],
        meta: { date: '2026-11-30T04:00:00.000Z' }
      })
    );
  });

  it('changes with the data', () => {
    expect(getExportFingerprint({ activities: [] })).not.toBe(
      getExportFingerprint({ activities: [{ symbol: 'AAPL' }] })
    );
  });
});

describe('getMemoryPressureReasons', () => {
  const limits = {
    maxCgroupRatio: 0.85,
    maxHeapRatio: 0.75,
    minHostAvailableMb: 400
  };

  it('gives none with enough memory', () => {
    expect(
      getMemoryPressureReasons(
        {
          cgroupLimitMb: 1200,
          cgroupUsedMb: 600,
          heapLimitMb: 1000,
          heapUsedMb: 300,
          hostAvailableMb: 1500
        },
        limits
      )
    ).toEqual([]);
  });

  it('gives a reason per short memory', () => {
    expect(
      getMemoryPressureReasons(
        {
          cgroupLimitMb: 1200,
          cgroupUsedMb: 1100,
          heapLimitMb: 1000,
          heapUsedMb: 800,
          hostAvailableMb: 250
        },
        limits
      )
    ).toEqual([
      'The heap of Ghostfolio is at 80% of its limit (at most 75%)',
      'The container of Ghostfolio uses 92% of its memory limit (at most 85%)',
      'The host has 250 MB of memory available (at least 400 MB)'
    ]);
  });

  it('skips the values which are unknown', () => {
    expect(getMemoryPressureReasons({}, limits)).toEqual([]);
  });
});

describe('parsers of the memory', () => {
  it('reads MemAvailable', () => {
    expect(
      parseMemAvailableMb(
        'MemTotal:        3900000 kB\nMemFree:          200000 kB\nMemAvailable:    1024000 kB\n'
      )
    ).toBe(1000);
    expect(parseMemAvailableMb('MemTotal: 1 kB')).toBeUndefined();
  });

  it('reads the values of cgroup v2', () => {
    expect(parseCgroupBytes('1288490188\n')).toBe(1288490188);
    expect(parseCgroupBytes('max\n')).toBeUndefined();
    expect(
      parseInactiveFileBytes('anon 100\ninactive_file 2048\nactive_file 10\n')
    ).toBe(2048);
    expect(parseInactiveFileBytes('anon 100\n')).toBe(0);
  });
});
