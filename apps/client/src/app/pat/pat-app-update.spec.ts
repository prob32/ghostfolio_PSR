import { MatSnackBarDismiss } from '@angular/material/snack-bar';
import { UnrecoverableStateEvent, VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import {
  MESSAGES,
  REOFFER_DELAY_MS,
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
  let hasUserInput = false;
  const dismissals: Subject<MatSnackBarDismiss>[] = [];
  const scheduled: { callback: () => void; ms: number }[] = [];
  const unrecoverable = new Subject<UnrecoverableStateEvent>();
  const versionUpdates = new Subject<VersionEvent>();

  const reload = jest.fn();
  const snackBar = {
    open: jest.fn().mockImplementation(() => {
      const afterDismissed = new Subject<MatSnackBarDismiss>();

      dismissals.push(afterDismissed);

      return {
        afterDismissed: () => {
          return afterDismissed;
        }
      };
    })
  };

  watchForNewVersions({
    hasUserInput: () => {
      return hasUserInput;
    },
    reload,
    schedule: (callback, ms) => {
      scheduled.push({ callback, ms });
    },
    snackBar,
    swUpdate: { checkForUpdate, isEnabled, unrecoverable, versionUpdates }
  });

  return {
    checkForUpdate,
    dismiss: (dismissedByAction: boolean) => {
      dismissals[dismissals.length - 1].next({ dismissedByAction });
    },
    reload,
    scheduled,
    snackBar,
    type: () => {
      hasUserInput = true;
    },
    unrecoverable,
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

  it('reloads without asking while the user has not typed or clicked', () => {
    const { reload, snackBar, versionUpdates } = setUp();

    versionUpdates.next(VERSION_READY);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(snackBar.open).not.toHaveBeenCalled();
  });

  it('offers the reload in a snack bar once the user has typed or clicked', () => {
    const { dismiss, reload, snackBar, type, versionUpdates } = setUp();

    type();
    versionUpdates.next(VERSION_READY);

    expect(snackBar.open).toHaveBeenCalledWith(MESSAGES.versionReady, 'Reload');
    expect(reload).not.toHaveBeenCalled();

    dismiss(true);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offers the reload again when another snack bar replaced it', () => {
    const { dismiss, reload, scheduled, snackBar, type, versionUpdates } =
      setUp();

    type();
    versionUpdates.next(VERSION_READY);
    dismiss(false);

    expect(reload).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].ms).toBe(REOFFER_DELAY_MS);

    scheduled[0].callback();

    expect(snackBar.open).toHaveBeenCalledTimes(2);
    expect(snackBar.open).toHaveBeenLastCalledWith(
      MESSAGES.versionReady,
      'Reload'
    );
  });

  it('offers the reload only once for several new versions', () => {
    const { snackBar, type, versionUpdates } = setUp();

    type();
    versionUpdates.next(VERSION_READY);
    versionUpdates.next(VERSION_READY);

    expect(snackBar.open).toHaveBeenCalledTimes(1);
  });

  it('treats an unrecoverable state like a new version', () => {
    const { reload, snackBar, type, unrecoverable } = setUp();

    type();
    unrecoverable.next({ reason: 'evicted', type: 'UNRECOVERABLE_STATE' });

    expect(snackBar.open).toHaveBeenCalledWith(
      MESSAGES.unrecoverable,
      'Reload'
    );
    expect(reload).not.toHaveBeenCalled();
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
