import { CallerFacingError } from '@ghostfolio/api/errors/caller-facing.error';

import { PatApiClientService } from './pat-api-client.service';
import { PatApiJournalService } from './pat-api-journal.service';
import { PatApiRouteCatalogService } from './pat-api-route-catalog.service';
import { getPatApiConfig } from './pat-api.config';
import { ApiRoute } from './pat-api.helper';
import { PatApiService } from './pat-api.service';

const ROUTES: ApiRoute[] = [
  { authentication: 'jwt', method: 'GET', path: '/v1/accesses' },
  { authentication: 'jwt', method: 'DELETE', path: '/v1/activities' },
  { authentication: 'jwt', method: 'POST', path: '/v1/admin/gather/max' },
  { authentication: 'jwt', method: 'GET', path: '/v1/export' },
  { authentication: 'jwt', method: 'POST', path: '/v1/import' },
  {
    authentication: 'jwt',
    method: 'PUT',
    path: '/v1/tags/:id',
    permission: 'updateTag'
  },
  { authentication: 'jwt', method: 'GET', path: '/v1/user' }
];

const caller = { accessAlias: 'claude-ops', userId: 'user-1' };

describe('PatApiService', () => {
  let client: { send: jest.Mock };
  let journal: {
    createBackup: jest.Mock;
    getBackup: jest.Mock;
    record: jest.Mock;
  };
  let prisma: { access: { findUnique: jest.Mock } };
  let service: PatApiService;

  function createService(environment: NodeJS.ProcessEnv) {
    return new PatApiService(
      getPatApiConfig(environment),
      client as unknown as PatApiClientService,
      journal as unknown as PatApiJournalService,
      { getRoutes: () => ROUTES } as unknown as PatApiRouteCatalogService,
      prisma as never
    );
  }

  beforeEach(() => {
    client = {
      send: jest.fn().mockImplementation(async ({ path }) => {
        return path === '/v1/export'
          ? {
              body: { activities: [], meta: { date: 'now' } },
              durationMs: 5,
              statusCode: 200
            }
          : { body: { ok: true }, durationMs: 7, statusCode: 200 };
      })
    };

    journal = {
      createBackup: jest.fn().mockResolvedValue({
        createdAt: new Date('2026-11-29T04:00:00Z'),
        id: 'backup-1',
        reused: false,
        sha256: 'abc',
        sizeBytes: 42
      }),
      getBackup: jest.fn(),
      record: jest.fn().mockResolvedValue('audit-1')
    };

    prisma = {
      access: {
        findUnique: jest.fn().mockResolvedValue({
          alias: 'claude-ops',
          type: 'MCP',
          userId: 'user-1'
        })
      }
    };

    service = createService({ PAT_API_ACCESS_ALIASES: 'claude-ops' });
  });

  describe('getCaller', () => {
    it('gives the caller of an access whose alias is listed', async () => {
      await expect(
        service.getCaller({ accessId: 'access-1', userId: 'user-1' })
      ).resolves.toEqual(caller);
    });

    it('refuses while the tools are off', async () => {
      await expect(
        createService({}).getCaller({ accessId: 'access-1', userId: 'user-1' })
      ).rejects.toThrow(CallerFacingError);
    });

    it.each([
      ['an unknown access', undefined],
      [
        'an alias which is not listed',
        { alias: 'other', type: 'MCP', userId: 'user-1' }
      ],
      [
        'an access without an alias',
        { alias: null, type: 'MCP', userId: 'user-1' }
      ],
      [
        'an access of another type',
        { alias: 'claude-ops', type: 'PUBLIC', userId: 'user-1' }
      ],
      [
        'an access of another user',
        { alias: 'claude-ops', type: 'MCP', userId: 'user-2' }
      ]
    ])('refuses %s', async (_case, access) => {
      prisma.access.findUnique.mockResolvedValue(access);

      await expect(
        service.getCaller({ accessId: 'access-1', userId: 'user-1' })
      ).rejects.toThrow(
        'This access may not use the full API. Its alias has to be listed in PAT_API_ACCESS_ALIASES on the server.'
      );
    });

    it('refuses a context without an access', async () => {
      await expect(service.getCaller({ userId: 'user-1' })).rejects.toThrow(
        CallerFacingError
      );
      expect(prisma.access.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('call', () => {
    it('reads at once without a backup or an entry of the audit log', async () => {
      client.send.mockResolvedValue({
        body: { accessToken: 'secret', settings: { locale: 'en-US' } },
        durationMs: 3,
        statusCode: 200
      });

      await expect(
        service.call(caller, {
          maxResponseChars: 1_000,
          method: 'GET',
          path: '/api/v1/user?x=1',
          query: { y: 2 }
        })
      ).resolves.toEqual({
        body: { accessToken: '[redacted]', settings: { locale: 'en-US' } },
        route: 'GET /v1/user',
        statusCode: 200,
        truncated: false
      });

      expect(client.send).toHaveBeenCalledWith({
        baseUrl: 'http://127.0.0.1:3333',
        body: undefined,
        method: 'GET',
        path: '/v1/user',
        query: { x: '1', y: 2 },
        userId: 'user-1'
      });
      expect(journal.createBackup).not.toHaveBeenCalled();
      expect(journal.record).not.toHaveBeenCalled();
    });

    it('refuses an unknown route', async () => {
      await expect(
        service.call(caller, {
          maxResponseChars: 1_000,
          method: 'GET',
          path: '/api/v1/mcp'
        })
      ).rejects.toThrow('Ghostfolio has no route GET /v1/mcp');
      expect(client.send).not.toHaveBeenCalled();
    });

    it.each([
      ['GET', '/api/v1/accesses'],
      ['POST', '/api/v1/admin/gather/max']
    ] as const)('refuses %s %s', async (method, path) => {
      await expect(
        service.call(caller, { method, path, maxResponseChars: 1_000 })
      ).rejects.toThrow(CallerFacingError);
      expect(client.send).not.toHaveBeenCalled();
    });

    it('sends nothing in the dry run of a write, which is the default', async () => {
      const result = await service.call(caller, {
        body: { name: 'Core' },
        maxResponseChars: 1_000,
        method: 'PUT',
        path: '/api/v1/tags/tag-1'
      });

      expect(result).toMatchObject({
        auditId: 'audit-1',
        dryRun: true,
        permission: 'updateTag',
        route: 'PUT /v1/tags/:id',
        wouldSend: {
          body: { name: 'Core' },
          method: 'PUT',
          path: '/v1/tags/tag-1'
        }
      });
      expect(client.send).not.toHaveBeenCalled();
      expect(journal.record).toHaveBeenCalledWith(
        expect.objectContaining({
          accessAlias: 'claude-ops',
          dryRun: true,
          method: 'PUT',
          path: '/v1/tags/tag-1',
          route: 'PUT /tags/:id'
        })
      );
    });

    it('validates an import in Ghostfolio in the dry run', async () => {
      await service.call(caller, {
        body: { activities: [] },
        maxResponseChars: 1_000,
        method: 'POST',
        path: '/api/v1/import'
      });

      expect(client.send).toHaveBeenCalledTimes(1);
      expect(client.send).toHaveBeenCalledWith(
        expect.objectContaining({
          path: '/v1/import',
          query: { dryRun: 'true' }
        })
      );
      expect(journal.createBackup).not.toHaveBeenCalled();
      expect(journal.record).toHaveBeenCalledWith(
        expect.objectContaining({ dryRun: true, statusCode: 200 })
      );
    });

    it('needs a reason to execute a write', async () => {
      await expect(
        service.call(caller, {
          dryRun: false,
          maxResponseChars: 1_000,
          method: 'PUT',
          path: '/api/v1/tags/tag-1',
          reason: 'short'
        })
      ).rejects.toThrow('A write needs a reason of at least 10 characters');
      expect(client.send).not.toHaveBeenCalled();
    });

    it('needs the confirmation of a write which the backup cannot undo', async () => {
      const parameters = {
        dryRun: false,
        maxResponseChars: 1_000,
        method: 'DELETE' as const,
        path: '/api/v1/activities',
        reason: 'Pat asked to clear the test activities'
      };

      await expect(service.call(caller, parameters)).rejects.toThrow(
        'pass confirm "DELETE /v1/activities"'
      );
      expect(client.send).not.toHaveBeenCalled();

      await expect(
        service.call(caller, {
          ...parameters,
          confirm: 'DELETE /v1/activities'
        })
      ).resolves.toMatchObject({ dryRun: false, statusCode: 200 });
    });

    it('keeps a backup before it sends a write and records it', async () => {
      const result = await service.call(caller, {
        body: { name: 'Core' },
        dryRun: false,
        maxResponseChars: 1_000,
        method: 'PUT',
        path: '/api/v1/tags/tag-1',
        reason: 'Rename the tag, approved by Pat in the thread'
      });

      expect(
        client.send.mock.calls.map(([{ method, path }]) => {
          return `${method} ${path}`;
        })
      ).toEqual(['GET /v1/export', 'PUT /v1/tags/tag-1']);

      expect(journal.createBackup).toHaveBeenCalledWith({
        data: { activities: [], meta: { date: 'now' } },
        reason:
          'Before PUT /v1/tags/tag-1: Rename the tag, approved by Pat in the thread',
        userId: 'user-1'
      });

      expect(journal.record).toHaveBeenCalledWith(
        expect.objectContaining({
          backupId: 'backup-1',
          dryRun: false,
          durationMs: 7,
          reason: 'Rename the tag, approved by Pat in the thread',
          statusCode: 200
        })
      );

      expect(result).toMatchObject({
        auditId: 'audit-1',
        backup: { id: 'backup-1', sha256: 'abc' },
        body: { ok: true },
        dryRun: false,
        statusCode: 200
      });
    });

    it('sends no write without a backup', async () => {
      client.send.mockResolvedValue({
        body: { message: 'Internal Server Error' },
        durationMs: 1,
        statusCode: 500
      });

      await expect(
        service.call(caller, {
          dryRun: false,
          maxResponseChars: 1_000,
          method: 'PUT',
          path: '/api/v1/tags/tag-1',
          reason: 'Rename the tag, approved by Pat in the thread'
        })
      ).rejects.toThrow('The backup of the portfolio failed');

      expect(client.send).toHaveBeenCalledTimes(1);
      expect(journal.record).toHaveBeenCalledWith(
        expect.objectContaining({
          dryRun: false,
          error: 'The backup failed: The export answered with the status 500'
        })
      );
    });

    it('records a write which fails before Ghostfolio answers', async () => {
      client.send.mockImplementation(async ({ path }) => {
        if (path === '/v1/export') {
          return { body: { activities: [] }, durationMs: 1, statusCode: 200 };
        }

        throw new Error('fetch failed');
      });

      await expect(
        service.call(caller, {
          dryRun: false,
          maxResponseChars: 1_000,
          method: 'PUT',
          path: '/api/v1/tags/tag-1',
          reason: 'Rename the tag, approved by Pat in the thread'
        })
      ).rejects.toThrow('The call failed before Ghostfolio answered');

      expect(journal.record).toHaveBeenCalledWith(
        expect.objectContaining({ backupId: 'backup-1', error: 'fetch failed' })
      );
    });

    it('gives the answer of Ghostfolio to a refused write', async () => {
      client.send.mockImplementation(async ({ path }) => {
        return path === '/v1/export'
          ? { body: { activities: [] }, durationMs: 1, statusCode: 200 }
          : {
              body: { message: ['name must be a string'] },
              durationMs: 1,
              statusCode: 400
            };
      });

      await expect(
        service.call(caller, {
          body: { name: 1 },
          dryRun: false,
          maxResponseChars: 1_000,
          method: 'PUT',
          path: '/api/v1/tags/tag-1',
          reason: 'Rename the tag, approved by Pat in the thread'
        })
      ).resolves.toMatchObject({
        body: { message: ['name must be a string'] },
        statusCode: 400
      });
    });
  });

  describe('getBackup', () => {
    it('refuses an unknown backup', async () => {
      journal.getBackup.mockResolvedValue(null);

      await expect(
        service.getBackup(caller, { id: 'backup-x', maxResponseChars: 1_000 })
      ).rejects.toThrow(CallerFacingError);
      expect(journal.getBackup).toHaveBeenCalledWith({
        id: 'backup-x',
        userId: 'user-1'
      });
    });
  });

  describe('listRoutes', () => {
    it('gives each route with its policy', () => {
      expect(service.listRoutes({ filter: 'TAGS' })).toEqual({
        count: 1,
        routes: [
          {
            permission: 'updateTag',
            policy: 'write (dry run first)',
            route: 'PUT /api/v1/tags/:id'
          }
        ]
      });

      expect(service.listRoutes({ method: 'DELETE' }).routes[0].policy).toBe(
        'write (dry run first, confirm needed)'
      );
    });
  });
});
