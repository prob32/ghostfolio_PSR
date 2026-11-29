import { VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import {
  RELOAD_WITHOUT_ASKING_MS,
  watchForNewVersions
} from './pat-app-update';

const VERSION_READY = {
  currentVersion: { hash: 'old' },
  latestVersion: { hash: 'new' },
  type: 'VERSION_READY'
} as VersionEvent;

function setUp({
  checkForUpdate = jest.fn().mockResolvedValue(true),
  isEnabled = true
}: {
  checkForUpdate?: jest.Mock;
  isEnabled?: boolean;
} = {}) {
  let time = 1000;
  const snackBarAction = new Subject<void>();
  const versionUpdates = new Subject<VersionEvent>();

  const reload = jest.fn();
  const snackBar = {
    open: jest.fn().mockReturnValue({
      onAction: () => {
        return snackBarAction;
      }
    })
  };

  watchForNewVersions({
    now: () => {
      return time;
    },
    reload,
    snackBar,
    swUpdate: { checkForUpdate, isEnabled, versionUpdates }
  });

  return {
    advance: (ms: number) => {
      time += ms;
    },
    checkForUpdate,
    reload,
    snackBar,
    snackBarAction,
    versionUpdates
  };
}

describe('watchForNewVersions', () => {
  it('does nothing without a service worker', () => {
    const { checkForUpdate, reload, versionUpdates } = setUp({
      isEnabled: false
    });

    versionUpdates.next(VERSION_READY);

    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('asks for a new version at start', () => {
    const { checkForUpdate } = setUp();

    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('reloads without asking when a new version is ready right after the start', () => {
    const { advance, reload, snackBar, versionUpdates } = setUp();

    advance(RELOAD_WITHOUT_ASKING_MS - 1);
    versionUpdates.next(VERSION_READY);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(snackBar.open).not.toHaveBeenCalled();
  });

  it('offers a later version in a snack bar and reloads only on its action', () => {
    const { advance, reload, snackBar, snackBarAction, versionUpdates } =
      setUp();

    advance(RELOAD_WITHOUT_ASKING_MS);
    versionUpdates.next(VERSION_READY);

    expect(snackBar.open).toHaveBeenCalledWith(
      'A new version of Ghostfolio is ready.',
      'Reload'
    );
    expect(reload).not.toHaveBeenCalled();

    snackBarAction.next();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignores the other events of the service worker', () => {
    const { reload, snackBar, versionUpdates } = setUp();

    versionUpdates.next({
      type: 'NO_NEW_VERSION_DETECTED',
      version: { hash: 'old' }
    });
    versionUpdates.next({
      type: 'VERSION_DETECTED',
      version: { hash: 'new' }
    });

    expect(reload).not.toHaveBeenCalled();
    expect(snackBar.open).not.toHaveBeenCalled();
  });

  it('keeps the saved version when the check fails', async () => {
    const { reload } = setUp({
      checkForUpdate: jest.fn().mockRejectedValue(new Error('offline'))
    });

    // Lets the rejection settle; an unhandled one would fail the test
    await Promise.resolve();

    expect(reload).not.toHaveBeenCalled();
  });
});
