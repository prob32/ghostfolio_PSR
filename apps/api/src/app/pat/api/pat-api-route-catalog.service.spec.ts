import { HasPermission } from '@ghostfolio/api/decorators/has-permission.decorator';
import { RequiresScope } from '@ghostfolio/api/decorators/requires-scope.decorator';

import {
  Controller,
  DynamicModule,
  ForwardReference,
  Get,
  Post,
  Type,
  UseGuards,
  Version,
  VERSION_NEUTRAL
} from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { AuthGuard } from '@nestjs/passport';

import { AppModule } from '../../app.module';
import { buildApiRoutes } from './pat-api-route-catalog.service';
import { getRoutePolicy } from './pat-api.helper';

// The packages are ECMAScript modules, which Jest cannot load
jest.mock('@openrouter/ai-sdk-provider', () => {
  return {};
});
jest.mock('ai', () => {
  return {};
});

// A queue of Bull connects to Redis on its creation
jest.mock('bull', () => {
  return jest.fn().mockImplementation(() => {
    return { close: jest.fn() };
  });
});

type ModuleDefinition =
  DynamicModule | ForwardReference<() => Type> | Promise<DynamicModule> | Type;

/**
 * Gives the controllers of the module and of each module which it imports, as
 * the DiscoveryService of the running application does
 */
async function getControllers(
  moduleDefinition: ModuleDefinition,
  visitedModules = new Set<DynamicModule | Type>()
): Promise<Type[]> {
  const resolvedModule = await ('forwardRef' in moduleDefinition
    ? moduleDefinition.forwardRef()
    : moduleDefinition);

  if (visitedModules.has(resolvedModule)) {
    return [];
  }

  visitedModules.add(resolvedModule);

  const isDynamicModule = 'module' in resolvedModule;

  const controllers = [
    ...(isDynamicModule
      ? (resolvedModule.controllers ?? [])
      : ((Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, resolvedModule) ??
          []) as Type[]))
  ];

  const importedModules = isDynamicModule
    ? [resolvedModule.module, ...(resolvedModule.imports ?? [])]
    : ((Reflect.getMetadata(MODULE_METADATA.IMPORTS, resolvedModule) ??
        []) as ModuleDefinition[]);

  for (const importedModule of importedModules) {
    controllers.push(...(await getControllers(importedModule, visitedModules)));
  }

  return [...new Set(controllers)];
}

@Controller('things')
class ThingsController {
  @Get()
  @UseGuards(AuthGuard('jwt'))
  public list() {
    return [];
  }

  @HasPermission('createThing')
  @Post(':id')
  @RequiresScope('account:update')
  @UseGuards(AuthGuard('jwt'))
  public create() {
    return {};
  }

  @Get('report')
  @UseGuards(AuthGuard('jwt'))
  @Version('2')
  public report() {
    return {};
  }

  @Get('callback')
  @Version(VERSION_NEUTRAL)
  public callback() {
    return {};
  }

  @Get('quotes')
  @UseGuards(AuthGuard('api-key'))
  public quotes() {
    return {};
  }

  public helper() {
    return 'not a route';
  }
}

describe('buildApiRoutes', () => {
  it('gives each route with its version, authentication, permission and scopes', () => {
    expect(buildApiRoutes([ThingsController, ThingsController])).toEqual([
      { authentication: 'jwt', method: 'GET', path: '/v1/things' },
      {
        authentication: 'jwt',
        method: 'POST',
        path: '/v1/things/:id',
        permission: 'createThing',
        scopes: ['account:update']
      },
      { authentication: 'api-key', method: 'GET', path: '/v1/things/quotes' },
      { authentication: 'jwt', method: 'GET', path: '/v2/things/report' }
    ]);
  });
});

describe('the routes of the application', () => {
  let routes: ReturnType<typeof buildApiRoutes>;

  beforeAll(async () => {
    routes = buildApiRoutes(await getControllers(AppModule));
  });

  // A route which the tools refuse shows in the review as a change of this list
  it('are reached by the full API tools except the routes of credentials, of API keys, of bulk gathers and of the decisions on trade tickets', () => {
    const refusedRoutes = routes
      .filter((route) => {
        return getRoutePolicy(route).kind === 'refused';
      })
      .map((route) => {
        return `${route.method} ${route.path}`;
      });

    expect(refusedRoutes).toEqual([
      'GET /v1/access',
      'POST /v1/access',
      'DELETE /v1/access/:id',
      'PUT /v1/access/:id',
      'GET /v1/accesses',
      'POST /v1/accesses',
      'DELETE /v1/accesses/:id',
      'PUT /v1/accesses/:id',
      'POST /v1/admin/gather',
      'POST /v1/admin/gather/:dataSource/:symbol',
      'POST /v1/admin/gather/max',
      'POST /v1/admin/gather/profile-data',
      'POST /v1/api-keys',
      'DELETE /v1/auth-device/:id',
      'DELETE /v1/auth-devices/:id',
      'POST /v1/auth/anonymous',
      'GET /v1/auth/google',
      'POST /v1/auth/webauthn/generate-authentication-options',
      'GET /v1/auth/webauthn/generate-registration-options',
      'POST /v1/auth/webauthn/verify-attestation',
      'POST /v1/auth/webauthn/verify-authentication',
      'GET /v1/data-providers/ghostfolio/asset-profile/:symbol',
      'GET /v1/data-providers/ghostfolio/markets',
      'POST /v1/pat/tickets/:key/decision',
      'POST /v1/pat/tickets/:key/placed',
      'GET /v1/public/:accessId/portfolio',
      'POST /v1/subscription/redeem-coupon',
      'GET /v1/subscription/stripe/callback',
      'POST /v1/subscription/stripe/checkout-session',
      'POST /v1/user',
      'POST /v1/user/:id/access-token',
      'POST /v1/user/access-token',
      'POST /v1/users/:id/access-token',
      'GET /v2/data-providers/ghostfolio/dividends/:symbol',
      'GET /v2/data-providers/ghostfolio/historical/:symbol',
      'GET /v2/data-providers/ghostfolio/lookup',
      'GET /v2/data-providers/ghostfolio/quotes',
      'GET /v2/data-providers/ghostfolio/status'
    ]);

    expect(routes.length - refusedRoutes.length).toBeGreaterThan(100);
  });

  it.each([
    ['GET /v1/admin', 'read'],
    ['GET /v1/market-data/markets', 'read'],
    ['POST /v1/market-data/:dataSource/:symbol', 'write'],
    ['GET /v1/admin/queue/job', 'read'],
    ['PUT /v1/admin/settings/:key', 'write'],
    ['POST /v1/admin/gather/:dataSource/:symbol/:dateString', 'write'],
    ['PATCH /v1/admin/profile-data/:dataSource/:symbol', 'write'],
    ['GET /v1/activities', 'read'],
    ['POST /v1/activities', 'write'],
    ['DELETE /v1/activities', 'write'],
    ['PUT /v1/accounts/:id', 'write'],
    ['GET /v1/export', 'read'],
    ['POST /v1/import', 'write'],
    ['GET /v2/portfolio/performance', 'read'],
    ['POST /v1/pat/simplefin/sync', 'write'],
    ['PUT /v1/tags/:id', 'write'],
    ['PUT /v1/user/setting', 'write']
  ])('treat %s as %s', (key, kind) => {
    const route = routes.find(({ method, path }) => {
      return `${method} ${path}` === key;
    });

    expect(route && getRoutePolicy(route).kind).toBe(kind);
  });
});
