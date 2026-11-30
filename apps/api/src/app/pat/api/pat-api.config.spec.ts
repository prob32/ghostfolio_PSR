import { getPatApiConfig, isLoopbackUrl } from './pat-api.config';

describe('getPatApiConfig', () => {
  it('is off without an alias', () => {
    expect(getPatApiConfig({})).toMatchObject({
      accessAliases: [],
      baseUrl: 'http://127.0.0.1:3333',
      enabled: false,
      problems: []
    });
  });

  it('is on with the aliases of the accesses', () => {
    expect(
      getPatApiConfig({
        PAT_API_ACCESS_ALIASES: ' claude-ops, ,other,claude-ops'
      })
    ).toMatchObject({
      accessAliases: ['claude-ops', 'other'],
      enabled: true
    });
  });

  it('calls the port of the instance', () => {
    expect(
      getPatApiConfig({ PAT_API_ACCESS_ALIASES: 'claude-ops', PORT: '8080' })
        .baseUrl
    ).toBe('http://127.0.0.1:8080');
  });

  // The token of a call must never leave the server
  it('stays off with a base URL which is not a loopback address', () => {
    const config = getPatApiConfig({
      PAT_API_ACCESS_ALIASES: 'claude-ops',
      PAT_API_BASE_URL: 'https://ghostfolio.example.com'
    });

    expect(config.enabled).toBe(false);
    expect(config.problems).toHaveLength(1);
  });

  it('reads the memory which the host has to keep available', () => {
    expect(getPatApiConfig({}).gather.minHostAvailableMb).toBe(400);
    expect(
      getPatApiConfig({ PAT_API_GATHER_MIN_HOST_MEMORY_MB: '600' }).gather
        .minHostAvailableMb
    ).toBe(600);
    expect(
      getPatApiConfig({ PAT_API_GATHER_MIN_HOST_MEMORY_MB: 'a lot' }).gather
        .minHostAvailableMb
    ).toBe(400);
  });
});

describe('isLoopbackUrl', () => {
  it.each([
    ['http://127.0.0.1:3333', true],
    ['http://localhost:3333', true],
    ['http://[::1]:3333', true],
    ['https://127.0.0.1:3333', false],
    ['http://10.0.0.5:3333', false],
    ['http://127.0.0.1.example.com:3333', false],
    ['http://user:secret@127.0.0.1:3333', false],
    ['http://127.0.0.1:3333/api', false],
    ['not a url', false]
  ])('%s is %s', (url, expected) => {
    expect(isLoopbackUrl(url)).toBe(expected);
  });
});
