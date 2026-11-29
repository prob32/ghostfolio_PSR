import { AuthGuard } from '@ghostfolio/client/core/auth.guard';

import { Routes } from '@angular/router';

import { GfPatResearchPageComponent } from './research-page.component';

export const routes: Routes = [
  {
    canActivate: [AuthGuard],
    component: GfPatResearchPageComponent,
    path: '',
    title: 'Research'
  }
];
