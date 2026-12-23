import {ChangeDetectionStrategy, Component, OnInit, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet} from '@angular/router';
import {filter} from 'rxjs';
import {ApiClient} from './services/api-client';
import {WebLlmInference} from './services/inference-engine';
import {WorkerCoordinator} from './services/worker-coordinator';

interface NavItem {
  label: string;
  route: string;
  icon: string;
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatIconModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit {
  protected readonly api = inject(ApiClient);
  protected readonly inference = inject(WebLlmInference);
  protected readonly coordinator = inject(WorkerCoordinator);
  private readonly router = inject(Router);

  readonly mobileNavOpen = signal(false);
  readonly currentSectionLabel = signal('Overview');

  readonly navItems: NavItem[] = [
    {label: 'Overview', route: '/overview', icon: 'dashboard'},
    {label: 'AI Chat', route: '/chat', icon: 'chat_bubble_outline'},
    {label: 'Contribute Computing Power', route: '/contribute', icon: 'developer_board'},
    {label: 'AI Models', route: '/models', icon: 'view_in_ar'},
    {label: 'Network Activity', route: '/network', icon: 'hub'},
    {label: 'Credits and Transactions', route: '/credits', icon: 'account_balance_wallet'},
    {label: 'Settings', route: '/settings', icon: 'settings'},
  ];

  ngOnInit(): void {
    // Probe hardware capabilities passively (does NOT download models or activate GPU compute)
    void this.inference.detectHardware();
    void this.api.refreshModels();
    void this.api.refreshNetwork();
    void this.api.loadBootstrapStatus();

    this.syncSectionLabel(this.router.url);
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe((ev) => {
        this.syncSectionLabel(ev.urlAfterRedirects);
        this.mobileNavOpen.set(false);
      });
  }

  toggleMobileNav(): void {
    this.mobileNavOpen.update((open) => !open);
  }

  closeMobileNav(): void {
    this.mobileNavOpen.set(false);
  }

  async signOut(): Promise<void> {
    await this.coordinator.stopWorker();
    this.api.clearSession();
    await this.router.navigateByUrl('/overview');
  }

  private syncSectionLabel(url: string): void {
    if (url.startsWith('/admin')) {
      this.currentSectionLabel.set('Admin Panel');
      return;
    }
    if (url.startsWith('/auth')) {
      this.currentSectionLabel.set('Account Access');
      return;
    }
    const found = this.navItems.find((item) => url.startsWith(item.route));
    this.currentSectionLabel.set(found?.label ?? 'Overview');
  }
}
