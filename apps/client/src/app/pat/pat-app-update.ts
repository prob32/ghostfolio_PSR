/**
 * Fork (prob32/ghostfolio_PSR): makes the client pick up a deploy.
 *
 * Ghostfolio runs as an offline app. Its service worker serves the version it
 * saved and looks for a new one only in the background, so after a deploy the
 * browser shows the old version until the page is loaded once more. That hid
 * the Research tab after its deploy.
 *
 * At start the client asks for a new version at once. If one is ready within
 * the first 30 seconds and the user has not typed, clicked or scrolled yet,
 * the page reloads. Otherwise, e.g. when another tab finds the new version
 * later, a snack bar offers the reload, as reloading could lose a
 * half-written form. If another snack bar replaces the offer, the tab keeps
 * its version; the next time Ghostfolio opens, it gets the new one.
 */
import {
  EnvironmentProviders,
  inject,
  provideAppInitializer
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SwUpdate } from '@angular/service-worker';
import { filter } from 'rxjs';

/** How long after the start a new version may replace an untouched page */
export const RELOAD_WITHOUT_ASKING_MS = 30000;

const USER_INPUT_EVENTS = ['keydown', 'pointerdown', 'wheel'];

export function providePatAppUpdate(): EnvironmentProviders {
  return provideAppInitializer(() => {
    watchForNewVersions({
      canReloadWithoutAsking: watchUserInput({
        now: () => {
          return performance.now();
        },
        target: document
      }),
      reload: () => {
        document.location.reload();
      },
      snackBar: inject(MatSnackBar),
      swUpdate: inject(SwUpdate)
    });
  });
}

/**
 * True until the user types, clicks or scrolls, or until
 * RELOAD_WITHOUT_ASKING_MS have passed. `now` has to be monotonic.
 */
export function watchUserInput({
  now,
  target
}: {
  now: () => number;
  target: EventTarget;
}) {
  const startedAt = now();
  let hasUserInput = false;

  const onInput = () => {
    hasUserInput = true;

    for (const type of USER_INPUT_EVENTS) {
      target.removeEventListener(type, onInput, { capture: true });
    }
  };

  for (const type of USER_INPUT_EVENTS) {
    target.addEventListener(type, onInput, { capture: true, passive: true });
  }

  return () => {
    return !hasUserInput && now() - startedAt < RELOAD_WITHOUT_ASKING_MS;
  };
}

export function watchForNewVersions({
  canReloadWithoutAsking,
  reload,
  snackBar,
  swUpdate
}: {
  canReloadWithoutAsking: () => boolean;
  reload: () => void;
  snackBar: Pick<MatSnackBar, 'open'>;
  swUpdate: Pick<SwUpdate, 'checkForUpdate' | 'isEnabled' | 'versionUpdates'>;
}) {
  if (!swUpdate.isEnabled) {
    return;
  }

  let isOffered = false;

  swUpdate.versionUpdates
    .pipe(
      filter(({ type }) => {
        return type === 'VERSION_READY';
      })
    )
    .subscribe(() => {
      if (canReloadWithoutAsking()) {
        reload();

        return;
      }

      if (isOffered) {
        return;
      }

      isOffered = true;

      const snackBarRef = snackBar.open(
        'A new version of Ghostfolio is ready.',
        'Reload'
      );

      snackBarRef.afterDismissed().subscribe(({ dismissedByAction }) => {
        isOffered = false;

        if (dismissedByAction) {
          reload();
        }
      });
    });

  // The service worker would check only once the app has been idle for a few
  // seconds. A version it finds arrives above as VERSION_READY.
  swUpdate.checkForUpdate().catch(() => {
    // Offline or the server is down: keep the saved version
  });
}
