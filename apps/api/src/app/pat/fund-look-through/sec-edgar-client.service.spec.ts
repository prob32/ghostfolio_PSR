import {
  SecEdgarClientService,
  SecRequestError
} from './sec-edgar-client.service';

const USER_AGENT = 'ghostfolio-psr contact@example.com';

class TestSecEdgarClientService extends SecEdgarClientService {
  public readonly sleeps: number[] = [];

  protected override sleep(milliseconds: number) {
    this.sleeps.push(milliseconds);

    return Promise.resolve(undefined);
  }
}

function mockFetch(...statuses: number[]) {
  const fetchMock = jest.fn();

  for (const status of statuses) {
    fetchMock.mockResolvedValueOnce(
      new Response(status === 200 ? '{"ok":true}' : 'error', { status })
    );
  }

  global.fetch = fetchMock;

  return fetchMock;
}

describe('SecEdgarClientService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('refuses any host but those of the SEC', async () => {
    const fetchMock = mockFetch(200);
    const client = new TestSecEdgarClientService();

    await expect(
      client.getText('https://example.com/data.json', USER_AGENT)
    ).rejects.toThrow('Refused a request to example.com');
    await expect(
      client.getText('http://www.sec.gov/files/x.json', USER_AGENT)
    ).rejects.toThrow('Refused');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the contact and gives the answer', async () => {
    const fetchMock = mockFetch(200);
    const client = new TestSecEdgarClientService();

    await expect(
      client.getJson('https://data.sec.gov/submissions/CIK1.json', USER_AGENT)
    ).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][1].headers['User-Agent']).toBe(USER_AGENT);
  });

  it('asks a busy or failing server again, twice at most', async () => {
    const fetchMock = mockFetch(504, 429, 200);
    const client = new TestSecEdgarClientService();

    await expect(
      client.getText('https://efts.sec.gov/LATEST/search-index?q=x', USER_AGENT)
    ).resolves.toBe('{"ok":true}');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(client.sleeps).toEqual(expect.arrayContaining([5_000, 30_000]));

    mockFetch(503, 503, 503);

    await expect(
      client.getText('https://www.sec.gov/files/x.json', USER_AGENT)
    ).rejects.toThrow(SecRequestError);
  });

  it('does not ask again after a client error', async () => {
    const fetchMock = mockFetch(404);
    const client = new TestSecEdgarClientService();

    await expect(
      client.getText('https://www.sec.gov/files/x.json', USER_AGENT)
    ).rejects.toThrow('SEC answered 404');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
