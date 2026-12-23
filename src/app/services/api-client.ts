import {Injectable, computed, signal} from '@angular/core';
import type {
  CreditTransaction,
  ErrorLogRecord,
  JobRecord,
  ModelCatalogEntry,
  NetworkMetrics,
  UserDashboardSummary,
  UserPublic,
  WorkerGpuInfo,
  WorkerRecord,
} from '../../shared/models';

export interface AdminDashboardPayload {
  metrics: NetworkMetrics;
  users: UserPublic[];
  workers: WorkerRecord[];
  models: ModelCatalogEntry[];
  jobs: JobRecord[];
  transactions: CreditTransaction[];
  errorLogs: ErrorLogRecord[];
}

export interface NetworkOverviewPayload {
  metrics: NetworkMetrics;
  workers: WorkerRecord[];
  recentJobs: Omit<JobRecord, 'prompt' | 'responseText' | 'systemPrompt'>[];
}

@Injectable({providedIn: 'root'})
export class ApiClient {
  // Server-verified Bearer token kept strictly in JS memory (never localStorage/sessionStorage)
  private readonly _token = signal<string | null>(null);
  readonly user = signal<UserPublic | null>(null);
  readonly userSummary = signal<UserDashboardSummary | null>(null);
  readonly models = signal<ModelCatalogEntry[]>([]);
  readonly networkOverview = signal<NetworkOverviewPayload | null>(null);
  readonly userJobs = signal<JobRecord[]>([]);
  readonly transactions = signal<CreditTransaction[]>([]);
  readonly bootstrapStatus = signal<{hasAdmin: boolean; requiresEnvPasscode: boolean}>({
    hasAdmin: false,
    requiresEnvPasscode: false,
  });

  readonly token = this._token.asReadonly();
  readonly isAuthenticated = computed(() => Boolean(this._token() && this.user()));
  readonly isAdmin = computed(() => this.user()?.role === 'admin');

  private async request<T>(
    path: string,
    options: {method?: string; body?: unknown; auth?: boolean} = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const authToken = this._token();
    if (options.auth !== false && authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }

    const res = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
    } & T;

    if (!res.ok) {
      if (res.status === 401 && options.auth !== false && authToken) {
        this.clearSession();
      }
      throw new Error(data.message || `Request failed (${res.status})`);
    }
    return data;
  }

  clearSession(): void {
    this._token.set(null);
    this.user.set(null);
    this.userSummary.set(null);
    this.userJobs.set([]);
    this.transactions.set([]);
  }

  async loadBootstrapStatus(): Promise<void> {
    try {
      const status = await this.request<{hasAdmin: boolean; requiresEnvPasscode: boolean}>(
        '/auth/bootstrap-status',
        {auth: false},
      );
      this.bootstrapStatus.set(status);
    } catch {
      // Ignore startup fetch error
    }
  }

  async register(username: string, email: string, password: string): Promise<UserPublic> {
    const res = await this.request<{token: string; user: UserPublic}>('/auth/register', {
      method: 'POST',
      body: {username, email, password},
      auth: false,
    });
    this._token.set(res.token);
    this.user.set(res.user);
    await Promise.all([this.refreshProfile(), this.refreshNetwork(), this.refreshModels()]);
    return res.user;
  }

  async login(identifier: string, password: string): Promise<UserPublic> {
    const res = await this.request<{token: string; user: UserPublic}>('/auth/login', {
      method: 'POST',
      body: {identifier, password},
      auth: false,
    });
    this._token.set(res.token);
    this.user.set(res.user);
    await Promise.all([this.refreshProfile(), this.refreshNetwork(), this.refreshModels()]);
    return res.user;
  }

  async claimAdmin(passcode?: string): Promise<UserPublic> {
    const res = await this.request<{token: string; user: UserPublic}>('/auth/claim-admin', {
      method: 'POST',
      body: passcode ? {passcode} : {},
    });
    this._token.set(res.token);
    this.user.set(res.user);
    await this.loadBootstrapStatus();
    return res.user;
  }

  async refreshProfile(): Promise<void> {
    if (!this._token()) {
      return;
    }
    const summary = await this.request<UserDashboardSummary>('/auth/me');
    this.userSummary.set(summary);
    this.user.set(summary.user);
  }

  async refreshModels(): Promise<ModelCatalogEntry[]> {
    const res = await this.request<{models: ModelCatalogEntry[]}>('/models', {auth: false});
    this.models.set(res.models);
    return res.models;
  }

  async refreshNetwork(): Promise<NetworkOverviewPayload> {
    const data = await this.request<NetworkOverviewPayload>('/network/overview', {auth: false});
    this.networkOverview.set(data);
    return data;
  }

  async refreshUserJobs(): Promise<JobRecord[]> {
    if (!this._token()) {
      return [];
    }
    const res = await this.request<{jobs: JobRecord[]}>('/jobs');
    this.userJobs.set(res.jobs);
    return res.jobs;
  }

  async refreshTransactions(): Promise<CreditTransaction[]> {
    if (!this._token()) {
      return [];
    }
    const res = await this.request<{
      transactions: CreditTransaction[];
      summary: UserDashboardSummary;
    }>('/credits/transactions');
    this.transactions.set(res.transactions);
    this.userSummary.set(res.summary);
    this.user.set(res.summary.user);
    return res.transactions;
  }

  async submitDistributedJob(input: {
    clientRequestId: string;
    modelId: string;
    prompt: string;
    systemPrompt?: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{job: JobRecord; duplicate: boolean}> {
    const res = await this.request<{job: JobRecord; duplicate: boolean}>('/jobs', {
      method: 'POST',
      body: input,
    });
    await Promise.all([this.refreshProfile(), this.refreshUserJobs(), this.refreshNetwork()]);
    return res;
  }

  async getJob(jobId: string): Promise<JobRecord> {
    const res = await this.request<{job: JobRecord}>(`/jobs/${encodeURIComponent(jobId)}`);
    return res.job;
  }

  async cancelJob(jobId: string): Promise<JobRecord> {
    const res = await this.request<{job: JobRecord}>(`/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    });
    await Promise.all([this.refreshProfile(), this.refreshUserJobs(), this.refreshNetwork()]);
    return res.job;
  }

  // Worker endpoints
  async registerWorker(
    modelId: string,
    gpu: WorkerGpuInfo,
  ): Promise<{worker: WorkerRecord; assignedJob: JobRecord | null}> {
    return this.request('/workers/register', {
      method: 'POST',
      body: {modelId, gpu},
    });
  }

  async heartbeatWorker(
    workerId: string,
  ): Promise<{worker: WorkerRecord; assignedJob: JobRecord | null}> {
    return this.request(`/workers/${encodeURIComponent(workerId)}/heartbeat`, {
      method: 'POST',
    });
  }

  async setWorkerState(
    workerId: string,
    action: 'start' | 'pause' | 'stop',
  ): Promise<{worker: WorkerRecord}> {
    return this.request(`/workers/${encodeURIComponent(workerId)}/state`, {
      method: 'POST',
      body: {action},
    });
  }

  async markJobRunning(jobId: string, workerId: string): Promise<{job: JobRecord}> {
    return this.request(`/jobs/${encodeURIComponent(jobId)}/start`, {
      method: 'POST',
      body: {workerId},
    });
  }

  async submitJobResult(
    jobId: string,
    payload: {
      workerId: string;
      responseText: string;
      computeDurationMs: number;
      tokensGenerated: number;
    },
  ): Promise<{job: JobRecord}> {
    return this.request(`/jobs/${encodeURIComponent(jobId)}/result`, {
      method: 'POST',
      body: payload,
    });
  }

  async reportJobFailure(
    jobId: string,
    workerId: string,
    errorMessage: string,
  ): Promise<{job: JobRecord}> {
    return this.request(`/jobs/${encodeURIComponent(jobId)}/fail`, {
      method: 'POST',
      body: {workerId, errorMessage},
    });
  }

  // Admin endpoints
  async fetchAdminDashboard(): Promise<AdminDashboardPayload> {
    return this.request<AdminDashboardPayload>('/admin/dashboard');
  }

  async adminToggleWorker(
    workerId: string,
    disabled: boolean,
    reason?: string,
  ): Promise<{worker: WorkerRecord}> {
    return this.request(`/admin/workers/${encodeURIComponent(workerId)}/disable`, {
      method: 'POST',
      body: {disabled, reason},
    });
  }

  async adminToggleModel(
    modelId: string,
    enabled: boolean,
    reason?: string,
  ): Promise<{model: ModelCatalogEntry}> {
    return this.request(`/admin/models/${encodeURIComponent(modelId)}/toggle`, {
      method: 'POST',
      body: {enabled, reason},
    });
  }
}
