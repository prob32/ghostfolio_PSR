/**
 * Fork (prob32/ghostfolio_PSR): makes the client pick up a deploy.
 *
 * Ghostfolio runs as an offline app. Its service worker serves the version it
 * saved and looks for a new one only in the background, so after a deploy the
 * browser shows the old version until the page is loaded once more. That hid
 * the Research tab after its deploy.
 *
 * At start the client asks for a new version at once. If one is ready before
 * the user has typed or clicked anything, the page reloads. Otherwise, e.g.
 * when another tab finds the new version, a snack bar offers the reload, as
 * reloading could lose a half-written form. The same holds when the service
 * worker can no longer serve the saved version.
 */
import {
  EnvironmentProviders,
  inject,
  provideAppInitializer
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SwUpdate } from '@angular/service-worker';
import { filter, map, merge } from 'rxjs';

/** Wait before offering the reload again, if another snack bar replaced it */
export const REOFFER_DELAY_MS = 10000;

export const MESSAGES = {
  unrecoverable: 'Ghostfolio needs a reload to keep working.',
  versionReady: 'A new version of Ghostfolio is ready.'
};

export function providePatAppUpdate(): EnvironmentProviders {
  return provideAppInitializer(() => {
    let hasUserInput = false;

    const onInput = () => {
      hasUserInput = true;
    };

    for (const type of ['keydown', 'pointerdown']) {
      document.addEventListener(type, onInput, { capture: true, once: true });
    }

    watchForNewVersions({
      hasUserInput: () => {
        return hasUserInput;
      },
      reload: () => {
        document.location.reload();
      },
      schedule: (callback, ms) => {
        window.setTimeout(callback, ms);
      },
      snackBar: inject(MatSnackBar),
      swUpdate: inject(SwUpdate)
    });
  });
}

export function watchForNewVersions({
  hasUserInput,
  reload,
  schedule,
  snackBar,
  swUpdate
}: {
  hasUserInput: () => boolean;
  reload: () => void;
  schedule: (callback: () => void, ms: number) => void;
  snackBar: Pick<MatSnackBar, 'open'>;
  swUpdate: Pick<
    SwUpdate,
    'checkForUpdate' | 'isEnabled' | 'unrecoverable' | 'versionUpdates'
  >;
}) {
  if (!swUpdate.isEnabled) {
    return;
  }

  let isOffered = false;

  const offerReload = (message: string) => {
    isOffered = true;

    const snackBarRef = snackBar.open(message, 'Reload');

    snackBarRef.afterDismissed().subscribe(({ dismissedByAction }) => {
      if (dismissedByAction) {
        reload();
      } else {
        // Another snack bar replaced it
        schedule(() => {
          offerReload(message);
        }, REOFFER_DELAY_MS);
      }
    });
  };

  merge(
    swUpdate.versionUpdates.pipe(
      filter(({ type }) => {
        return type === 'VERSION_READY';
      }),
      map(() => {
        return MESSAGES.versionReady;
      })
    ),
    swUpdate.unrecoverable.pipe(
      map(() => {
        return MESSAGES.unrecoverable;
      })
    )
  ).subscribe((message) => {
    if (!hasUserInput()) {
      reload();
    } else if (!isOffered) {
      offerReload(message);
    }
  });

  // The service worker would check only once the app has been idle for a few
  // seconds. A version it finds arrives above as VERSION_READY.
  swUpdate.checkForUpdate().catch(() => {
    // Offline or the server is down: keep the saved version
  });
}
