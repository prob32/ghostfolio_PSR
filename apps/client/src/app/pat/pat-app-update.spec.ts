import { MatSnackBarDismiss } from '@angular/material/snack-bar';
import { VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import {
  RELOAD_WITHOUT_ASKING_MS,
  watchForNewVersions,
  watchUserInput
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
  let canReloadWithoutAsking = true;
  const dismissals: Subject<MatSnackBarDismiss>[] = [];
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
    canReloadWithoutAsking: () => {
      return canReloadWithoutAsking;
    },
    reload,
    snackBar,
    swUpdate: { checkForUpdate, isEnabled, versionUpdates }
  });

  return {
    checkForUpdate,
    dismiss: (dismissedByAction: boolean) => {
      dismissals[dismissals.length - 1].next({ dismissedByAction });
    },
    reload,
    snackBar,
    useThePage: () => {
      canReloadWithoutAsking = false;
    },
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

  it('reloads an untouched page without asking', () => {
    const { reload, snackBar, versionUpdates } = setUp();

    versionUpdates.next(VERSION_READY);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(snackBar.open).not.toHaveBeenCalled();
  });

  it('offers the reload in a snack bar once the page is in use', () => {
    const { dismiss, reload, snackBar, useThePage, versionUpdates } = setUp();

    useThePage();
    versionUpdates.next(VERSION_READY);

    expect(snackBar.open).toHaveBeenCalledWith(
      'A new version of Ghostfolio is ready.',
      'Reload'
    );
    expect(reload).not.toHaveBeenCalled();

    dismiss(true);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offers the reload once while the offer shows', () => {
    const { snackBar, useThePage, versionUpdates } = setUp();

    useThePage();
    versionUpdates.next(VERSION_READY);
    versionUpdates.next(VERSION_READY);

    expect(snackBar.open).toHaveBeenCalledTimes(1);
  });

  it('offers a later version again after another snack bar replaced the offer', () => {
    const { dismiss, reload, snackBar, useThePage, versionUpdates } = setUp();

    useThePage();
    versionUpdates.next(VERSION_READY);
    dismiss(false);

    expect(reload).not.toHaveBeenCalled();
    expect(snackBar.open).toHaveBeenCalledTimes(1);

    versionUpdates.next(VERSION_READY);

    expect(snackBar.open).toHaveBeenCalledTimes(2);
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

describe('watchUserInput', () => {
  function setUpInput() {
    let time = 5000;
    const target = new EventTarget();

    const canReloadWithoutAsking = watchUserInput({
      now: () => {
        return time;
      },
      target
    });

    return {
      advance: (ms: number) => {
        time += ms;
      },
      canReloadWithoutAsking,
      target
    };
  }

  it('allows a reload right after the start', () => {
    const { advance, canReloadWithoutAsking } = setUpInput();

    advance(RELOAD_WITHOUT_ASKING_MS - 1);

    expect(canReloadWithoutAsking()).toBe(true);
  });

  it('asks once the start is a while ago', () => {
    const { advance, canReloadWithoutAsking } = setUpInput();

    advance(RELOAD_WITHOUT_ASKING_MS);

    expect(canReloadWithoutAsking()).toBe(false);
  });

  it.each(['keydown', 'pointerdown', 'wheel'])(
    'asks once the user caused a %s',
    (type) => {
      const { canReloadWithoutAsking, target } = setUpInput();

      target.dispatchEvent(new Event(type));

      expect(canReloadWithoutAsking()).toBe(false);
    }
  );
});
