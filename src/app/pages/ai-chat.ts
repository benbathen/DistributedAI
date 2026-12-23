import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {CREDIT_ECONOMY, type JobRecord} from '../../shared/models';
import {ApiClient} from '../services/api-client';
import {WebLlmInference} from '../services/inference-engine';
import {WorkerCoordinator} from '../services/worker-coordinator';

interface ChatTurn {
  id: string;
  mode: 'distributed' | 'local';
  modelId: string;
  prompt: string;
  response: string;
  status: 'pending' | 'queued' | 'assigned' | 'running' | 'completed' | 'failed' | 'cancelled';
  jobId?: string;
  workerUsername?: string | null;
  computeDurationMs?: number | null;
  tokensGenerated?: number | null;
  validationNotes?: string | null;
  error?: string | null;
  timestamp: string;
}

@Component({
  selector: 'app-ai-chat-page',
  imports: [ReactiveFormsModule, MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <!-- Page header & mode switch -->
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-100">AI Chat</h1>
          <p class="mt-1 text-sm text-slate-400">
            Submit non-confidential prompts to community WebGPU workers or run private inference
            directly on your own GPU.
          </p>
        </div>

        <div
          class="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#141922] p-1 w-fit"
        >
          <button
            type="button"
            (click)="setChatMode('distributed')"
            class="inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            [class]="
              chatMode() === 'distributed'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            "
          >
            <mat-icon class="!text-[16px]">hub</mat-icon>
            <span>Community Network ({{ economy.JOB_COST }} cr)</span>
          </button>
          <button
            type="button"
            (click)="setChatMode('local')"
            class="inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            [class]="
              chatMode() === 'local'
                ? 'bg-cyan-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            "
          >
            <mat-icon class="!text-[16px]">laptop_mac</mat-icon>
            <span>Free Local Mode (0 cr)</span>
          </button>
        </div>
      </div>

      <!-- Privacy & Mode Notice -->
      @if (chatMode() === 'distributed') {
        <div
          class="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-xs text-amber-200"
        >
          <mat-icon class="!text-[18px] text-amber-400 mt-0.5 shrink-0">visibility</mat-icon>
          <div class="space-y-1">
            <div class="font-medium text-amber-100">
              Non-Confidential Text Only — Remote Worker Visibility
            </div>
            <p class="text-amber-200/80 leading-relaxed">
              Distributed prompts are dispatched to independent community browser workers for real
              WebGPU inference. Remote workers can inspect the text you submit. Do not include
              passwords, API keys, personal medical/financial data, or confidential records. Switch
              to Free Local Mode for private prompts.
            </p>
          </div>
        </div>
      } @else {
        <div
          class="flex items-start gap-3 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] px-4 py-3 text-xs text-cyan-100"
        >
          <mat-icon class="!text-[18px] text-cyan-400 mt-0.5 shrink-0">lock</mat-icon>
          <div class="space-y-1">
            <div class="font-medium">Free Private On-Device Inference (0 Credits)</div>
            <p class="text-cyan-200/80 leading-relaxed">
              Local Mode runs the selected WebLLM model strictly inside your browser's isolated
              WebGPU Web Worker. Your prompt never leaves this computer and consumes zero credits.
            </p>
          </div>
        </div>
      }

      <!-- WebGPU compatibility error or Local model loader -->
      @if (chatMode() === 'local') {
        @if (inference.hardware().checked && !inference.hardware().adapterAvailable) {
          <div
            class="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-200 space-y-2"
            role="alert"
          >
            <div class="flex items-center gap-2 font-semibold text-red-100">
              <mat-icon class="!text-[20px] text-red-400">gpu</mat-icon>
              <span>WebGPU Compatibility Error — Cannot Run Local Inference</span>
            </div>
            <p class="text-xs leading-relaxed">{{ inference.hardware().errorReason }}</p>
            <ul class="list-disc pl-5 text-xs text-red-200/80 space-y-1">
              @for (rec of inference.hardware().recommendations; track rec) {
                <li>{{ rec }}</li>
              }
            </ul>
          </div>
        } @else if (inference.loadedModelId() !== selectedModelId()) {
          <div
            class="rounded-xl border border-white/[0.08] bg-[#141922] p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div class="space-y-1">
              <div class="text-sm font-medium text-slate-100">
                Load {{ selectedModelId() }} on Your GPU
              </div>
              <p class="text-xs text-slate-400">
                Model weights are downloaded directly from Hugging Face / MLC CDN into your browser
                cache. Explicit consent is required before downloading.
              </p>
              @if (!coordinator.downloadConsentGranted()) {
                <label class="mt-2 flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    [checked]="localConsentChecked()"
                    (change)="localConsentChecked.set($any($event.target).checked)"
                    class="mt-0.5 rounded border-slate-600 bg-[#0e1116]"
                  />
                  <span>
                    I consent to downloading open-source model weights into browser storage and
                    using my local GPU (may increase power use and heat).
                  </span>
                </label>
              }
            </div>
            <button
              type="button"
              (click)="loadLocalModel()"
              [disabled]="
                !!inference.loadingModelId() ||
                (!coordinator.downloadConsentGranted() && !localConsentChecked())
              "
              class="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              <mat-icon class="!text-[16px]">download</mat-icon>
              <span>
                {{
                  inference.loadingModelId() === selectedModelId()
                    ? 'Loading Model...'
                    : 'Download & Load Model'
                }}
              </span>
            </button>
          </div>
        }

        @if (inference.loadProgress(); as prog) {
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4 space-y-2">
            <div class="flex items-center justify-between text-xs">
              <span class="text-slate-300 truncate">{{ prog.text }}</span>
              <span class="font-mono tabular-nums text-cyan-300 shrink-0 ml-3">
                {{ Math.round(prog.progress * 100) }}%
              </span>
            </div>
            <div class="h-1.5 w-full rounded-full bg-[#0e1116] overflow-hidden">
              <div
                class="h-full bg-cyan-400 transition-all duration-200"
                [style.width.%]="Math.round(prog.progress * 100)"
              ></div>
            </div>
          </div>
        }
      }

      <!-- Auth prompt if distributed mode while logged out -->
      @if (chatMode() === 'distributed' && !api.isAuthenticated()) {
        <div
          class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div>
            <h2 class="text-base font-semibold text-slate-100">
              Sign in to submit distributed AI jobs
            </h2>
            <p class="mt-1 text-xs text-slate-400">
              Community network requests reserve {{ economy.JOB_COST }} test credits from your
              account and pay {{ economy.WORKER_REWARD }} credits to the remote worker upon
              accepted completion.
            </p>
          </div>
          <a
            routerLink="/auth"
            class="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <mat-icon class="!text-[16px]">login</mat-icon>
            <span>Sign In or Register</span>
          </a>
        </div>
      }

      <!-- Main Chat Workspace -->
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div
          class="lg:col-span-8 flex flex-col rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden min-h-[520px]"
        >
          <!-- Controls bar -->
          <div
            class="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5 bg-[#121720]"
          >
            <div class="flex flex-wrap items-center gap-3">
              <label for="chat-model-select" class="text-xs text-slate-400">Model</label>
              <select
                id="chat-model-select"
                [value]="selectedModelId()"
                (change)="onModelSelected($any($event.target).value)"
                class="rounded-lg border border-white/[0.1] bg-[#0e1116] px-3 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                @for (m of supportedEnabledModels(); track m.id) {
                  <option [value]="m.id">{{ m.name }}</option>
                }
              </select>
            </div>
            <div class="text-xs font-mono tabular-nums text-slate-400">
              @if (chatMode() === 'distributed') {
                Compatible Workers Ready:
                <span
                  [class]="
                    compatibleWorkerCount() > 0 ? 'text-emerald-400 font-semibold' : 'text-amber-400'
                  "
                >
                  {{ compatibleWorkerCount() }}
                </span>
              } @else {
                Loaded:
                <span
                  [class]="
                    inference.loadedModelId() === selectedModelId()
                      ? 'text-emerald-400'
                      : 'text-slate-500'
                  "
                >
                  {{ inference.loadedModelId() === selectedModelId() ? 'Ready' : 'Not loaded' }}
                </span>
              }
            </div>
          </div>

          <!-- Conversation History -->
          <div class="flex-1 overflow-y-auto p-5 space-y-5">
            @if (turns().length === 0) {
              <div class="flex h-full flex-col items-center justify-center py-14 text-center">
                <mat-icon class="!text-[32px] text-slate-600 mb-3">forum</mat-icon>
                <p class="text-sm font-medium text-slate-300">
                  {{
                    chatMode() === 'distributed'
                      ? 'Ready to dispatch a real distributed WebGPU job'
                      : 'Ready for private local WebGPU inference'
                  }}
                </p>
                <p class="mt-1.5 max-w-md text-xs text-slate-500 leading-relaxed">
                  @if (chatMode() === 'distributed') {
                    Enter a prompt below. Your request reserves {{ economy.JOB_COST }} credits,
                    enters the persistent queue, and runs on another user's browser GPU.
                  } @else {
                    Load a verified Qwen 2.5 model above, then run unlimited prompts directly on
                    your device at zero credit cost.
                  }
                </p>
              </div>
            }

            @for (turn of turns(); track turn.id) {
              <div class="space-y-3 border-b border-white/[0.06] pb-5 last:border-b-0">
                <!-- User Prompt -->
                <div class="rounded-lg bg-[#1a212e] px-4 py-3">
                  <div class="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
                    <span>
                      You · {{ turn.mode === 'distributed' ? 'Community Network' : 'Local GPU' }} ·
                      {{ turn.modelId }}
                    </span>
                    <span class="font-mono tabular-nums">{{ turn.timestamp }}</span>
                  </div>
                  <p class="text-sm text-slate-100 whitespace-pre-wrap">{{ turn.prompt }}</p>
                </div>

                <!-- Response / Lifecycle -->
                <div class="rounded-lg border border-white/[0.07] bg-[#0e1116] px-4 py-3.5">
                  <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-2">
                    <div class="flex items-center gap-2 font-mono">
                      <span
                        [class]="
                          turn.status === 'completed'
                            ? 'text-emerald-400'
                            : turn.status === 'failed' || turn.status === 'cancelled'
                              ? 'text-red-400'
                              : 'text-cyan-400'
                        "
                      >
                        Status: {{ turn.status }}
                      </span>
                      @if (turn.workerUsername) {
                        <span class="text-slate-500">· Worker: {{ turn.workerUsername }}</span>
                      }
                      @if (turn.computeDurationMs) {
                        <span class="text-slate-500">
                          · {{ (turn.computeDurationMs / 1000).toFixed(2) }}s
                        </span>
                      }
                      @if (turn.tokensGenerated) {
                        <span class="text-slate-500">· {{ turn.tokensGenerated }} tokens</span>
                      }
                    </div>

                    @if (
                      turn.mode === 'distributed' &&
                      turn.jobId &&
                      (turn.status === 'queued' ||
                        turn.status === 'assigned' ||
                        turn.status === 'running')
                    ) {
                      <button
                        type="button"
                        (click)="cancelDistributedJob(turn.jobId)"
                        class="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300"
                      >
                        <mat-icon class="!text-[14px]">cancel</mat-icon>
                        <span>Cancel & Refund</span>
                      </button>
                    }
                  </div>

                  @if (turn.error) {
                    <p class="text-xs text-red-300">{{ turn.error }}</p>
                  } @else if (turn.response) {
                    <p class="text-sm leading-relaxed text-slate-200 whitespace-pre-wrap">
                      {{ turn.response }}
                    </p>
                  } @else {
                    <p class="text-xs text-slate-400">
                      @if (turn.status === 'queued') {
                        Waiting in persistent queue for an available community worker running
                        {{ turn.modelId }}...
                      } @else if (turn.status === 'assigned') {
                        Job assigned to community worker {{ turn.workerUsername || '' }}. Starting
                        WebGPU execution...
                      } @else {
                        Running real WebGPU inference...
                      }
                    </p>
                  }

                  @if (turn.validationNotes) {
                    <p class="mt-2.5 pt-2 border-t border-white/[0.05] text-[11px] text-slate-500">
                      {{ turn.validationNotes }}
                    </p>
                  }
                </div>
              </div>
            }
          </div>

          <!-- Composer -->
          <form
            [formGroup]="chatForm"
            (ngSubmit)="submitPrompt()"
            class="border-t border-white/[0.06] bg-[#121720] p-4 space-y-3"
          >
            @if (formError()) {
              <div class="text-xs text-red-400">{{ formError() }}</div>
            }

            <textarea
              formControlName="prompt"
              rows="3"
              placeholder="Ask a question or provide a non-confidential text task..."
              class="w-full rounded-lg border border-white/[0.1] bg-[#0e1116] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none resize-none"
            ></textarea>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                <label class="inline-flex items-center gap-2">
                  <span>Max Tokens</span>
                  <input
                    type="number"
                    formControlName="maxTokens"
                    min="32"
                    max="1024"
                    class="w-20 rounded-md border border-white/[0.1] bg-[#0e1116] px-2 py-1 font-mono text-xs text-slate-200"
                  />
                </label>
                <label class="inline-flex items-center gap-2">
                  <span>Temp</span>
                  <input
                    type="number"
                    formControlName="temperature"
                    step="0.1"
                    min="0"
                    max="1.5"
                    class="w-16 rounded-md border border-white/[0.1] bg-[#0e1116] px-2 py-1 font-mono text-xs text-slate-200"
                  />
                </label>
              </div>

              <div class="flex items-center gap-2">
                @if (chatMode() === 'local' && inference.isGenerating()) {
                  <button
                    type="button"
                    (click)="inference.interrupt()"
                    class="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-200 hover:bg-red-500/20 transition-colors"
                  >
                    <mat-icon class="!text-[16px]">stop</mat-icon>
                    <span>Stop</span>
                  </button>
                }

                <button
                  type="submit"
                  [disabled]="
                    sending() ||
                    chatForm.invalid ||
                    (chatMode() === 'distributed' && !api.isAuthenticated()) ||
                    (chatMode() === 'local' &&
                      (inference.loadedModelId() !== selectedModelId() || inference.isGenerating()))
                  "
                  class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  <mat-icon class="!text-[16px]">send</mat-icon>
                  <span>
                    {{
                      sending()
                        ? 'Submitting...'
                        : chatMode() === 'distributed'
                          ? 'Submit Distributed Job (' + economy.JOB_COST + ' cr)'
                          : 'Run Locally (Free)'
                    }}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>

        <!-- Right column: Recent Distributed Job History -->
        <div class="lg:col-span-4 rounded-xl border border-white/[0.08] bg-[#141922] p-5 flex flex-col">
          <div class="flex items-center justify-between pb-3 border-b border-white/[0.06]">
            <h2 class="text-sm font-semibold text-slate-100">Your Distributed Job History</h2>
            <button
              type="button"
              (click)="refreshJobs()"
              class="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
            >
              <mat-icon class="!text-[15px]">refresh</mat-icon>
              <span>Sync</span>
            </button>
          </div>

          @if (!api.isAuthenticated()) {
            <p class="mt-4 text-xs text-slate-500">
              Sign in to view your submitted and fulfilled distributed jobs.
            </p>
          } @else if (api.userJobs().length === 0) {
            <p class="mt-4 text-xs text-slate-500">
              No distributed jobs yet. Submitted requests and jobs you fulfill as a worker appear
              here.
            </p>
          } @else {
            <div class="mt-3 space-y-2.5 overflow-y-auto max-h-[500px] pr-1">
              @for (job of api.userJobs(); track job.id) {
                <div class="rounded-lg border border-white/[0.06] bg-[#0e1116] p-3 text-xs space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-mono text-slate-300 truncate">{{ job.modelId }}</span>
                    <span
                      class="font-mono shrink-0"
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
                  </div>
                  <p class="text-slate-400 line-clamp-2">{{ job.prompt }}</p>
                  <div class="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                    <span>
                      {{
                        job.requesterId === api.user()?.id
                          ? 'Requester (-' + job.creditCost + ' cr)'
                          : 'Worker (+' + job.workerReward + ' cr)'
                      }}
                    </span>
                    <span>
                      {{
                        job.computeDurationMs
                          ? (job.computeDurationMs / 1000).toFixed(2) + 's'
                          : 'retry ' + job.retryCount + '/' + job.maxRetries
                      }}
                    </span>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class AiChatPage implements OnInit, OnDestroy {
  protected readonly api = inject(ApiClient);
  protected readonly inference = inject(WebLlmInference);
  protected readonly coordinator = inject(WorkerCoordinator);
  protected readonly economy = CREDIT_ECONOMY;
  protected readonly Math = Math;

  readonly chatMode = signal<'distributed' | 'local'>('distributed');
  readonly selectedModelId = signal<string>('Qwen2.5-0.5B-Instruct-q4f16_1-MLC');
  readonly localConsentChecked = signal(false);
  readonly turns = signal<ChatTurn[]>([]);
  readonly sending = signal(false);
  readonly formError = signal<string | null>(null);

  private pollTimer: ReturnType<typeof setInterval> | null = null;

  readonly supportedEnabledModels = computed(() =>
    this.api.models().filter((m) => m.supported && m.enabled),
  );

  readonly compatibleWorkerCount = computed(() => {
    const workers = this.api.networkOverview()?.workers ?? [];
    const currentUserId = this.api.user()?.id;
    return workers.filter(
      (w) =>
        w.modelId === this.selectedModelId() &&
        w.status === 'idle' &&
        !w.disabled &&
        w.userId !== currentUserId,
    ).length;
  });

  readonly chatForm = new FormGroup({
    prompt: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(6000)],
    }),
    maxTokens: new FormControl(256, {
      nonNullable: true,
      validators: [Validators.min(16), Validators.max(1024)],
    }),
    temperature: new FormControl(0.7, {
      nonNullable: true,
      validators: [Validators.min(0), Validators.max(1.5)],
    }),
  });

  ngOnInit(): void {
    const hwPromise = this.inference.hardware().checked
      ? Promise.resolve(this.inference.hardware())
      : this.inference.detectHardware();

    void Promise.all([this.api.refreshModels(), hwPromise]).then(([models, hw]) => {
      const enabled = models.filter((m) => m.supported && m.enabled);
      if (!hw.shaderF16) {
        const f32 = enabled.find((m) => m.id.includes('f32'));
        if (f32) {
          this.selectedModelId.set(f32.id);
          return;
        }
      }
      if (enabled.length > 0) {
        this.selectedModelId.set(enabled[0].id);
      }
    });
    void this.api.refreshNetwork();
    void this.refreshJobs();

    this.pollTimer = setInterval(() => {
      void this.pollActiveDistributedTurns();
    }, 1500);
  }

  ngOnDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  setChatMode(mode: 'distributed' | 'local'): void {
    this.chatMode.set(mode);
    this.formError.set(null);
  }

  onModelSelected(modelId: string): void {
    this.selectedModelId.set(modelId);
  }

  async loadLocalModel(): Promise<void> {
    this.formError.set(null);
    if (!this.coordinator.downloadConsentGranted() && this.localConsentChecked()) {
      this.coordinator.grantDownloadConsent();
    }
    try {
      await this.inference.loadModel(this.selectedModelId());
    } catch (err) {
      this.formError.set(err instanceof Error ? err.message : 'Failed to load model.');
    }
  }

  async refreshJobs(): Promise<void> {
    if (this.api.isAuthenticated()) {
      await this.api.refreshUserJobs();
    }
  }

  async submitPrompt(): Promise<void> {
    if (this.chatForm.invalid || this.sending()) {
      return;
    }
    this.formError.set(null);
    const {prompt, maxTokens, temperature} = this.chatForm.getRawValue();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      return;
    }

    const modelId = this.selectedModelId();

    if (this.chatMode() === 'local') {
      await this.runLocalChat(modelId, cleanPrompt, maxTokens, temperature);
    } else {
      await this.runDistributedChat(modelId, cleanPrompt, maxTokens, temperature);
    }
  }

  private async runLocalChat(
    modelId: string,
    prompt: string,
    maxTokens: number,
    temperature: number,
  ): Promise<void> {
    const turnId = `local-${Date.now()}`;
    this.chatForm.controls.prompt.setValue('');
    this.turns.update((list) => [
      ...list,
      {
        id: turnId,
        mode: 'local',
        modelId,
        prompt,
        response: '',
        status: 'running',
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);

    try {
      const result = await this.inference.generate(
        {modelId, prompt, maxTokens, temperature},
        (partial, tokensEst) => {
          this.turns.update((list) =>
            list.map((t) =>
              t.id === turnId ? {...t, response: partial, tokensGenerated: tokensEst} : t,
            ),
          );
        },
      );

      this.turns.update((list) =>
        list.map((t) =>
          t.id === turnId
            ? {
                ...t,
                status: 'completed',
                response: result.responseText,
                computeDurationMs: result.computeDurationMs,
                tokensGenerated: result.tokensGenerated,
                validationNotes: `Executed locally on your WebGPU device (${result.tokensPerSec} tok/s) · 0 credits charged.`,
              }
            : t,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Local WebGPU inference failed.';
      this.turns.update((list) =>
        list.map((t) => (t.id === turnId ? {...t, status: 'failed', error: msg} : t)),
      );
    }
  }

  private async runDistributedChat(
    modelId: string,
    prompt: string,
    maxTokens: number,
    temperature: number,
  ): Promise<void> {
    this.sending.set(true);
    try {
      const clientRequestId =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      const {job} = await this.api.submitDistributedJob({
        clientRequestId,
        modelId,
        prompt,
        maxTokens,
        temperature,
      });

      this.chatForm.controls.prompt.setValue('');
      this.turns.update((list) => [...list, this.jobToTurn(job)]);
    } catch (err) {
      this.formError.set(
        err instanceof Error ? err.message : 'Failed to submit distributed request.',
      );
    } finally {
      this.sending.set(false);
    }
  }

  async cancelDistributedJob(jobId: string): Promise<void> {
    try {
      const updated = await this.api.cancelJob(jobId);
      this.applyJobUpdate(updated);
    } catch (err) {
      this.formError.set(err instanceof Error ? err.message : 'Failed to cancel job.');
    }
  }

  private async pollActiveDistributedTurns(): Promise<void> {
    if (!this.api.isAuthenticated()) {
      return;
    }
    const activeTurns = this.turns().filter(
      (t) =>
        t.mode === 'distributed' &&
        t.jobId &&
        (t.status === 'queued' || t.status === 'assigned' || t.status === 'running'),
    );
    if (activeTurns.length === 0) {
      return;
    }

    let settledAny = false;
    for (const turn of activeTurns) {
      try {
        const job = await this.api.getJob(turn.jobId!);
        this.applyJobUpdate(job);
        if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
          settledAny = true;
        }
      } catch {
        // Ignore transient poll errors
      }
    }

    if (settledAny) {
      await Promise.all([
        this.api.refreshProfile(),
        this.api.refreshUserJobs(),
        this.api.refreshNetwork(),
      ]);
    }
  }

  private jobToTurn(job: JobRecord): ChatTurn {
    return {
      id: job.id,
      mode: 'distributed',
      modelId: job.modelId,
      prompt: job.prompt,
      response: job.responseText ?? '',
      status: job.status,
      jobId: job.id,
      workerUsername: job.workerUsername,
      computeDurationMs: job.computeDurationMs,
      tokensGenerated: job.tokensGenerated,
      validationNotes: job.validationNotes,
      error: job.status === 'failed' || job.status === 'cancelled' ? job.errorMessage : null,
      timestamp: new Date(job.createdAt).toLocaleTimeString(),
    };
  }

  private applyJobUpdate(job: JobRecord): void {
    this.turns.update((list) =>
      list.map((t) => (t.jobId === job.id ? this.jobToTurn(job) : t)),
    );
  }
}
