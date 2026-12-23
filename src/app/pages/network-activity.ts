import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {ApiClient} from '../services/api-client';

@Component({
  selector: 'app-network-activity-page',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-8">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-100">Network Activity</h1>
          <p class="mt-1 text-sm text-slate-400">
            Live connected browser GPU workers and distributed job queue telemetry from the central
            scheduler.
          </p>
        </div>
        <button
          type="button"
          (click)="refresh()"
          [disabled]="loading()"
          class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#141922] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] transition-colors whitespace-nowrap shrink-0"
        >
          <mat-icon class="!text-[16px]">refresh</mat-icon>
          <span>{{ loading() ? 'Syncing...' : 'Refresh Now' }}</span>
        </button>
      </div>

      <!-- Summary Counters -->
      <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
          <div class="text-xs text-slate-400">Online Workers</div>
          <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-cyan-300">
            {{ metrics()?.totalOnlineWorkers ?? 0 }}
          </div>
          <div class="mt-1 text-[11px] text-slate-500">
            {{ metrics()?.availableWorkers ?? 0 }} idle · {{ metrics()?.busyWorkers ?? 0 }} busy
          </div>
        </div>
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
          <div class="text-xs text-slate-400">Queued Jobs</div>
          <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-amber-300">
            {{ metrics()?.queuedJobs ?? 0 }}
          </div>
          <div class="mt-1 text-[11px] text-slate-500">Awaiting compatible worker</div>
        </div>
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
          <div class="text-xs text-slate-400">Active Jobs</div>
          <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-blue-400">
            {{ metrics()?.activeJobs ?? 0 }}
          </div>
          <div class="mt-1 text-[11px] text-slate-500">Assigned or running on WebGPU</div>
        </div>
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4">
          <div class="text-xs text-slate-400">Completed / Failed</div>
          <div class="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-100">
            {{ metrics()?.completedJobs ?? 0 }} / {{ metrics()?.failedJobs ?? 0 }}
          </div>
          <div class="mt-1 text-[11px] text-slate-500">
            Total compute {{ formatDuration(metrics()?.totalComputeMs ?? 0) }}
          </div>
        </div>
      </div>

      <!-- Connected Community Workers Table -->
      <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
        <div class="border-b border-white/[0.06] px-5 py-4 flex items-center justify-between">
          <div>
            <h2 class="text-base font-semibold text-slate-100">Connected GPU Workers</h2>
            <p class="text-xs text-slate-400 mt-0.5">
              Browser nodes actively heartbeating with a verified loaded model.
            </p>
          </div>
          <span class="text-xs font-mono tabular-nums text-slate-400">
            {{ workers().length }} online
          </span>
        </div>

        @if (workers().length === 0) {
          <div class="px-5 py-10 text-center text-xs text-slate-500">
            No active community GPU workers connected right now. Open Contribute Computing Power to
            register this browser as a worker.
          </div>
        } @else {
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="border-b border-white/[0.06] bg-[#121720] text-slate-400">
                <tr>
                  <th class="px-5 py-3 font-medium">Worker / Operator</th>
                  <th class="px-5 py-3 font-medium">Loaded Model</th>
                  <th class="px-5 py-3 font-medium">GPU Hardware</th>
                  <th class="px-5 py-3 font-medium">Status</th>
                  <th class="px-5 py-3 font-medium text-right">Jobs Done</th>
                  <th class="px-5 py-3 font-medium text-right">Compute Time</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/[0.05]">
                @for (w of workers(); track w.id) {
                  <tr class="hover:bg-white/[0.02]">
                    <td class="px-5 py-3">
                      <div class="font-medium text-slate-200">{{ w.username }}</div>
                      <div class="font-mono text-[11px] text-slate-500">{{ w.id.slice(0, 12) }}</div>
                    </td>
                    <td class="px-5 py-3 font-mono text-slate-300">{{ w.modelId }}</td>
                    <td class="px-5 py-3 text-slate-300">
                      <div>{{ w.gpuDescription }}</div>
                      <div class="text-[11px] text-slate-500 font-mono">
                        {{ w.gpuVendor }} · f16: {{ w.shaderF16 ? 'yes' : 'no' }}
                      </div>
                    </td>
                    <td class="px-5 py-3 font-mono capitalize">
                      <span
                        [class]="
                          w.status === 'idle'
                            ? 'text-emerald-400'
                            : w.status === 'busy'
                              ? 'text-cyan-400'
                              : 'text-amber-400'
                        "
                      >
                        {{ w.status }}
                      </span>
                    </td>
                    <td class="px-5 py-3 text-right font-mono tabular-nums text-slate-200">
                      {{ w.completedJobs }}
                    </td>
                    <td class="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                      {{ formatDuration(w.totalComputeMs) }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>

      <!-- Recent Network Jobs (Prompts Redacted in Public Feed) -->
      <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
        <div class="border-b border-white/[0.06] px-5 py-4">
          <h2 class="text-base font-semibold text-slate-100">Recent Distributed Jobs</h2>
          <p class="text-xs text-slate-400 mt-0.5">
            Public network ledger (prompt and response payloads omitted from public view).
          </p>
        </div>

        @if (recentJobs().length === 0) {
          <div class="px-5 py-10 text-center text-xs text-slate-500">
            No distributed jobs have been submitted yet.
          </div>
        } @else {
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="border-b border-white/[0.06] bg-[#121720] text-slate-400">
                <tr>
                  <th class="px-5 py-3 font-medium">Job ID</th>
                  <th class="px-5 py-3 font-medium">Model</th>
                  <th class="px-5 py-3 font-medium">Requester → Worker</th>
                  <th class="px-5 py-3 font-medium">Status</th>
                  <th class="px-5 py-3 font-medium text-right">Duration</th>
                  <th class="px-5 py-3 font-medium text-right">Retries</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/[0.05]">
                @for (job of recentJobs(); track job.id) {
                  <tr class="hover:bg-white/[0.02]">
                    <td class="px-5 py-3 font-mono text-slate-300">{{ job.id.slice(0, 10) }}</td>
                    <td class="px-5 py-3 font-mono text-slate-300">{{ job.modelId }}</td>
                    <td class="px-5 py-3 text-slate-300">
                      {{ job.requesterUsername }} → {{ job.workerUsername || 'unassigned' }}
                    </td>
                    <td class="px-5 py-3 font-mono">
                      <span
                        [class]="
                          job.status === 'completed'
                            ? 'text-emerald-400'
                            : job.status === 'failed' || job.status === 'cancelled'
                              ? 'text-red-400'
                              : 'text-cyan-400'
                        "
                      >
                        {{ job.status }}
                      </span>
                    </td>
                    <td class="px-5 py-3 text-right font-mono tabular-nums text-slate-300">
                      {{
                        job.computeDurationMs
                          ? (job.computeDurationMs / 1000).toFixed(2) + 's'
                          : '—'
                      }}
                    </td>
                    <td class="px-5 py-3 text-right font-mono tabular-nums text-slate-400">
                      {{ job.retryCount }}/{{ job.maxRetries }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>
    </div>
  `,
})
export class NetworkActivityPage implements OnInit, OnDestroy {
  private readonly api = inject(ApiClient);
  readonly loading = signal(false);

  readonly metrics = computed(() => this.api.networkOverview()?.metrics ?? null);
  readonly workers = computed(() => this.api.networkOverview()?.workers ?? []);
  readonly recentJobs = computed(() => this.api.networkOverview()?.recentJobs ?? []);

  private timer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    void this.refresh();
    this.timer = setInterval(() => {
      void this.api.refreshNetwork();
    }, 4000);
  }

  ngOnDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      await this.api.refreshNetwork();
    } finally {
      this.loading.set(false);
    }
  }

  formatDuration(ms: number): string {
    if (!ms || ms <= 0) {
      return '0.0s';
    }
    if (ms < 60_000) {
      return `${(ms / 1000).toFixed(1)}s`;
    }
    return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
  }
}
