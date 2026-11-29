/**
 * Fork (prob32/ghostfolio_PSR): makes the client pick up a deploy.
 *
 * Ghostfolio runs as an offline app. Its service worker serves the version it
 * saved and looks for a new one only in the background, so after a deploy the
 * browser shows the old version until the page is loaded once more. That hid
 * the Research tab after its deploy.
 *
 * At start the client asks for a new version at once. If one is ready within
 * the first seconds, the page reloads before any input. A version which is
 * ready later, e.g. found by another tab, is offered in a snack bar instead,
 * as a reload could lose a half-written form.
 */
import {
  EnvironmentProviders,
  inject,
  provideAppInitializer
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SwUpdate } from '@angular/service-worker';
import { filter } from 'rxjs';

/** How long after the start a new version replaces the page without asking */
export const RELOAD_WITHOUT_ASKING_MS = 15000;

export function providePatAppUpdate(): EnvironmentProviders {
  return provideAppInitializer(() => {
    watchForNewVersions({
      now: () => {
        return Date.now();
      },
      reload: () => {
        document.location.reload();
      },
      snackBar: inject(MatSnackBar),
      swUpdate: inject(SwUpdate)
    });
  });
}

export function watchForNewVersions({
  now,
  reload,
  snackBar,
  swUpdate
}: {
  now: () => number;
  reload: () => void;
  snackBar: Pick<MatSnackBar, 'open'>;
  swUpdate: Pick<SwUpdate, 'checkForUpdate' | 'isEnabled' | 'versionUpdates'>;
}) {
  if (!swUpdate.isEnabled) {
    return;
  }

  const startedAt = now();

  swUpdate.versionUpdates
    .pipe(
      filter(({ type }) => {
        return type === 'VERSION_READY';
      })
    )
    .subscribe(() => {
      if (now() - startedAt < RELOAD_WITHOUT_ASKING_MS) {
        reload();

        return;
      }

      snackBar
        .open('A new version of Ghostfolio is ready.', 'Reload')
        .onAction()
        .subscribe(() => {
          reload();
        });
    });

  // The service worker would check only once the app has been idle for a few
  // seconds. A found version arrives above as VERSION_READY.
  swUpdate.checkForUpdate().catch(() => {
    // Offline or the server is down: keep the saved version
  });
}
