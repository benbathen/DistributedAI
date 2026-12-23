import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {CREDIT_ECONOMY} from '../../shared/models';
import {ApiClient} from '../services/api-client';
import {WebLlmInference} from '../services/inference-engine';
import {WorkerCoordinator} from '../services/worker-coordinator';

@Component({
  selector: 'app-contribute-page',
  imports: [MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-100">
            Contribute Computing Power
          </h1>
          <p class="mt-1 text-sm text-slate-400">
            Voluntarily share your browser's WebGPU accelerator to process community inference jobs
            and earn {{ economy.WORKER_REWARD }} credits per accepted task.
          </p>
        </div>
        <button
          type="button"
          (click)="reprobeHardware()"
          class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#141922] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] transition-colors whitespace-nowrap shrink-0"
        >
          <mat-icon class="!text-[16px]">memory</mat-icon>
          <span>Re-scan WebGPU Hardware</span>
        </button>
      </div>

      <!-- Explicit WebGPU Compatibility Status -->
      @if (inference.hardware().checked && !inference.hardware().adapterAvailable) {
        <div
          class="rounded-xl border border-red-500/35 bg-red-500/10 p-5 space-y-2.5"
          role="alert"
        >
          <div class="flex items-center gap-2 text-sm font-semibold text-red-100">
            <mat-icon class="!text-[20px] text-red-400">warning</mat-icon>
            <span>WebGPU Hardware Acceleration Unavailable</span>
          </div>
          <p class="text-xs leading-relaxed text-red-200">
            {{ inference.hardware().errorReason }}
          </p>
          <ul class="list-disc pl-5 text-xs text-red-200/80 space-y-1">
            @for (rec of inference.hardware().recommendations; track rec) {
              <li>{{ rec }}</li>
            }
          </ul>
        </div>
      }

      @if (!api.isAuthenticated()) {
        <div
          class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div>
            <h2 class="text-base font-semibold text-slate-100">
              Sign in to register a community GPU worker
            </h2>
            <p class="mt-1 text-xs text-slate-400">
              Worker rewards (+{{ economy.WORKER_REWARD }} credits per completed task) are settled
              directly to your authenticated account.
            </p>
          </div>
          <a
            routerLink="/auth"
            class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <mat-icon class="!text-[16px]">login</mat-icon>
            <span>Sign In or Register</span>
          </a>
        </div>
      }

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <!-- Left column: Consent, Model Selection & Controls -->
        <div class="lg:col-span-7 space-y-6">
          <!-- Explicit Informed Consent (never auto-activates) -->
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 space-y-4">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-semibold text-slate-100">
                1. Explicit Consent & Resource Disclosure
              </h2>
              <span
                class="text-xs font-mono"
                [class]="coordinator.workerConsentGranted() ? 'text-emerald-400' : 'text-amber-400'"
              >
                {{ coordinator.workerConsentGranted() ? 'Consent Granted' : 'Consent Required' }}
              </span>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs text-slate-400">
              <div class="rounded-lg bg-[#0e1116] p-3.5 border border-white/[0.06] space-y-1">
                <div class="font-medium text-slate-200">Power, Heat & Performance</div>
                <p class="leading-relaxed">
                  Running LLM inference on your GPU increases electricity consumption, device heat,
                  and fan speed, and may temporarily slow graphics-heavy apps.
                </p>
              </div>
              <div class="rounded-lg bg-[#0e1116] p-3.5 border border-white/[0.06] space-y-1">
                <div class="font-medium text-slate-200">Browser Limitations & Immediate Stop</div>
                <p class="leading-relaxed">
                  Browsers throttle background tabs. ComputeShare AI never bypasses throttling and
                  stops GPU execution immediately when you pause or stop.
                </p>
              </div>
            </div>

            @if (!coordinator.workerConsentGranted()) {
              <div class="space-y-2.5 pt-2">
                <label class="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    [checked]="ackPower()"
                    (change)="ackPower.set($any($event.target).checked)"
                    class="mt-0.5 rounded border-slate-600 bg-[#0e1116]"
                  />
                  <span>
                    I understand GPU inference increases electricity usage, heat, and GPU load, and
                    I explicitly authorize downloading verified open-source model weights (~380 MB to
                    950 MB).
                  </span>
                </label>
                <label class="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    [checked]="ackPolicy()"
                    (change)="ackPolicy.set($any($event.target).checked)"
                    class="mt-0.5 rounded border-slate-600 bg-[#0e1116]"
                  />
                  <span>
                    I understand only approved WebLLM inference modules execute in my browser (never
                    arbitrary user code), and credits are awarded only for accepted completed jobs,
                    not idle time.
                  </span>
                </label>

                <button
                  type="button"
                  (click)="grantConsent()"
                  [disabled]="!ackPower() || !ackPolicy()"
                  class="mt-2 inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  <mat-icon class="!text-[16px]">verified_user</mat-icon>
                  <span>Confirm Explicit Consent</span>
                </button>
              </div>
            } @else {
              <div class="flex items-center justify-between pt-2 text-xs text-slate-400">
                <span>You may withdraw consent and halt all GPU activity at any time.</span>
                <button
                  type="button"
                  (click)="coordinator.revokeAllConsent()"
                  class="text-red-400 hover:text-red-300 font-medium"
                >
                  Withdraw Consent
                </button>
              </div>
            }
          </div>

          <!-- Model Selection & Start / Pause / Stop Controls -->
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 space-y-5">
            <div>
              <h2 class="text-base font-semibold text-slate-100">
                2. Worker Model & Computing Controls
              </h2>
              <p class="mt-1 text-xs text-slate-400">
                Select a verified WebLLM model to load into your isolated WebGPU Web Worker.
              </p>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              @for (m of supportedEnabledModels(); track m.id) {
                <button
                  type="button"
                  (click)="selectModel(m.id)"
                  [disabled]="coordinator.workerState() !== 'stopped'"
                  class="text-left rounded-lg border p-3.5 transition-colors disabled:opacity-60"
                  [class]="
                    selectedModelId() === m.id
                      ? 'border-cyan-500 bg-cyan-500/10'
                      : 'border-white/[0.08] bg-[#0e1116] hover:border-white/[0.18]'
                  "
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-semibold text-slate-100">{{ m.name }}</span>
                    <span class="text-[11px] font-mono text-slate-400">{{ m.parameterCount }}</span>
                  </div>
                  <div class="mt-1.5 text-[11px] text-slate-400 font-mono tabular-nums">
                    ~{{ Math.round(m.vramRequiredMb) }} MB VRAM · ~{{ m.approxDownloadMb }} MB
                    download ·
                    {{ inference.cachedModels()[m.id] ? 'Cached' : 'Not cached' }}
                  </div>
                </button>
              }
            </div>

            @if (inference.loadProgress(); as prog) {
              <div class="rounded-lg border border-white/[0.08] bg-[#0e1116] p-4 space-y-2">
                <div class="flex items-center justify-between text-xs">
                  <span class="text-slate-300 truncate">{{ prog.text }}</span>
                  <span class="font-mono tabular-nums text-cyan-300 ml-3 shrink-0">
                    {{ Math.round(prog.progress * 100) }}%
                  </span>
                </div>
                <div class="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    class="h-full bg-cyan-400 transition-all duration-200"
                    [style.width.%]="Math.round(prog.progress * 100)"
                  ></div>
                </div>
              </div>
            }

            @if (coordinator.errorMessage() || inference.lastError()) {
              <div
                class="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200"
                role="alert"
              >
                {{ coordinator.errorMessage() || inference.lastError() }}
              </div>
            }

            <!-- Start / Pause / Stop Controls -->
            <div class="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                (click)="startComputing()"
                [disabled]="
                  !api.isAuthenticated() ||
                  !coordinator.workerConsentGranted() ||
                  !inference.hardware().adapterAvailable ||
                  coordinator.workerState() === 'starting' ||
                  coordinator.workerState() === 'idle' ||
                  coordinator.workerState() === 'processing'
                "
                class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <mat-icon class="!text-[18px]">play_arrow</mat-icon>
                <span>
                  {{
                    coordinator.workerState() === 'paused'
                      ? 'Resume Computing'
                      : coordinator.workerState() === 'starting'
                        ? 'Loading Model & Connecting...'
                        : 'Start Computing'
                  }}
                </span>
              </button>

              <button
                type="button"
                (click)="coordinator.pauseWorker()"
                [disabled]="
                  coordinator.workerState() !== 'idle' &&
                  coordinator.workerState() !== 'processing'
                "
                class="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <mat-icon class="!text-[18px]">pause</mat-icon>
                <span>Pause Computing</span>
              </button>

              <button
                type="button"
                (click)="coordinator.stopWorker()"
                [disabled]="coordinator.workerState() === 'stopped'"
                class="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs font-medium text-red-200 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <mat-icon class="!text-[18px]">stop</mat-icon>
                <span>Stop Computing</span>
              </button>
            </div>
          </div>

          <!-- Active Job Execution Monitor -->
          @if (coordinator.currentJob(); as job) {
            <div class="rounded-xl border border-cyan-500/30 bg-[#141922] p-5 space-y-3">
              <div class="flex items-center justify-between text-xs">
                <span class="font-semibold text-cyan-200">
                  Executing Distributed Job {{ job.id.slice(0, 8) }}
                </span>
                <span class="font-mono tabular-nums text-cyan-300">
                  {{ coordinator.liveStreamTokens() }} tokens streamed
                </span>
              </div>
              <div class="text-xs text-slate-400">
                Requester: {{ job.requesterUsername }} · Model: {{ job.modelId }} · Reward: +{{
                  job.workerReward
                }}
                credits
              </div>
              @if (coordinator.liveStreamPreview()) {
                <div
                  class="rounded-lg bg-[#0e1116] p-3 font-mono text-xs text-slate-300 whitespace-pre-wrap max-h-32 overflow-y-auto"
                >
                  {{ coordinator.liveStreamPreview() }}
                </div>
              }
            </div>
          }
        </div>

        <!-- Right column: Hardware Specs, Session Telemetry & Activity Log -->
        <div class="lg:col-span-5 space-y-6">
          <!-- Session Status -->
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5 space-y-4">
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-semibold text-slate-100">Live Worker Session</h2>
              <span
                class="inline-flex items-center gap-1.5 text-xs font-mono capitalize"
                [class]="
                  coordinator.workerState() === 'idle' ||
                  coordinator.workerState() === 'processing'
                    ? 'text-emerald-400'
                    : coordinator.workerState() === 'paused'
                      ? 'text-amber-400'
                      : 'text-slate-400'
                "
              >
                @if (
                  coordinator.workerState() === 'idle' ||
                  coordinator.workerState() === 'processing'
                ) {
                  <span class="h-2 w-2 rounded-full bg-emerald-400"></span>
                }
                {{ coordinator.workerState() }}
              </span>
            </div>

            <div class="grid grid-cols-3 gap-3 text-center">
              <div class="rounded-lg bg-[#0e1116] p-3 border border-white/[0.06]">
                <div class="text-[11px] text-slate-400">Completed</div>
                <div class="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
                  {{ coordinator.sessionCompletedCount() }}
                </div>
              </div>
              <div class="rounded-lg bg-[#0e1116] p-3 border border-white/[0.06]">
                <div class="text-[11px] text-slate-400">Earned</div>
                <div class="mt-1 text-lg font-semibold font-mono tabular-nums text-cyan-300">
                  +{{ coordinator.sessionEarnedCredits() }}
                </div>
              </div>
              <div class="rounded-lg bg-[#0e1116] p-3 border border-white/[0.06]">
                <div class="text-[11px] text-slate-400">GPU Time</div>
                <div class="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
                  {{ (coordinator.sessionComputeMs() / 1000).toFixed(1) }}s
                </div>
              </div>
            </div>

            <div class="space-y-2 text-xs pt-2 border-t border-white/[0.06]">
              <div class="flex justify-between">
                <span class="text-slate-400">Worker ID</span>
                <span class="font-mono text-slate-200">
                  {{ coordinator.activeWorker()?.id?.slice(0, 12) ?? 'Not registered' }}
                </span>
              </div>
              <div class="flex justify-between">
                <span class="text-slate-400">Transport</span>
                <span class="font-mono text-slate-200 capitalize">
                  {{ coordinator.transportMode() }}
                </span>
              </div>
              <div class="flex justify-between">
                <span class="text-slate-400">GPU Adapter</span>
                <span class="font-mono text-slate-200 truncate max-w-[200px]">
                  {{ inference.hardware().gpuDescription }}
                </span>
              </div>
              <div class="flex justify-between">
                <span class="text-slate-400">shader-f16 · Max Buffer</span>
                <span class="font-mono tabular-nums text-slate-200">
                  {{ inference.hardware().shaderF16 ? 'Yes' : 'No' }} ·
                  {{ inference.hardware().maxBufferMb }} MB
                </span>
              </div>
            </div>
          </div>

          <!-- Real Worker Event Log -->
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
            <h2 class="text-sm font-semibold text-slate-100 pb-3 border-b border-white/[0.06]">
              Worker Session Log
            </h2>
            @if (coordinator.activityLog().length === 0) {
              <p class="mt-3 text-xs text-slate-500">
                No worker events recorded yet. Confirm consent and click Start Computing to begin.
              </p>
            } @else {
              <div class="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
                @for (entry of coordinator.activityLog(); track entry.id) {
                  <div class="text-xs leading-relaxed border-b border-white/[0.04] pb-2 last:border-b-0">
                    <span class="font-mono text-[11px] text-slate-500 mr-2">
                      {{ entry.timestamp }}
                    </span>
                    <span
                      [class]="
                        entry.kind === 'error'
                          ? 'text-red-300'
                          : entry.kind === 'success'
                            ? 'text-emerald-300'
                            : entry.kind === 'job'
                              ? 'text-cyan-300'
                              : 'text-slate-300'
                      "
                    >
                      {{ entry.message }}
                    </span>
                  </div>
                }
              </div>
            }
          </div>
        </div>
      </div>
    </div>
  `,
})
export class ContributePage implements OnInit {
  protected readonly api = inject(ApiClient);
  protected readonly inference = inject(WebLlmInference);
  protected readonly coordinator = inject(WorkerCoordinator);
  protected readonly economy = CREDIT_ECONOMY;
  protected readonly Math = Math;

  readonly selectedModelId = signal<string>('Qwen2.5-0.5B-Instruct-q4f16_1-MLC');
  readonly ackPower = signal(false);
  readonly ackPolicy = signal(false);

  readonly supportedEnabledModels = computed(() =>
    this.api.models().filter((m) => m.supported && m.enabled),
  );

  ngOnInit(): void {
    const hwPromise = this.inference.hardware().checked
      ? Promise.resolve(this.inference.hardware())
      : this.inference.detectHardware();

    void Promise.all([this.api.refreshModels(), hwPromise]).then(([models, hw]) => {
      const supported = models.filter((m) => m.supported && m.enabled);
      const supportedIds = models.filter((m) => m.supported).map((m) => m.id);
      if (!hw.shaderF16) {
        const f32 = supported.find((m) => m.id.includes('f32'));
        if (f32) {
          this.selectedModelId.set(f32.id);
        }
      } else if (supported.length > 0 && !supported.some((m) => m.id === this.selectedModelId())) {
        this.selectedModelId.set(supported[0].id);
      }
      void this.inference.refreshCacheStatus(supportedIds);
    });
  }

  async reprobeHardware(): Promise<void> {
    await this.inference.detectHardware();
  }

  grantConsent(): void {
    if (this.ackPower() && this.ackPolicy()) {
      this.coordinator.grantWorkerConsent();
    }
  }

  selectModel(modelId: string): void {
    this.selectedModelId.set(modelId);
  }

  async startComputing(): Promise<void> {
    await this.coordinator.startWorker(this.selectedModelId());
  }
}
