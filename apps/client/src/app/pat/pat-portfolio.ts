/**
 * Fork (prob32/ghostfolio_PSR): the tabs and the routes which the fork adds to
 * the portfolio page. The portfolio page of upstream spreads these into its
 * own lists, hence the change of upstream files stays at two lines.
 */
import { User } from '@ghostfolio/common/interfaces';
import { hasPermission, permissions } from '@ghostfolio/common/permissions';
import { TabConfiguration } from '@ghostfolio/ui/page-tabs';

import { Routes } from '@angular/router';
import { addIcons } from 'ionicons';
import { barChartOutline, libraryOutline } from 'ionicons/icons';

export const PAT_FACTORS_PATH = 'factors';
export const PAT_RESEARCH_PATH = 'research';

export const patPortfolioRoutes: Routes = [
  {
    loadChildren: () => {
      return import('./factors/factors-page.routes').then((m) => {
        return m.routes;
      });
    },
    path: PAT_FACTORS_PATH
  },
  {
    loadChildren: () => {
      return import('./research/research-page.routes').then((m) => {
        return m.routes;
      });
    },
    path: PAT_RESEARCH_PATH
  }
];

/** The Factors and Research tabs, for admins only, as their routes are */
export function getPatPortfolioTabs(user?: User): TabConfiguration[] {
  addIcons({ barChartOutline, libraryOutline });

  const isAdmin = hasPermission(
    user?.permissions,
    permissions.accessAdminControl
  );

  return [
    {
      iconName: 'bar-chart-outline',
      label: 'Factors',
      routerLink: ['/portfolio', PAT_FACTORS_PATH],
      showCondition: isAdmin
    },
    {
      iconName: 'library-outline',
      label: 'Research',
      routerLink: ['/portfolio', PAT_RESEARCH_PATH],
      showCondition: isAdmin
    }
  ];
}
