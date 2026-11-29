/**
 * Fork (prob32/ghostfolio_PSR): the tab and the route which the fork adds to
 * the portfolio page. The portfolio page of upstream spreads these into its
 * own lists, hence the change of upstream files stays at two lines.
 */
import { User } from '@ghostfolio/common/interfaces';
import { hasPermission, permissions } from '@ghostfolio/common/permissions';
import { TabConfiguration } from '@ghostfolio/ui/page-tabs';

import { Routes } from '@angular/router';
import { addIcons } from 'ionicons';
import { libraryOutline } from 'ionicons/icons';

export const PAT_RESEARCH_PATH = 'research';

export const patPortfolioRoutes: Routes = [
  {
    loadChildren: () => {
      return import('./research/research-page.routes').then((m) => {
        return m.routes;
      });
    },
    path: PAT_RESEARCH_PATH
  }
];

/** The Research tab, for admins only, as its routes are admin-only */
export function getPatPortfolioTabs(user?: User): TabConfiguration[] {
  addIcons({ libraryOutline });

  return [
    {
      iconName: 'library-outline',
      label: 'Research',
      routerLink: ['/portfolio', PAT_RESEARCH_PATH],
      showCondition: hasPermission(
        user?.permissions,
        permissions.accessAdminControl
      )
    }
  ];
}
