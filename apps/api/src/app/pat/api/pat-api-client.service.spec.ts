import { JwtService } from '@nestjs/jwt';
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';

import { PatApiClientService } from './pat-api-client.service';

describe('PatApiClientService', () => {
  const jwtService = new JwtService({ secret: 'test-secret' });
  const client = new PatApiClientService(jwtService);

  let baseUrl: string;
  let requests: { body: string; request: IncomingMessage }[];
  let server: Server;

  beforeAll(async () => {
    server = createServer((request, response) => {
      let body = '';

      request.on('data', (chunk) => {
        body += chunk;
      });

      request.on('end', () => {
        requests.push({ body, request });

        if (request.url?.startsWith('/api/v1/text')) {
          response.writeHead(200, { 'Content-Type': 'text/plain' });
          response.end('plain text');
        } else {
          response.writeHead(201, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ ok: true }));
        }
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    requests = [];
  });

  afterAll(async () => {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  it('calls the route with the query and a token of the user of two minutes', async () => {
    await expect(
      client.send({
        baseUrl,
        method: 'GET',
        path: '/v1/tags',
        query: { range: 'max', tags: ['a', 'b'], withValues: true },
        userId: 'user-1'
      })
    ).resolves.toMatchObject({ body: { ok: true }, statusCode: 201 });

    const [{ body, request }] = requests;

    expect(request.method).toBe('GET');
    expect(request.url).toBe(
      '/api/v1/tags?range=max&tags=a&tags=b&withValues=true'
    );
    expect(body).toBe('');

    const token = request.headers.authorization?.replace(/^Bearer /, '');
    const payload = jwtService.verify<{ exp: number; iat: number; id: string }>(
      token
    );

    expect(payload.id).toBe('user-1');
    expect(payload.exp - payload.iat).toBe(120);
  });

  it('sends the body of a write as JSON', async () => {
    await client.send({
      baseUrl,
      body: { name: 'Core' },
      method: 'PUT',
      path: '/v1/tags/tag-1',
      userId: 'user-1'
    });

    const [{ body, request }] = requests;

    expect(request.method).toBe('PUT');
    expect(request.headers['content-type']).toBe('application/json');
    expect(JSON.parse(body)).toEqual({ name: 'Core' });
  });

  it('gives a response which is not JSON as text', async () => {
    await expect(
      client.send({
        baseUrl,
        method: 'GET',
        path: '/v1/text',
        userId: 'user-1'
      })
    ).resolves.toMatchObject({ body: 'plain text', statusCode: 200 });
  });
});
