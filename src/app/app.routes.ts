import type {Routes} from '@angular/router';

export const routes: Routes = [
  {path: '', pathMatch: 'full', redirectTo: 'overview'},
  {
    path: 'overview',
    title: 'Overview — ComputeShare AI',
    loadComponent: () => import('./pages/overview').then((m) => m.OverviewPage),
  },
  {
    path: 'chat',
    title: 'AI Chat — ComputeShare AI',
    loadComponent: () => import('./pages/ai-chat').then((m) => m.AiChatPage),
  },
  {
    path: 'contribute',
    title: 'Contribute Computing Power — ComputeShare AI',
    loadComponent: () => import('./pages/contribute').then((m) => m.ContributePage),
  },
  {
    path: 'models',
    title: 'AI Models — ComputeShare AI',
    loadComponent: () => import('./pages/ai-models').then((m) => m.AiModelsPage),
  },
  {
    path: 'network',
    title: 'Network Activity — ComputeShare AI',
    loadComponent: () => import('./pages/network-activity').then((m) => m.NetworkActivityPage),
  },
  {
    path: 'credits',
    title: 'Credits and Transactions — ComputeShare AI',
    loadComponent: () => import('./pages/credits').then((m) => m.CreditsPage),
  },
  {
    path: 'settings',
    title: 'Settings — ComputeShare AI',
    loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage),
  },
  {
    path: 'admin',
    title: 'Admin Panel — ComputeShare AI',
    loadComponent: () => import('./pages/admin').then((m) => m.AdminPage),
  },
  {
    path: 'auth',
    title: 'Account Access — ComputeShare AI',
    loadComponent: () => import('./pages/auth-panel').then((m) => m.AuthPanel),
  },
  {path: '**', redirectTo: 'overview'},
];
