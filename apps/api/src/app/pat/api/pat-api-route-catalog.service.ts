/**
 * Fork (prob32/ghostfolio_PSR): the catalog of the routes of the REST API,
 * read from the controllers of the running application. The full API tools
 * call only a route of this catalog, hence they reach every route of upstream
 * and of the fork, including the routes of future releases, but nothing which
 * is not a route of a controller (e.g. the transport of the model context
 * protocol or Bull Board).
 */
import { HAS_PERMISSION_KEY } from '@ghostfolio/api/decorators/has-permission.decorator';
import { REQUIRES_SCOPE_KEY } from '@ghostfolio/api/decorators/requires-scope.decorator';

import {
  Injectable,
  RequestMethod,
  Type,
  VERSION_NEUTRAL
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  VERSION_METADATA
} from '@nestjs/common/constants';
import { VersionValue } from '@nestjs/common/interfaces';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';

import { API_METHODS, ApiMethod, ApiRoute } from './pat-api.helper';

/** The default version of the API, see enableVersioning() in main.ts */
const DEFAULT_VERSION = '1';

@Injectable()
export class PatApiRouteCatalogService {
  private routes?: ApiRoute[];

  public constructor(private readonly discoveryService: DiscoveryService) {}

  public getRoutes() {
    if (!this.routes) {
      this.routes = buildApiRoutes(
        this.discoveryService
          .getControllers()
          .map(({ metatype }) => {
            return metatype as Type;
          })
          .filter(Boolean)
      );
    }

    return this.routes;
  }
}

/**
 * Gives the routes of the controllers, each with its method, its versioned
 * path, its authentication, its permission and its scopes, sorted by the path
 * and the method. A route of the neutral version only is left out, as it is
 * not part of the versioned REST API (e.g. the callbacks of a sign-in).
 */
export function buildApiRoutes(controllers: Type[]): ApiRoute[] {
  const metadataScanner = new MetadataScanner();
  const routesByKey = new Map<string, ApiRoute>();

  for (const controller of new Set(controllers)) {
    const prototype = controller.prototype as Record<string, object>;

    for (const methodName of metadataScanner.getAllMethodNames(prototype)) {
      const routeHandler = prototype[methodName];

      const requestMethod = Reflect.getMetadata(
        METHOD_METADATA,
        routeHandler
      ) as RequestMethod | undefined;

      if (requestMethod === undefined) {
        continue;
      }

      const method = RequestMethod[requestMethod] as ApiMethod;

      if (!API_METHODS.includes(method)) {
        continue;
      }

      const versions = getVersions(controller, routeHandler);
      const guards = [controller, routeHandler].flatMap((target) => {
        return (Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as Type[];
      });

      const authentication = guards.includes(AuthGuard('jwt'))
        ? 'jwt'
        : guards.includes(AuthGuard('api-key'))
          ? 'api-key'
          : 'none';

      const permission = Reflect.getMetadata(
        HAS_PERMISSION_KEY,
        routeHandler
      ) as string | undefined;

      const scopes = (Reflect.getMetadata(REQUIRES_SCOPE_KEY, routeHandler) ??
        Reflect.getMetadata(REQUIRES_SCOPE_KEY, controller)) as
        string[] | undefined;

      for (const controllerPath of getPaths(controller)) {
        for (const routePath of getPaths(routeHandler)) {
          const path = `${controllerPath}/${routePath}`
            .split('/')
            .filter(Boolean)
            .join('/');

          for (const version of versions) {
            const route: ApiRoute = {
              authentication,
              method,
              path: `/v${version}${path ? `/${path}` : ''}`,
              ...(permission && { permission }),
              ...(scopes?.length && { scopes })
            };

            routesByKey.set(`${route.method} ${route.path}`, route);
          }
        }
      }
    }
  }

  return [...routesByKey.values()].sort((a, b) => {
    return a.path === b.path
      ? a.method.localeCompare(b.method)
      : a.path.localeCompare(b.path);
  });
}

function getPaths(target: object) {
  return [
    (Reflect.getMetadata(PATH_METADATA, target) ?? '') as string | string[]
  ].flat();
}

/**
 * Gives the versions of a route without the neutral version
 */
function getVersions(controller: Type, routeHandler: object) {
  const version = (Reflect.getMetadata(VERSION_METADATA, routeHandler) ??
    Reflect.getMetadata(VERSION_METADATA, controller)) as
    VersionValue | undefined;

  if (version === undefined) {
    return [DEFAULT_VERSION];
  }

  return [version].flat().filter((value): value is string => {
    return value !== VERSION_NEUTRAL;
  });
}
