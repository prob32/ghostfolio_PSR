import { AuthGuard } from '@ghostfolio/client/core/auth.guard';

import { Routes } from '@angular/router';

import { GfPatFactorsPageComponent } from './factors-page.component';

export const routes: Routes = [
  {
    canActivate: [AuthGuard],
    component: GfPatFactorsPageComponent,
    path: '',
    title: 'Factors'
  }
];
