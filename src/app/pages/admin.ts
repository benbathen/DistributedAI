import {ChangeDetectionStrategy, Component, OnInit, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {ApiClient, type AdminDashboardPayload} from '../services/api-client';

@Component({
  selector: 'app-admin-page',
  imports: [MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-8">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-100">
            Administrator Console
          </h1>
          <p class="mt-1 text-sm text-slate-400">
            Monitor users, workers, models, credit settlement, throughput, and error logs, and
            enforce worker/model safety controls.
          </p>
        </div>
        @if (api.isAdmin()) {
          <button
            type="button"
            (click)="loadDashboard()"
            [disabled]="loading()"
            class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#141922] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] transition-colors whitespace-nowrap shrink-0"
          >
            <mat-icon class="!text-[16px]">refresh</mat-icon>
            <span>{{ loading() ? 'Loading...' : 'Refresh Telemetry' }}</span>
          </button>
        }
      </div>

      @if (!api.isAdmin()) {
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-8 text-center space-y-3">
          <mat-icon class="!text-[28px] text-amber-400">lock</mat-icon>
          <p class="text-sm font-medium text-slate-200">Administrator privileges required</p>
          <p class="text-xs text-slate-400">
            Visit Settings to claim initial administrator access or verify your server passcode.
          </p>
          <a
            routerLink="/settings"
            class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
          >
            <mat-icon class="!text-[16px]">settings</mat-icon>
            <span>Go to Settings</span>
          </a>
        </div>
      } @else {
        @if (errorMessage()) {
          <div class="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
            {{ errorMessage() }}
          </div>
        }

        @if (data(); as d) {
          <!-- Summary Metrics -->
          <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
              <div class="text-xs text-slate-400">Registered Users</div>
              <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-100">
                {{ d.metrics.registeredUsers }}
              </div>
              <div class="mt-1 text-[11px] text-slate-500">
                {{ d.metrics.totalOnlineWorkers }} workers online
              </div>
            </div>
            <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
              <div class="text-xs text-slate-400">Jobs (Active / Done / Failed)</div>
              <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-cyan-300">
                {{ d.metrics.activeJobs }} / {{ d.metrics.completedJobs }} /
                {{ d.metrics.failedJobs }}
              </div>
              <div class="mt-1 text-[11px] text-slate-500">
                {{ d.metrics.queuedJobs }} queued
              </div>
            </div>
            <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
              <div class="text-xs text-slate-400">Credits Issued / Settled</div>
              <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-emerald-400">
                {{ d.metrics.totalCreditsIssued }} / {{ d.metrics.totalWorkerRewardsPaid }}
              </div>
              <div class="mt-1 text-[11px] text-slate-500">
                Platform fees: {{ d.metrics.totalPlatformFees }} cr
              </div>
            </div>
            <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
              <div class="text-xs text-slate-400">Network Throughput</div>
              <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-100">
                {{ (d.metrics.totalComputeMs / 1000).toFixed(1) }}s
              </div>
              <div class="mt-1 text-[11px] text-slate-500">
                {{ d.errorLogs.length }} logged warnings/errors
              </div>
            </div>
          </div>

          <!-- Model Governance -->
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
            <div class="border-b border-white/[0.06] px-5 py-4">
              <h2 class="text-base font-semibold text-slate-100">AI Models Governance</h2>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="border-b border-white/[0.06] bg-[#121720] text-slate-400">
                  <tr>
                    <th class="px-5 py-3 font-medium">Model ID</th>
                    <th class="px-5 py-3 font-medium">Status</th>
                    <th class="px-5 py-3 font-medium">License</th>
                    <th class="px-5 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/[0.05]">
                  @for (m of d.models; track m.id) {
                    @if (m.supported) {
                      <tr>
                        <td class="px-5 py-3 font-mono text-slate-200">{{ m.id }}</td>
                        <td class="px-5 py-3 font-mono">
                          <span [class]="m.enabled ? 'text-emerald-400' : 'text-red-400'">
                            {{ m.enabled ? 'Enabled' : 'Disabled' }}
                          </span>
                        </td>
                        <td class="px-5 py-3 text-slate-400">{{ m.license }}</td>
                        <td class="px-5 py-3 text-right">
                          <button
                            type="button"
                            (click)="toggleModel(m.id, !m.enabled)"
                            class="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
                            [class]="
                              m.enabled
                                ? 'border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20'
                                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                            "
                          >
                            <mat-icon class="!text-[14px]">
                              {{ m.enabled ? 'block' : 'check_circle' }}
                            </mat-icon>
                            <span>{{ m.enabled ? 'Disable Model' : 'Enable Model' }}</span>
                          </button>
                        </td>
                      </tr>
                    }
                  }
                </tbody>
              </table>
            </div>
          </div>

          <!-- Workers Management -->
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
            <div class="border-b border-white/[0.06] px-5 py-4">
              <h2 class="text-base font-semibold text-slate-100">Connected & Registered Workers</h2>
            </div>
            @if (d.workers.length === 0) {
              <div class="px-5 py-8 text-center text-xs text-slate-500">No workers registered.</div>
            } @else {
              <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead class="border-b border-white/[0.06] bg-[#121720] text-slate-400">
                    <tr>
                      <th class="px-5 py-3 font-medium">Worker / Owner</th>
                      <th class="px-5 py-3 font-medium">Model</th>
                      <th class="px-5 py-3 font-medium">Status</th>
                      <th class="px-5 py-3 font-medium text-right">Done / Failed</th>
                      <th class="px-5 py-3 font-medium text-right">Control</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/[0.05]">
                    @for (w of d.workers; track w.id) {
                      <tr>
                        <td class="px-5 py-3">
                          <div class="text-slate-200 font-medium">{{ w.username }}</div>
                          <div class="font-mono text-[11px] text-slate-500">{{ w.id.slice(0, 12) }}</div>
                        </td>
                        <td class="px-5 py-3 font-mono text-slate-300">{{ w.modelId }}</td>
                        <td class="px-5 py-3 font-mono capitalize">
                          <span [class]="w.disabled ? 'text-red-400' : 'text-cyan-300'">
                            {{ w.status }}
                          </span>
                        </td>
                        <td class="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                          {{ w.completedJobs }} / {{ w.failedJobs }}
                        </td>
                        <td class="px-5 py-3 text-right">
                          <button
                            type="button"
                            (click)="toggleWorker(w.id, !w.disabled)"
                            class="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
                            [class]="
                              w.disabled
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                                : 'border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20'
                            "
                          >
                            <mat-icon class="!text-[14px]">
                              {{ w.disabled ? 'check_circle' : 'gpp_bad' }}
                            </mat-icon>
                            <span>{{ w.disabled ? 'Re-enable' : 'Disable Worker' }}</span>
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>

          <!-- Users & Error Logs Split -->
          <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <!-- Registered Users -->
            <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
              <div class="border-b border-white/[0.06] px-5 py-4">
                <h2 class="text-base font-semibold text-slate-100">Registered Users</h2>
              </div>
              <div class="overflow-x-auto max-h-80 overflow-y-auto">
                <table class="w-full text-left text-xs">
                  <thead class="border-b border-white/[0.06] bg-[#121720] text-slate-400">
                    <tr>
                      <th class="px-4 py-2.5 font-medium">User</th>
                      <th class="px-4 py-2.5 font-medium">Role</th>
                      <th class="px-4 py-2.5 font-medium text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/[0.05]">
                    @for (u of d.users; track u.id) {
                      <tr>
                        <td class="px-4 py-2.5">
                          <div class="text-slate-200">{{ u.username }}</div>
                          <div class="text-[11px] text-slate-500">{{ u.email }}</div>
                        </td>
                        <td class="px-4 py-2.5 font-mono text-slate-300">{{ u.role }}</td>
                        <td class="px-4 py-2.5 text-right font-mono tabular-nums text-cyan-300">
                          {{ u.creditBalance }} cr
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>

            <!-- Error Logs -->
            <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
              <div class="border-b border-white/[0.06] px-5 py-4">
                <h2 class="text-base font-semibold text-slate-100">Error & Audit Logs</h2>
              </div>
              @if (d.errorLogs.length === 0) {
                <div class="px-5 py-8 text-center text-xs text-slate-500">
                  No server warnings or errors logged.
                </div>
              } @else {
                <div class="divide-y divide-white/[0.05] max-h-80 overflow-y-auto">
                  @for (log of d.errorLogs; track log.id) {
                    <div class="px-4 py-3 text-xs space-y-1">
                      <div class="flex items-center justify-between font-mono text-[11px]">
                        <span
                          [class]="log.level === 'error' ? 'text-red-400' : 'text-amber-400'"
                        >
                          {{ log.level }} · {{ log.category }}
                        </span>
                        <span class="text-slate-500">{{ formatTime(log.createdAt) }}</span>
                      </div>
                      <p class="text-slate-300">{{ log.message }}</p>
                    </div>
                  }
                </div>
              }
            </div>
          </div>
        }
      }
    </div>
  `,
})
export class AdminPage implements OnInit {
  protected readonly api = inject(ApiClient);

  readonly loading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly data = signal<AdminDashboardPayload | null>(null);

  ngOnInit(): void {
    if (this.api.isAdmin()) {
      void this.loadDashboard();
    }
  }

  async loadDashboard(): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      const payload = await this.api.fetchAdminDashboard();
      this.data.set(payload);
    } catch (err) {
      this.errorMessage.set(err instanceof Error ? err.message : 'Failed to load admin telemetry.');
    } finally {
      this.loading.set(false);
    }
  }

  async toggleModel(modelId: string, enabled: boolean): Promise<void> {
    this.errorMessage.set(null);
    try {
      await this.api.adminToggleModel(
        modelId,
        enabled,
        enabled ? undefined : 'Disabled via Admin Panel',
      );
      await this.loadDashboard();
    } catch (err) {
      this.errorMessage.set(err instanceof Error ? err.message : 'Failed to update model status.');
    }
  }

  async toggleWorker(workerId: string, disabled: boolean): Promise<void> {
    this.errorMessage.set(null);
    try {
      await this.api.adminToggleWorker(
        workerId,
        disabled,
        disabled ? 'Disabled via Admin Panel' : undefined,
      );
      await this.loadDashboard();
    } catch (err) {
      this.errorMessage.set(err instanceof Error ? err.message : 'Failed to update worker status.');
    }
  }

  formatTime(iso: string): string {
    return new Date(iso).toLocaleString();
  }
}
