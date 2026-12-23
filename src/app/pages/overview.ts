import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {CREDIT_ECONOMY} from '../../shared/models';
import {ApiClient} from '../services/api-client';
import {WebLlmInference} from '../services/inference-engine';
import {WorkerCoordinator} from '../services/worker-coordinator';

@Component({
  selector: 'app-overview-page',
  imports: [RouterLink, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-8">
      <!-- Header strip -->
      <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-100">
            Network & Compute Overview
          </h1>
          <p class="mt-1 text-sm text-slate-400">
            Real-time distributed WebGPU scheduling metrics and server-authoritative credit ledger.
          </p>
        </div>
        <div class="flex items-center gap-3 shrink-0">
          <button
            type="button"
            (click)="refresh()"
            [disabled]="refreshing()"
            class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#141922] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] transition-colors whitespace-nowrap shrink-0"
          >
            <mat-icon class="!text-[16px]">refresh</mat-icon>
            <span>{{ refreshing() ? 'Refreshing...' : 'Refresh' }}</span>
          </button>
          <a
            routerLink="/chat"
            class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <mat-icon class="!text-[16px]">chat</mat-icon>
            <span>Open AI Chat</span>
          </a>
        </div>
      </div>

      <!-- Primary KPI Strip (4 columns, single elevation) -->
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
          <div class="text-xs text-slate-400">Credit Balance</div>
          <div class="mt-2 flex items-baseline gap-2">
            <span class="text-2xl font-semibold font-mono tabular-nums text-cyan-300">
              {{ api.isAuthenticated() ? (api.user()?.creditBalance ?? 0) : '—' }}
            </span>
            <span class="text-xs text-slate-500">test credits</span>
          </div>
          <div class="mt-2 text-xs text-slate-500">
            @if (api.isAuthenticated()) {
              Earned {{ api.userSummary()?.creditsEarned ?? 0 }} · Spent
              {{ api.userSummary()?.creditsSpent ?? 0 }}
            } @else {
              Sign in to receive {{ economy.SIGNUP_BONUS }} demo credits
            }
          </div>
        </div>

        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
          <div class="text-xs text-slate-400">Available GPU Workers</div>
          <div class="mt-2 flex items-baseline gap-2">
            <span class="text-2xl font-semibold font-mono tabular-nums text-slate-100">
              {{ metrics()?.availableWorkers ?? 0 }}
            </span>
            <span class="text-xs text-slate-500">
              idle / {{ metrics()?.totalOnlineWorkers ?? 0 }} online
            </span>
          </div>
          <div class="mt-2 text-xs text-slate-500">
            {{ metrics()?.busyWorkers ?? 0 }} busy · {{ metrics()?.pausedWorkers ?? 0 }} paused
          </div>
        </div>

        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
          <div class="text-xs text-slate-400">Network Jobs</div>
          <div class="mt-2 flex items-baseline gap-2">
            <span class="text-2xl font-semibold font-mono tabular-nums text-slate-100">
              {{ metrics()?.completedJobs ?? 0 }}
            </span>
            <span class="text-xs text-slate-500">completed</span>
          </div>
          <div class="mt-2 text-xs text-slate-500">
            {{ metrics()?.activeJobs ?? 0 }} active · {{ metrics()?.queuedJobs ?? 0 }} queued ·
            {{ metrics()?.failedJobs ?? 0 }} failed
          </div>
        </div>

        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
          <div class="text-xs text-slate-400">Contributed Processing Time</div>
          <div class="mt-2 flex items-baseline gap-2">
            <span class="text-2xl font-semibold font-mono tabular-nums text-slate-100">
              {{ formatDuration(api.userSummary()?.contributedComputeMs ?? 0) }}
            </span>
          </div>
          <div class="mt-2 text-xs text-slate-500">
            @if (api.isAuthenticated()) {
              {{ api.userSummary()?.completedWorkedJobs ?? 0 }} jobs fulfilled ·
              {{ api.userSummary()?.completedRequestedJobs ?? 0 }} requested
            } @else {
              Network total: {{ formatDuration(metrics()?.totalComputeMs ?? 0) }}
            }
          </div>
        </div>
      </div>

      <!-- Two-column analytical row -->
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        <!-- Real Throughput Chart -->
        <div class="lg:col-span-8 rounded-xl border border-white/[0.08] bg-[#141922] p-6 flex flex-col justify-between">
          <div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 class="text-base font-semibold text-slate-100">
                  Real Network Job Throughput (Last 12 Hours)
                </h2>
                <p class="text-xs text-slate-400 mt-0.5">
                  Computed directly from completed and failed jobs stored in SQLite. No simulated
                  traffic.
                </p>
              </div>
              <div class="flex items-center gap-4 text-xs text-slate-400">
                <span class="inline-flex items-center gap-1.5">
                  <span class="h-2.5 w-2.5 rounded-sm bg-cyan-400 inline-block"></span>
                  Completed
                </span>
                <span class="inline-flex items-center gap-1.5">
                  <span class="h-2.5 w-2.5 rounded-sm bg-red-400 inline-block"></span>
                  Failed
                </span>
              </div>
            </div>

            <div class="mt-6">
              @if (hasThroughputData()) {
                <svg
                  viewBox="0 0 600 180"
                  class="w-full h-44 overflow-visible"
                  role="img"
                  aria-label="Network job throughput bar chart over the last 12 hours"
                >
                  <!-- Horizontal grid lines -->
                  <line x1="0" y1="20" x2="600" y2="20" stroke="rgba(255,255,255,0.06)" />
                  <line x1="0" y1="80" x2="600" y2="80" stroke="rgba(255,255,255,0.06)" />
                  <line x1="0" y1="140" x2="600" y2="140" stroke="rgba(255,255,255,0.1)" />

                  @for (bar of chartBars(); track bar.label; let idx = $index) {
                    <g>
                      <rect
                        [attr.x]="idx * 50 + 10"
                        [attr.y]="140 - bar.completedHeight"
                        width="14"
                        [attr.height]="bar.completedHeight"
                        rx="2"
                        fill="#22d3ee"
                      />
                      <rect
                        [attr.x]="idx * 50 + 26"
                        [attr.y]="140 - bar.failedHeight"
                        width="14"
                        [attr.height]="bar.failedHeight"
                        rx="2"
                        fill="#f87171"
                      />
                      <text
                        [attr.x]="idx * 50 + 25"
                        y="162"
                        text-anchor="middle"
                        fill="#64748b"
                        font-size="10"
                        font-family="JetBrains Mono, monospace"
                      >
                        {{ bar.label }}
                      </text>
                    </g>
                  }
                </svg>
              } @else {
                <div
                  class="flex flex-col items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#0e1116] py-12 px-4 text-center"
                >
                  <mat-icon class="!text-[28px] text-slate-600 mb-2">bar_chart</mat-icon>
                  <p class="text-sm font-medium text-slate-300">No distributed jobs recorded yet</p>
                  <p class="mt-1 max-w-md text-xs text-slate-500">
                    Start a browser GPU worker in one session and submit a request from another
                    account to see live throughput and latency metrics appear here.
                  </p>
                </div>
              }
            </div>
          </div>

          <div
            class="mt-6 pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400 font-mono tabular-nums"
          >
            <span>Registered Accounts: {{ metrics()?.registeredUsers ?? 0 }}</span>
            <span>Active Models: {{ metrics()?.availableModelsCount ?? 0 }}</span>
            <span>Worker Rewards Paid: {{ metrics()?.totalWorkerRewardsPaid ?? 0 }} cr</span>
            <span>Platform Fees Recorded: {{ metrics()?.totalPlatformFees ?? 0 }} cr</span>
          </div>
        </div>

        <!-- Local Node & Credit Economy Summary -->
        <div class="lg:col-span-4 rounded-xl border border-white/[0.08] bg-[#141922] p-6 flex flex-col justify-between gap-6">
          <div>
            <h2 class="text-base font-semibold text-slate-100">This Browser Node</h2>
            <div class="mt-4 space-y-3 text-xs">
              <div class="flex items-center justify-between py-2 border-b border-white/[0.06]">
                <span class="text-slate-400">WebGPU Status</span>
                <span
                  class="font-mono"
                  [class]="
                    inference.hardware().adapterAvailable
                      ? 'text-emerald-400'
                      : inference.hardware().checked
                        ? 'text-red-400'
                        : 'text-slate-400'
                  "
                >
                  {{
                    !inference.hardware().checked
                      ? 'Checking...'
                      : inference.hardware().adapterAvailable
                        ? 'Ready'
                        : 'Unavailable'
                  }}
                </span>
              </div>
              <div class="flex items-center justify-between py-2 border-b border-white/[0.06]">
                <span class="text-slate-400">Loaded Model</span>
                <span class="font-mono text-slate-200 truncate max-w-[180px]">
                  {{ inference.loadedModelId() ?? 'None loaded' }}
                </span>
              </div>
              <div class="flex items-center justify-between py-2 border-b border-white/[0.06]">
                <span class="text-slate-400">Worker State</span>
                <span class="font-mono text-cyan-300 capitalize">
                  {{ coordinator.workerState() }}
                </span>
              </div>
            </div>

            <div class="mt-5">
              <h3 class="text-xs font-semibold text-slate-200">Credit Settlement Rules</h3>
              <ul class="mt-2 space-y-1.5 text-xs text-slate-400">
                <li class="flex justify-between font-mono tabular-nums">
                  <span>New Account Bonus</span>
                  <span class="text-slate-200">+{{ economy.SIGNUP_BONUS }} cr</span>
                </li>
                <li class="flex justify-between font-mono tabular-nums">
                  <span>Distributed Request</span>
                  <span class="text-slate-200">-{{ economy.JOB_COST }} cr</span>
                </li>
                <li class="flex justify-between font-mono tabular-nums">
                  <span>Worker Reward (Accepted)</span>
                  <span class="text-emerald-400">+{{ economy.WORKER_REWARD }} cr</span>
                </li>
                <li class="flex justify-between font-mono tabular-nums">
                  <span>Platform Fee</span>
                  <span class="text-slate-300">{{ economy.PLATFORM_FEE }} cr</span>
                </li>
                <li class="flex justify-between font-mono tabular-nums">
                  <span>Local GPU Processing</span>
                  <span class="text-cyan-300">0 cr (Free)</span>
                </li>
              </ul>
            </div>
          </div>

          <div class="space-y-2.5">
            <a
              routerLink="/contribute"
              class="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 transition-colors"
            >
              <mat-icon class="!text-[16px]">developer_board</mat-icon>
              <span>Contribute GPU Compute</span>
            </a>
            <p class="text-[11px] leading-relaxed text-slate-500">
              Credits are nontransferable, non-cash demonstration units. Completed tasks undergo basic
              schema, lease, and output validation rather than cryptographic proof of inference.
            </p>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class OverviewPage implements OnInit {
  protected readonly api = inject(ApiClient);
  protected readonly inference = inject(WebLlmInference);
  protected readonly coordinator = inject(WorkerCoordinator);
  protected readonly economy = CREDIT_ECONOMY;

  readonly refreshing = signal(false);
  readonly metrics = computed(() => this.api.networkOverview()?.metrics ?? null);

  readonly hasThroughputData = computed(() => {
    const series = this.metrics()?.throughputSeries ?? [];
    return series.some((p) => p.completedJobs > 0 || p.failedJobs > 0);
  });

  readonly chartBars = computed(() => {
    const series = this.metrics()?.throughputSeries ?? [];
    const maxVal = Math.max(
      1,
      ...series.map((p) => Math.max(p.completedJobs, p.failedJobs)),
    );
    return series.map((p) => ({
      label: p.bucketLabel,
      completedHeight: Math.round((p.completedJobs / maxVal) * 116),
      failedHeight: Math.round((p.failedJobs / maxVal) * 116),
    }));
  });

  ngOnInit(): void {
    void this.refresh();
  }

  async refresh(): Promise<void> {
    this.refreshing.set(true);
    try {
      const calls: Promise<unknown>[] = [this.api.refreshNetwork(), this.api.refreshModels()];
      if (this.api.isAuthenticated()) {
        calls.push(this.api.refreshProfile());
      }
      await Promise.all(calls);
    } finally {
      this.refreshing.set(false);
    }
  }

  formatDuration(ms: number): string {
    if (!ms || ms <= 0) {
      return '0.0s';
    }
    if (ms < 60_000) {
      return `${(ms / 1000).toFixed(1)}s`;
    }
    const mins = Math.floor(ms / 60_000);
    const secs = Math.round((ms % 60_000) / 1000);
    return `${mins}m ${secs}s`;
  }
}
