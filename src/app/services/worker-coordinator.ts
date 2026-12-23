import {Injectable, PLATFORM_ID, inject, signal} from '@angular/core';
import {isPlatformBrowser} from '@angular/common';
import type {JobRecord, WorkerRecord} from '../../shared/models';
import {ApiClient} from './api-client';
import {WebLlmInference} from './inference-engine';

export interface WorkerActivityEntry {
  id: string;
  timestamp: string;
  message: string;
  kind: 'info' | 'job' | 'success' | 'error';
}

@Injectable({providedIn: 'root'})
export class WorkerCoordinator {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly api = inject(ApiClient);
  private readonly inference = inject(WebLlmInference);

  // Explicit user consent flags — never enabled automatically
  readonly downloadConsentGranted = signal<boolean>(false);
  readonly workerConsentGranted = signal<boolean>(false);

  readonly activeWorker = signal<WorkerRecord | null>(null);
  readonly workerState = signal<'stopped' | 'starting' | 'idle' | 'paused' | 'processing'>('stopped');
  readonly wsConnected = signal<boolean>(false);
  readonly transportMode = signal<'disconnected' | 'websocket' | 'polling'>('disconnected');
  readonly currentJob = signal<JobRecord | null>(null);
  readonly liveStreamTokens = signal<number>(0);
  readonly liveStreamPreview = signal<string>('');
  readonly sessionCompletedCount = signal<number>(0);
  readonly sessionEarnedCredits = signal<number>(0);
  readonly sessionComputeMs = signal<number>(0);
  readonly errorMessage = signal<string | null>(null);
  readonly activityLog = signal<WorkerActivityEntry[]>([]);

  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private processingJobId: string | null = null;
  private unloadListenerBound = false;

  private pushLog(message: string, kind: WorkerActivityEntry['kind'] = 'info'): void {
    const entry: WorkerActivityEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString(),
      message,
      kind,
    };
    this.activityLog.update((list) => [entry, ...list].slice(0, 40));
  }

  grantDownloadConsent(): void {
    this.downloadConsentGranted.set(true);
  }

  grantWorkerConsent(): void {
    this.workerConsentGranted.set(true);
    this.downloadConsentGranted.set(true);
  }

  revokeAllConsent(): void {
    void this.stopWorker();
    this.workerConsentGranted.set(false);
    this.downloadConsentGranted.set(false);
  }

  async startWorker(modelId: string): Promise<void> {
    if (!this.isBrowser) {
      return;
    }
    this.errorMessage.set(null);

    if (!this.workerConsentGranted()) {
      this.errorMessage.set('Explicit user consent is required before starting worker mode.');
      return;
    }
    if (!this.api.isAuthenticated()) {
      this.errorMessage.set('Sign in to contribute GPU computing power and earn credits.');
      return;
    }

    const existing = this.activeWorker();
    if (existing && this.workerState() === 'paused' && existing.modelId === modelId) {
      await this.resumeWorker();
      return;
    }

    this.workerState.set('starting');
    this.pushLog(`Starting worker initialization for ${modelId}...`, 'info');

    try {
      // 1. Ensure real WebGPU model is loaded into isolated Web Worker
      if (this.inference.loadedModelId() !== modelId) {
        this.pushLog(`Loading ${modelId} into WebGPU memory...`, 'info');
        await this.inference.loadModel(modelId);
      }

      // 2. Register worker with central backend scheduler
      const gpuInfo = this.inference.getGpuInfoPayload();
      const {worker, assignedJob} = await this.api.registerWorker(modelId, gpuInfo);
      this.activeWorker.set(worker);
      this.workerState.set('idle');
      this.pushLog(
        `Worker registered (${worker.id.slice(0, 8)}) with ${gpuInfo.description}. Listening for jobs.`,
        'success',
      );

      this.bindUnloadCleanup();
      this.connectWebSocket(worker.id);
      this.startHeartbeatLoop(worker.id);
      await this.api.refreshNetwork();

      if (assignedJob) {
        void this.executeAssignedJob(assignedJob);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start worker mode.';
      this.errorMessage.set(msg);
      this.workerState.set('stopped');
      this.pushLog(`Start failed: ${msg}`, 'error');
    }
  }

  async pauseWorker(): Promise<void> {
    const worker = this.activeWorker();
    if (!worker) {
      return;
    }
    this.errorMessage.set(null);

    try {
      // Immediately interrupt active GPU generation so consent/pause is respected right away
      if (this.processingJobId) {
        await this.inference.interrupt();
        this.processingJobId = null;
        this.currentJob.set(null);
      }
      const res = await this.api.setWorkerState(worker.id, 'pause');
      this.activeWorker.set(res.worker);
      this.workerState.set('paused');
      this.pushLog('Worker paused. No new distributed jobs will be accepted.', 'info');
      await this.api.refreshNetwork();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to pause worker.';
      this.errorMessage.set(msg);
    }
  }

  async resumeWorker(): Promise<void> {
    const worker = this.activeWorker();
    if (!worker) {
      return;
    }
    this.errorMessage.set(null);

    try {
      const res = await this.api.setWorkerState(worker.id, 'start');
      this.activeWorker.set(res.worker);
      this.workerState.set('idle');
      this.pushLog('Worker resumed. Ready to accept distributed inference jobs.', 'success');
      const hb = await this.api.heartbeatWorker(worker.id);
      if (hb.assignedJob) {
        void this.executeAssignedJob(hb.assignedJob);
      }
      await this.api.refreshNetwork();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resume worker.';
      this.errorMessage.set(msg);
    }
  }

  async stopWorker(): Promise<void> {
    const worker = this.activeWorker();
    this.stopHeartbeatLoop();
    this.closeWebSocket();

    if (this.processingJobId) {
      await this.inference.interrupt();
      this.processingJobId = null;
    }
    this.currentJob.set(null);
    this.liveStreamTokens.set(0);
    this.liveStreamPreview.set('');

    if (worker && this.api.isAuthenticated()) {
      try {
        await this.api.setWorkerState(worker.id, 'stop');
      } catch {
        // Ignore network error on stop
      }
    }

    this.activeWorker.set(null);
    this.workerState.set('stopped');
    this.transportMode.set('disconnected');
    this.pushLog('Worker stopped and disconnected from scheduler.', 'info');
    void this.api.refreshNetwork();
  }

  private bindUnloadCleanup(): void {
    if (!this.isBrowser || this.unloadListenerBound) {
      return;
    }
    this.unloadListenerBound = true;
    window.addEventListener('beforeunload', () => {
      this.closeWebSocket();
    });
  }

  private connectWebSocket(workerId: string): void {
    this.closeWebSocket();
    const token = this.api.token();
    if (!this.isBrowser || !token) {
      return;
    }

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/api/ws?token=${encodeURIComponent(token)}&workerId=${encodeURIComponent(workerId)}`;
      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      socket.onopen = () => {
        this.wsConnected.set(true);
        this.transportMode.set('websocket');
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as {
            type: string;
            job?: JobRecord;
            jobId?: string;
            reason?: string;
          };
          if (data.type === 'job:assigned' && data.job) {
            void this.executeAssignedJob(data.job);
          } else if (data.type === 'job:cancelled' && data.jobId === this.processingJobId) {
            this.pushLog(`Job ${data.jobId.slice(0, 8)} cancelled by requester. Aborting GPU task.`, 'info');
            void this.inference.interrupt();
          } else if (data.type === 'worker:disabled') {
            this.errorMessage.set(`Worker disabled by administrator: ${data.reason ?? 'Policy enforcement'}`);
            this.pushLog(`Worker disabled by administrator.`, 'error');
            void this.stopWorker();
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      socket.onerror = () => {
        this.wsConnected.set(false);
        if (this.activeWorker()) {
          this.transportMode.set('polling');
        }
      };

      socket.onclose = () => {
        this.wsConnected.set(false);
        if (this.activeWorker()) {
          this.transportMode.set('polling');
        }
      };
    } catch {
      this.wsConnected.set(false);
      this.transportMode.set('polling');
    }
  }

  private closeWebSocket(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close error
      }
      this.ws = null;
    }
    this.wsConnected.set(false);
  }

  private startHeartbeatLoop(workerId: string): void {
    this.stopHeartbeatLoop();
    this.transportMode.set(this.wsConnected() ? 'websocket' : 'polling');

    // Heartbeat every 2.5s keeps leases alive AND acts as a reliable job poll fallback if WS is proxied
    this.heartbeatTimer = setInterval(() => {
      void this.performHeartbeat(workerId);
    }, 2500);
  }

  private stopHeartbeatLoop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async performHeartbeat(workerId: string): Promise<void> {
    if (!this.activeWorker() || !this.api.isAuthenticated()) {
      this.stopHeartbeatLoop();
      return;
    }

    try {
      const {worker, assignedJob} = await this.api.heartbeatWorker(workerId);
      this.activeWorker.set(worker);

      if (worker.disabled) {
        this.errorMessage.set(worker.disabledReason || 'Worker disabled by administrator.');
        await this.stopWorker();
        return;
      }

      if (
        assignedJob &&
        !this.processingJobId &&
        this.workerState() === 'idle' &&
        (assignedJob.status === 'assigned' || assignedJob.status === 'running')
      ) {
        void this.executeAssignedJob(assignedJob);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Heartbeat failed';
      if (msg.includes('disabled') || msg.includes('offline') || msg.includes('not found')) {
        this.errorMessage.set(msg);
        await this.stopWorker();
      }
    }
  }

  private async executeAssignedJob(job: JobRecord): Promise<void> {
    const worker = this.activeWorker();
    if (!worker || this.processingJobId || this.workerState() !== 'idle') {
      return;
    }
    if (this.inference.loadedModelId() !== job.modelId) {
      await this.api.reportJobFailure(
        job.id,
        worker.id,
        `Loaded worker model (${this.inference.loadedModelId() ?? 'none'}) does not match job model (${job.modelId}).`,
      );
      return;
    }

    this.processingJobId = job.id;
    this.currentJob.set(job);
    this.workerState.set('processing');
    this.liveStreamTokens.set(0);
    this.liveStreamPreview.set('');
    this.pushLog(
      `Received job ${job.id.slice(0, 8)} from ${job.requesterUsername} (${job.modelId}). Executing on WebGPU...`,
      'job',
    );

    try {
      await this.api.markJobRunning(job.id, worker.id);

      const result = await this.inference.generate(
        {
          modelId: job.modelId,
          prompt: job.prompt,
          systemPrompt: job.systemPrompt,
          maxTokens: job.maxTokens,
          temperature: job.temperature,
        },
        (partial, tokensEst) => {
          this.liveStreamTokens.set(tokensEst);
          this.liveStreamPreview.set(partial.slice(-240));
        },
      );

      // Verify user did not stop/pause while generating
      if (!this.activeWorker() || this.processingJobId !== job.id) {
        return;
      }

      await this.api.submitJobResult(job.id, {
        workerId: worker.id,
        responseText: result.responseText,
        computeDurationMs: result.computeDurationMs,
        tokensGenerated: result.tokensGenerated,
      });

      this.sessionCompletedCount.update((c) => c + 1);
      this.sessionEarnedCredits.update((c) => c + job.workerReward);
      this.sessionComputeMs.update((ms) => ms + result.computeDurationMs);

      this.pushLog(
        `Completed job ${job.id.slice(0, 8)} in ${(result.computeDurationMs / 1000).toFixed(2)}s (${result.tokensGenerated} tokens, ${result.tokensPerSec} tok/s). Earned +${job.workerReward} credits.`,
        'success',
      );

      await Promise.all([
        this.api.refreshProfile(),
        this.api.refreshNetwork(),
        this.api.refreshUserJobs(),
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebGPU inference failed.';
      this.pushLog(`Job ${job.id.slice(0, 8)} failed: ${msg}`, 'error');
      if (this.activeWorker() && this.processingJobId === job.id) {
        try {
          await this.api.reportJobFailure(job.id, worker.id, msg);
        } catch {
          // Job may already be cancelled/reassigned
        }
      }
    } finally {
      if (this.processingJobId === job.id) {
        this.processingJobId = null;
        this.currentJob.set(null);
        this.liveStreamTokens.set(0);
        this.liveStreamPreview.set('');
        if (this.activeWorker() && this.workerState() === 'processing') {
          this.workerState.set('idle');
        }
      }
    }
  }
}
