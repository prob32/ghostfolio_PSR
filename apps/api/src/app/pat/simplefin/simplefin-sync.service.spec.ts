import { ImportService } from '@ghostfolio/api/services/import/import.service';

import { Scope } from '@nestjs/common';
import {
  PARAMTYPES_METADATA,
  SCOPE_OPTIONS_METADATA,
  SELF_DECLARED_DEPS_METADATA
} from '@nestjs/common/constants';
import { REQUEST } from '@nestjs/core';

import { SimplefinSyncService } from './simplefin-sync.service';

/**
 * Walks the constructor dependencies of a class like Nest does and gives the
 * paths to request-scoped providers. Nest registers neither the @Cron job nor
 * the lifecycle hooks of a provider whose dependency tree is not static.
 */
function findRequestScopedDependencies(
  type: unknown,
  path: string[] = [],
  seen = new Set<unknown>()
): string[] {
  if (typeof type !== 'function' || seen.has(type)) {
    return [];
  }

  seen.add(type);

  const currentPath = [...path, type.name];
  const selfDeclaredDependencies: { index: number; param: unknown }[] =
    Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, type) ?? [];
  const scope = Reflect.getMetadata(SCOPE_OPTIONS_METADATA, type)?.scope;

  if (
    scope === Scope.REQUEST ||
    selfDeclaredDependencies.some(({ param }) => {
      return param === REQUEST;
    })
  ) {
    return [currentPath.join(' -> ')];
  }

  const parameterTypes: unknown[] =
    Reflect.getMetadata(PARAMTYPES_METADATA, type) ?? [];

  return parameterTypes.flatMap((parameterType, index) => {
    const dependency =
      selfDeclaredDependencies.find((selfDeclaredDependency) => {
        return selfDeclaredDependency.index === index;
      })?.param ?? parameterType;

    return findRequestScopedDependencies(dependency, currentPath, seen);
  });
}

describe('SimplefinSyncService', () => {
  it('finds a request-scoped dependency where there is one', () => {
    expect(findRequestScopedDependencies(ImportService)).toEqual(
      expect.arrayContaining([expect.stringContaining('PortfolioService')])
    );
  });

  it('has a static dependency tree, so that its cron job and startup sync run', () => {
    expect(
      Reflect.getMetadata(PARAMTYPES_METADATA, SimplefinSyncService)?.length
    ).toBeGreaterThan(0);

    expect(findRequestScopedDependencies(SimplefinSyncService)).toEqual([]);
  });
});
