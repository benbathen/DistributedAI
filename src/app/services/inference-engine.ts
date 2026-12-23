import {Injectable, PLATFORM_ID, inject, signal} from '@angular/core';
import {isPlatformBrowser} from '@angular/common';
import type {InitProgressReport, MLCEngineInterface} from '@mlc-ai/web-llm';
import type {WorkerGpuInfo} from '../../shared/models';

export interface HardwareCompatibilityReport {
  checked: boolean;
  webgpuSupported: boolean;
  adapterAvailable: boolean;
  shaderF16: boolean;
  gpuVendor: string;
  gpuArchitecture: string;
  gpuDescription: string;
  maxBufferMb: number;
  maxStorageBufferMb: number;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number;
  cacheApiAvailable: boolean;
  errorReason: string | null;
  recommendations: string[];
}

export interface ModelLoadProgress {
  modelId: string;
  progress: number; // 0 to 1
  text: string;
  timeElapsedSec: number;
}

export interface InferenceRequest {
  modelId: string;
  prompt: string;
  systemPrompt?: string | null;
  maxTokens?: number;
  temperature?: number;
}

export interface InferenceResponse {
  responseText: string;
  computeDurationMs: number;
  tokensGenerated: number;
  tokensPerSec: number;
}

/**
 * Modular inference interface designed so future WebGPU adapters
 * (Gemma, Llama, Phi, Whisper audio, image diffusion) can be plugged in
 * without coupling UI or worker coordination directly to a single runtime.
 */
export interface InferenceEngine {
  detectHardware(): Promise<HardwareCompatibilityReport>;
  isModelCached(modelId: string): Promise<boolean>;
  loadModel(modelId: string): Promise<void>;
  generate(
    request: InferenceRequest,
    onStream?: (partialText: string, tokensEst: number) => void,
  ): Promise<InferenceResponse>;
  interrupt(): Promise<void>;
  unload(): Promise<void>;
  clearModelCache(modelId: string): Promise<void>;
}

interface GpuAdapterLike {
  info?: {
    vendor?: string;
    architecture?: string;
    device?: string;
    description?: string;
  };
  features: {has(feature: string): boolean};
  limits: {
    maxBufferSize: number;
    maxStorageBufferBindingSize: number;
  };
}

interface NavigatorGpuLike {
  gpu?: {
    requestAdapter: (options?: {
      powerPreference?: 'high-performance' | 'low-power';
    }) => Promise<GpuAdapterLike | null>;
  };
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

type WebLlmRuntimeModule = typeof import('@mlc-ai/web-llm');

const WEBLLM_RUNTIME_URL = '/vendor/web-llm/index.js';

@Injectable({providedIn: 'root'})
export class WebLlmInference implements InferenceEngine {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private workerInstance: Worker | null = null;
  private engine: MLCEngineInterface | null = null;
  private webLlmModulePromise: Promise<WebLlmRuntimeModule> | null = null;

  readonly hardware = signal<HardwareCompatibilityReport>({
    checked: false,
    webgpuSupported: false,
    adapterAvailable: false,
    shaderF16: false,
    gpuVendor: 'Not probed',
    gpuArchitecture: 'Unknown',
    gpuDescription: 'Not probed',
    maxBufferMb: 0,
    maxStorageBufferMb: 0,
    deviceMemoryGb: null,
    hardwareConcurrency: 0,
    cacheApiAvailable: false,
    errorReason: null,
    recommendations: [],
  });

  readonly loadedModelId = signal<string | null>(null);
  readonly loadingModelId = signal<string | null>(null);
  readonly loadProgress = signal<ModelLoadProgress | null>(null);
  readonly isGenerating = signal<boolean>(false);
  readonly cachedModels = signal<Record<string, boolean>>({});
  readonly lastError = signal<string | null>(null);

  /**
   * Loads the pre-built @mlc-ai/web-llm browser ES module directly from /vendor/web-llm/index.js
   * so Angular SSR and esbuild do not re-bundle the 6.6MB WebLLM runtime.
   */
  private getWebLlmModule(): Promise<WebLlmRuntimeModule> {
    if (!this.webLlmModulePromise) {
      const url = WEBLLM_RUNTIME_URL;
      this.webLlmModulePromise = import(/* @vite-ignore */ url) as Promise<WebLlmRuntimeModule>;
    }
    return this.webLlmModulePromise;
  }

  async detectHardware(): Promise<HardwareCompatibilityReport> {
    if (!this.isBrowser) {
      return this.hardware();
    }

    const nav = navigator as unknown as NavigatorGpuLike;
    const cacheApiAvailable = typeof caches !== 'undefined';
    const deviceMemoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
    const hardwareConcurrency = nav.hardwareConcurrency || 0;

    if (!nav.gpu) {
      const report: HardwareCompatibilityReport = {
        checked: true,
        webgpuSupported: false,
        adapterAvailable: false,
        shaderF16: false,
        gpuVendor: 'Unavailable',
        gpuArchitecture: 'Unavailable',
        gpuDescription: 'WebGPU API not exposed by this browser',
        maxBufferMb: 0,
        maxStorageBufferMb: 0,
        deviceMemoryGb,
        hardwareConcurrency,
        cacheApiAvailable,
        errorReason:
          'WebGPU is not available in this browser environment. ComputeShare AI requires real WebGPU hardware acceleration and will not substitute mock AI responses.',
        recommendations: [
          'Use Google Chrome 113+, Microsoft Edge 113+, or another browser with WebGPU enabled.',
          'Ensure Hardware Acceleration is enabled in browser settings and GPU drivers are up to date.',
          'Confirm the page is loaded over HTTPS or localhost (WebGPU requires a secure context).',
        ],
      };
      this.hardware.set(report);
      return report;
    }

    try {
      const adapter = await nav.gpu.requestAdapter({powerPreference: 'high-performance'});
      if (!adapter) {
        const report: HardwareCompatibilityReport = {
          checked: true,
          webgpuSupported: true,
          adapterAvailable: false,
          shaderF16: false,
          gpuVendor: 'No Adapter',
          gpuArchitecture: 'Unavailable',
          gpuDescription: 'navigator.gpu.requestAdapter() returned null',
          maxBufferMb: 0,
          maxStorageBufferMb: 0,
          deviceMemoryGb,
          hardwareConcurrency,
          cacheApiAvailable,
          errorReason:
            'WebGPU API is present, but no compatible GPU adapter could be acquired. Hardware GPU acceleration may be disabled or unavailable on this system.',
          recommendations: [
            'Check chrome://gpu to confirm WebGPU is hardware-accelerated rather than blocklisted.',
            'Update GPU drivers or switch to a desktop/laptop device with a WebGPU-capable GPU.',
          ],
        };
        this.hardware.set(report);
        return report;
      }

      const info = adapter.info;
      const shaderF16 = adapter.features.has('shader-f16');
      const maxBufferMb = Math.round(adapter.limits.maxBufferSize / (1024 * 1024));
      const maxStorageBufferMb = Math.round(
        adapter.limits.maxStorageBufferBindingSize / (1024 * 1024),
      );

      const recommendations: string[] = [];
      if (!shaderF16) {
        recommendations.push(
          'Your GPU is WebGPU-ready but does not expose the shader-f16 extension (normal on NVIDIA Pascal / Quadro P-series GPUs). Use the q4f32 Qwen 2.5 models for full GPU acceleration.',
        );
      }
      if (maxBufferMb < 1024) {
        recommendations.push(
          'Maximum WebGPU buffer size is under 1 GB. Prefer Qwen 2.5 0.5B Instruct for lower VRAM usage.',
        );
      }

      const report: HardwareCompatibilityReport = {
        checked: true,
        webgpuSupported: true,
        adapterAvailable: true,
        shaderF16,
        gpuVendor: info?.vendor || 'WebGPU Vendor',
        gpuArchitecture: info?.architecture || 'Standard',
        gpuDescription: info?.description || info?.device || 'Hardware WebGPU Adapter',
        maxBufferMb,
        maxStorageBufferMb,
        deviceMemoryGb,
        hardwareConcurrency,
        cacheApiAvailable,
        errorReason: null,
        recommendations,
      };
      this.hardware.set(report);
      return report;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to request WebGPU adapter.';
      const report: HardwareCompatibilityReport = {
        checked: true,
        webgpuSupported: true,
        adapterAvailable: false,
        shaderF16: false,
        gpuVendor: 'Error',
        gpuArchitecture: 'Unavailable',
        gpuDescription: msg,
        maxBufferMb: 0,
        maxStorageBufferMb: 0,
        deviceMemoryGb,
        hardwareConcurrency,
        cacheApiAvailable,
        errorReason: `WebGPU adapter probe failed: ${msg}`,
        recommendations: ['Verify GPU driver stability and browser hardware acceleration settings.'],
      };
      this.hardware.set(report);
      return report;
    }
  }

  getGpuInfoPayload(): WorkerGpuInfo {
    const hw = this.hardware();
    return {
      vendor: hw.gpuVendor,
      architecture: hw.gpuArchitecture,
      description: hw.gpuDescription,
      shaderF16: hw.shaderF16,
      maxBufferMb: hw.maxBufferMb,
      deviceMemoryGb: hw.deviceMemoryGb,
    };
  }

  async refreshCacheStatus(modelIds: string[]): Promise<void> {
    if (!this.isBrowser) {
      return;
    }
    const statusMap: Record<string, boolean> = {};
    for (const id of modelIds) {
      statusMap[id] = await this.isModelCached(id);
    }
    this.cachedModels.set(statusMap);
  }

  private useIndexedDbCache = false;

  private extractErrorMessage(err: unknown, fallback: string): string {
    if (typeof err === 'string' && err.trim().length > 0) {
      return err.trim();
    }
    if (err instanceof Error && err.message.trim().length > 0) {
      return err.message.trim();
    }
    if (err && typeof err === 'object' && 'message' in err) {
      const m = String((err as {message?: unknown}).message ?? '').trim();
      if (m) {
        return m;
      }
    }
    const asStr = String(err ?? '').trim();
    return asStr && asStr !== '[object Object]' ? asStr : fallback;
  }

  private async getAppConfig(webllm: WebLlmRuntimeModule) {
    if (!this.useIndexedDbCache) {
      try {
        if (typeof caches === 'undefined') {
          this.useIndexedDbCache = true;
        } else {
          const testCache = await caches.open('computeshare-probe');
          void testCache;
        }
      } catch {
        this.useIndexedDbCache = true;
      }
    }
    return {
      ...webllm.prebuiltAppConfig,
      useIndexedDBCache: this.useIndexedDbCache,
    };
  }

  async isModelCached(modelId: string): Promise<boolean> {
    if (!this.isBrowser) {
      return false;
    }
    try {
      const webllm = await this.getWebLlmModule();
      const appConfig = await this.getAppConfig(webllm);
      return await webllm.hasModelInCache(modelId, appConfig);
    } catch {
      return false;
    }
  }

  async loadModel(modelId: string): Promise<void> {
    if (!this.isBrowser) {
      throw new Error('WebGPU model loading is only available in a browser environment.');
    }

    this.lastError.set(null);
    const hw = this.hardware().checked ? this.hardware() : await this.detectHardware();
    if (!hw.webgpuSupported || !hw.adapterAvailable) {
      const errMsg =
        hw.errorReason ||
        'WebGPU hardware acceleration is unavailable. Cannot load model without WebGPU.';
      this.lastError.set(errMsg);
      throw new Error(errMsg);
    }

    if (modelId.includes('f16') && !hw.shaderF16) {
      const errMsg =
        `Your GPU adapter (${hw.gpuDescription}) does not advertise the WebGPU "shader-f16" extension required by ${modelId}. Try "Qwen 2.5 0.5B Instruct (q4f32)" instead.`;
      this.lastError.set(errMsg);
      throw new Error(errMsg);
    }

    if (this.loadedModelId() === modelId && this.engine) {
      return;
    }

    if (this.isGenerating()) {
      throw new Error('Wait for active inference to finish or stop it before switching models.');
    }

    const webllm = await this.getWebLlmModule();
    const verified = webllm.prebuiltAppConfig.model_list.some((m) => m.model_id === modelId);
    if (!verified) {
      const errMsg = `Model "${modelId}" is not in the verified WebLLM prebuilt configuration.`;
      this.lastError.set(errMsg);
      throw new Error(errMsg);
    }

    await this.unload();

    this.loadingModelId.set(modelId);
    this.loadProgress.set({
      modelId,
      progress: 0,
      text: 'Initializing isolated Web Worker and checking browser model cache...',
      timeElapsedSec: 0,
    });

    const tryInitWithConfig = async (useIndexedDBCache: boolean): Promise<MLCEngineInterface> => {
      const worker = new Worker('/webllm.worker.js', {type: 'module'});
      this.workerInstance = worker;

      let workerErrorReject: ((reason: Error) => void) | null = null;
      const workerErrorPromise = new Promise<never>((_resolve, reject) => {
        workerErrorReject = reject;
      });

      worker.onerror = (ev) => {
        workerErrorReject?.(
          new Error(ev.message || 'WebLLM Web Worker crashed while initializing.'),
        );
      };
      worker.onmessageerror = () => {
        workerErrorReject?.(new Error('WebLLM Web Worker message serialization failed.'));
      };

      const appConfig = {
        ...webllm.prebuiltAppConfig,
        useIndexedDBCache,
      };

      return Promise.race([
        webllm.CreateWebWorkerMLCEngine(worker, modelId, {
          appConfig,
          initProgressCallback: (report: InitProgressReport) => {
            this.loadProgress.set({
              modelId,
              progress: Math.max(0, Math.min(1, report.progress ?? 0)),
              text: report.text || 'Loading model weights into WebGPU memory...',
              timeElapsedSec: report.timeElapsed ?? 0,
            });
          },
        }),
        workerErrorPromise,
      ]);
    };

    try {
      const initialConfig = await this.getAppConfig(webllm);
      let engine: MLCEngineInterface;

      try {
        engine = await tryInitWithConfig(Boolean(initialConfig.useIndexedDBCache));
      } catch (firstErr) {
        const firstMsg = this.extractErrorMessage(firstErr, '');
        // If Cache API fails inside an embedded iframe/origin, retry automatically with IndexedDB cache
        if (
          !initialConfig.useIndexedDBCache &&
          /cache|security|storage|quota|operation is insecure/i.test(firstMsg)
        ) {
          await this.unload();
          this.loadingModelId.set(modelId);
          this.useIndexedDbCache = true;
          this.loadProgress.set({
            modelId,
            progress: 0,
            text: 'Cache API restricted in this browser context; retrying with IndexedDB model cache...',
            timeElapsedSec: 0,
          });
          engine = await tryInitWithConfig(true);
        } else {
          throw firstErr;
        }
      }

      this.engine = engine;
      this.loadedModelId.set(modelId);
      this.loadingModelId.set(null);
      this.cachedModels.update((map) => ({...map, [modelId]: true}));
    } catch (err) {
      await this.unload();
      this.loadingModelId.set(null);
      this.loadProgress.set(null);
      const msg = this.extractErrorMessage(
        err,
        'Failed to load WebLLM model into WebGPU memory.',
      );
      this.lastError.set(msg);
      throw new Error(msg);
    }
  }

  async generate(
    request: InferenceRequest,
    onStream?: (partialText: string, tokensEst: number) => void,
  ): Promise<InferenceResponse> {
    if (!this.engine || this.loadedModelId() !== request.modelId) {
      throw new Error(
        `Model "${request.modelId}" is not loaded in WebGPU memory. Load the model first.`,
      );
    }
    if (this.isGenerating()) {
      throw new Error('GPU inference engine is currently busy with another task.');
    }

    this.isGenerating.set(true);
    this.lastError.set(null);
    const startMs = performance.now();

    try {
      const messages: {role: 'system' | 'user'; content: string}[] = [];
      if (request.systemPrompt && request.systemPrompt.trim().length > 0) {
        messages.push({role: 'system', content: request.systemPrompt.trim()});
      } else {
        messages.push({
          role: 'system',
          content: 'You are a helpful, concise AI assistant running on WebGPU via ComputeShare AI.',
        });
      }
      messages.push({role: 'user', content: request.prompt});

      const chunks = await this.engine.chat.completions.create({
        messages,
        max_tokens: request.maxTokens ?? 512,
        temperature: request.temperature ?? 0.7,
        stream: true,
        stream_options: {include_usage: true},
      });

      let fullText = '';
      let chunkCount = 0;
      let completionTokens = 0;

      for await (const chunk of chunks) {
        const delta = chunk.choices[0]?.delta?.content ?? '';
        if (delta) {
          fullText += delta;
          chunkCount++;
          onStream?.(fullText, chunkCount);
        }
        if (chunk.usage?.completion_tokens) {
          completionTokens = chunk.usage.completion_tokens;
        }
      }

      const elapsedMs = Math.max(1, Math.round(performance.now() - startMs));
      const tokensGenerated = completionTokens > 0 ? completionTokens : Math.max(1, chunkCount);
      const tokensPerSec = Number(((tokensGenerated / elapsedMs) * 1000).toFixed(1));

      if (!fullText.trim()) {
        throw new Error('Inference completed with empty output or was interrupted.');
      }

      return {
        responseText: fullText.trim(),
        computeDurationMs: elapsedMs,
        tokensGenerated,
        tokensPerSec,
      };
    } catch (err) {
      const msg = this.extractErrorMessage(err, 'WebGPU inference failed.');
      this.lastError.set(msg);
      throw new Error(msg);
    } finally {
      this.isGenerating.set(false);
    }
  }

  async interrupt(): Promise<void> {
    if (this.engine && this.isGenerating()) {
      try {
        await this.engine.interruptGenerate();
      } catch {
        // Ignore interrupt errors
      }
    }
  }

  async unload(): Promise<void> {
    if (this.engine) {
      try {
        await this.engine.interruptGenerate();
        await this.engine.unload();
      } catch {
        // Best-effort unload
      }
      this.engine = null;
    }
    if (this.workerInstance) {
      this.workerInstance.terminate();
      this.workerInstance = null;
    }
    this.loadedModelId.set(null);
    this.loadingModelId.set(null);
    this.loadProgress.set(null);
    this.isGenerating.set(false);
  }

  async clearModelCache(modelId: string): Promise<void> {
    if (!this.isBrowser) {
      return;
    }
    if (this.loadedModelId() === modelId) {
      await this.unload();
    }
    const webllm = await this.getWebLlmModule();
    const appConfig = await this.getAppConfig(webllm);
    await webllm.deleteModelAllInfoInCache(modelId, appConfig);
    this.cachedModels.update((map) => ({...map, [modelId]: false}));
  }
}
