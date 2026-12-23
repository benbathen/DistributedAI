import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {ApiClient} from '../services/api-client';
import {WebLlmInference} from '../services/inference-engine';
import {WorkerCoordinator} from '../services/worker-coordinator';

@Component({
  selector: 'app-ai-models-page',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-8">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-100">AI Models</h1>
          <p class="mt-1 text-sm text-slate-400">
            Freely downloadable, commercially permitted pretrained models verified against the
            installed WebLLM configuration.
          </p>
        </div>
        <button
          type="button"
          (click)="refreshAll()"
          class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#141922] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] transition-colors whitespace-nowrap shrink-0"
        >
          <mat-icon class="!text-[16px]">refresh</mat-icon>
          <span>Refresh Cache & Catalog</span>
        </button>
      </div>

      @if (inference.hardware().checked) {
        <div
          class="rounded-xl border border-white/[0.08] bg-[#141922] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div class="flex flex-wrap items-center gap-3">
            <span class="text-slate-400">Detected GPU:</span>
            <span class="font-mono text-slate-100">{{ inference.hardware().gpuDescription }}</span>
            <span class="text-slate-600" aria-hidden="true">·</span>
            <span class="font-mono" [class]="inference.hardware().shaderF16 ? 'text-emerald-400' : 'text-amber-400'">
              shader-f16: {{ inference.hardware().shaderF16 ? 'supported' : 'not supported (use q4f32)' }}
            </span>
            <span class="text-slate-600" aria-hidden="true">·</span>
            <span class="font-mono tabular-nums text-slate-300">
              Max Buffer: {{ inference.hardware().maxBufferMb }} MB
            </span>
          </div>
          @if (!inference.hardware().adapterAvailable) {
            <span class="text-red-400 font-medium">WebGPU unavailable</span>
          }
        </div>
      }

      @if (actionError()) {
        <div
          class="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200 break-words"
          role="alert"
        >
          {{ actionError() }}
        </div>
      }

      @if (inference.loadProgress(); as prog) {
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-4 space-y-2">
          <div class="flex items-center justify-between text-xs">
            <span class="text-slate-200 font-medium truncate">
              Loading {{ prog.modelId }} — {{ prog.text }}
            </span>
            <span class="font-mono tabular-nums text-cyan-300 ml-3 shrink-0">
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

      <!-- Consent bar if download consent not yet granted -->
      @if (!coordinator.downloadConsentGranted()) {
        <div
          class="rounded-xl border border-white/[0.08] bg-[#141922] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <label class="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              [checked]="consentChecked()"
              (change)="consentChecked.set($any($event.target).checked)"
              class="mt-0.5 rounded border-slate-600 bg-[#0e1116]"
            />
            <span>
              I consent to downloading open-source WebLLM model weights into browser cache storage
              and loading them onto my GPU.
            </span>
          </label>
          <button
            type="button"
            (click)="confirmDownloadConsent()"
            [disabled]="!consentChecked()"
            class="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            <mat-icon class="!text-[16px]">check</mat-icon>
            <span>Enable Model Downloads</span>
          </button>
        </div>
      }

      <!-- Supported Active Models -->
      <div class="space-y-4">
        <h2 class="text-base font-semibold text-slate-100">
          Supported WebLLM Models (Active)
        </h2>

        <div class="grid grid-cols-1 gap-5 lg:grid-cols-2">
          @for (model of supportedModels(); track model.id) {
            <div
              class="rounded-xl border border-white/[0.08] bg-[#141922] p-5 flex flex-col justify-between gap-5"
            >
              <div class="space-y-3">
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <h3 class="text-base font-semibold text-slate-100">{{ model.name }}</h3>
                    <div class="mt-0.5 text-xs font-mono text-slate-400">{{ model.id }}</div>
                  </div>
                  <span
                    class="text-xs font-mono shrink-0"
                    [class]="model.enabled ? 'text-emerald-400' : 'text-red-400'"
                  >
                    {{ model.enabled ? 'Enabled' : 'Admin Disabled' }}
                  </span>
                </div>

                <p class="text-xs leading-relaxed text-slate-400">{{ model.notes }}</p>

                <div
                  class="grid grid-cols-2 gap-y-2 gap-x-4 pt-3 border-t border-white/[0.06] text-xs font-mono tabular-nums"
                >
                  <div>
                    <span class="text-slate-500">Parameters: </span>
                    <span class="text-slate-200">{{ model.parameterCount }}</span>
                  </div>
                  <div>
                    <span class="text-slate-500">Quantization: </span>
                    <span class="text-slate-200">{{ model.quantization }}</span>
                  </div>
                  <div>
                    <span class="text-slate-500">Est. VRAM: </span>
                    <span class="text-slate-200">{{ Math.round(model.vramRequiredMb) }} MB</span>
                  </div>
                  <div>
                    <span class="text-slate-500">Download Size: </span>
                    <span class="text-slate-200">~{{ model.approxDownloadMb }} MB</span>
                  </div>
                  <div>
                    <span class="text-slate-500">Context: </span>
                    <span class="text-slate-200">{{ model.contextWindow }} tokens</span>
                  </div>
                  <div>
                    <span class="text-slate-500">Browser Cache: </span>
                    <span
                      [class]="
                        inference.cachedModels()[model.id] ? 'text-cyan-300' : 'text-slate-400'
                      "
                    >
                      {{ inference.cachedModels()[model.id] ? 'Cached' : 'Not downloaded' }}
                    </span>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-4 text-xs text-slate-400 pt-1">
                  <span>License: {{ model.license }}</span>
                  <a
                    [href]="model.licenseUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-cyan-400 hover:underline"
                  >
                    License Terms
                  </a>
                  <a
                    [href]="model.sourceUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-blue-400 hover:underline"
                  >
                    Model Weights
                  </a>
                  @if (inference.hardware().checked && inference.hardware().adapterAvailable) {
                    @if (model.id.includes('f16') && !inference.hardware().shaderF16) {
                      <span class="font-mono text-amber-400">Requires shader-f16 GPU</span>
                    } @else if (model.id.includes('f32') && !inference.hardware().shaderF16) {
                      <span class="font-mono text-emerald-400">Compatible with your GPU</span>
                    }
                  }
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2.5 pt-3 border-t border-white/[0.06]">
                @if (inference.loadedModelId() === model.id) {
                  <button
                    type="button"
                    (click)="unloadModel()"
                    [disabled]="coordinator.workerState() !== 'stopped'"
                    class="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0e1116] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] disabled:opacity-45 transition-colors"
                  >
                    <mat-icon class="!text-[16px]">eject</mat-icon>
                    <span>Unload from GPU</span>
                  </button>
                  <span class="text-xs font-mono text-emerald-400">Loaded in WebGPU</span>
                } @else {
                  <button
                    type="button"
                    (click)="loadModel(model.id)"
                    [disabled]="
                      !model.enabled ||
                      !coordinator.downloadConsentGranted() ||
                      !inference.hardware().adapterAvailable ||
                      (model.id.includes('f16') && !inference.hardware().shaderF16) ||
                      !!inference.loadingModelId() ||
                      coordinator.workerState() !== 'stopped'
                    "
                    class="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                  >
                    <mat-icon class="!text-[16px]">download</mat-icon>
                    <span>
                      {{
                        inference.loadingModelId() === model.id
                          ? 'Loading...'
                          : model.id.includes('f16') &&
                              inference.hardware().checked &&
                              !inference.hardware().shaderF16
                            ? 'Requires shader-f16'
                            : inference.cachedModels()[model.id]
                              ? 'Load Cached Model'
                              : 'Download & Load'
                      }}
                    </span>
                  </button>
                }

                @if (inference.cachedModels()[model.id]) {
                  <button
                    type="button"
                    (click)="clearCache(model.id)"
                    [disabled]="coordinator.workerState() !== 'stopped'"
                    class="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-2 text-xs text-slate-400 hover:text-red-300 hover:border-red-500/30 disabled:opacity-45 transition-colors"
                  >
                    <mat-icon class="!text-[15px]">delete_outline</mat-icon>
                    <span>Clear Cache</span>
                  </button>
                }
              </div>
            </div>
          }
        </div>
      </div>

      <!-- Modular Architecture Roadmap (Clearly Marked Unsupported / Not Functional) -->
      <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
        <div class="border-b border-white/[0.06] px-5 py-4">
          <h2 class="text-base font-semibold text-slate-100">
            Modular Inference Roadmap (Not Yet Active)
          </h2>
          <p class="mt-0.5 text-xs text-slate-400">
            Planned future adapter slots using the shared InferenceEngine interface. These models
            are intentionally disabled and cannot be selected until verified adapters are added.
          </p>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="border-b border-white/[0.06] bg-[#121720] text-slate-400">
              <tr>
                <th class="px-5 py-3 font-medium">Family / Module</th>
                <th class="px-5 py-3 font-medium">Modality</th>
                <th class="px-5 py-3 font-medium">Target Scale</th>
                <th class="px-5 py-3 font-medium">License</th>
                <th class="px-5 py-3 font-medium text-right">Availability</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/[0.05]">
              @for (item of plannedModels(); track item.id) {
                <tr class="text-slate-400">
                  <td class="px-5 py-3.5 font-medium text-slate-300">{{ item.name }}</td>
                  <td class="px-5 py-3.5 capitalize">{{ item.modality }}</td>
                  <td class="px-5 py-3.5 font-mono tabular-nums">{{ item.parameterCount }}</td>
                  <td class="px-5 py-3.5">{{ item.license }}</td>
                  <td class="px-5 py-3.5 text-right font-mono text-slate-500">
                    Not yet supported
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
})
export class AiModelsPage implements OnInit {
  protected readonly api = inject(ApiClient);
  protected readonly inference = inject(WebLlmInference);
  protected readonly coordinator = inject(WorkerCoordinator);
  protected readonly Math = Math;

  readonly consentChecked = signal(false);
  readonly actionError = signal<string | null>(null);

  readonly supportedModels = computed(() => this.api.models().filter((m) => m.supported));
  readonly plannedModels = computed(() => this.api.models().filter((m) => !m.supported));

  ngOnInit(): void {
    void this.refreshAll();
    if (!this.inference.hardware().checked) {
      void this.inference.detectHardware();
    }
  }

  async refreshAll(): Promise<void> {
    const models = await this.api.refreshModels();
    await this.inference.refreshCacheStatus(models.filter((m) => m.supported).map((m) => m.id));
  }

  confirmDownloadConsent(): void {
    if (this.consentChecked()) {
      this.coordinator.grantDownloadConsent();
    }
  }

  async loadModel(modelId: string): Promise<void> {
    this.actionError.set(null);
    try {
      await this.inference.loadModel(modelId);
    } catch (err) {
      this.actionError.set(err instanceof Error ? err.message : 'Model load failed.');
    }
  }

  async unloadModel(): Promise<void> {
    await this.inference.unload();
  }

  async clearCache(modelId: string): Promise<void> {
    this.actionError.set(null);
    try {
      await this.inference.clearModelCache(modelId);
    } catch (err) {
      this.actionError.set(err instanceof Error ? err.message : 'Failed to clear cache.');
    }
  }
}
