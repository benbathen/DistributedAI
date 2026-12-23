import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {
  CREDIT_ECONOMY,
  INITIAL_MODEL_CATALOG,
  type CreditTransaction,
  type ErrorLogRecord,
  type JobRecord,
  type ModelCatalogEntry,
  type NetworkMetrics,
  type ThroughputPoint,
  type UserDashboardSummary,
  type UserPublic,
  type UserRole,
  type WorkerGpuInfo,
  type WorkerRecord,
  type WorkerStatus,
} from '../shared/models';
import {hashPassword, verifyConstantTimeSecret, verifyPassword} from './auth';

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export interface SchedulerOptions {
  heartbeatTimeoutMs?: number;
  leaseDurationMs?: number;
  queueTimeoutMs?: number;
  maxRetries?: number;
  onEvent?: (event: SchedulerEvent) => void;
}

export type SchedulerEvent =
  | {type: 'job:assigned'; workerId: string; job: JobRecord}
  | {type: 'job:updated'; requesterId: string; workerUserId?: string | null; job: JobRecord}
  | {type: 'job:cancelled'; workerId: string; jobId: string}
  | {type: 'worker:disabled'; workerId: string; reason: string}
  | {type: 'network:changed'};

interface UserRow {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  role: UserRole;
  credit_balance: number;
  disabled: number;
  created_at: string;
}

interface WorkerJoinedRow {
  id: string;
  user_id: string;
  username: string;
  model_id: string;
  status: WorkerStatus;
  gpu_vendor: string;
  gpu_architecture: string;
  gpu_description: string;
  shader_f16: number;
  max_buffer_mb: number;
  device_memory_gb: number | null;
  completed_jobs: number;
  failed_jobs: number;
  total_compute_ms: number;
  disabled: number;
  disabled_reason: string | null;
  last_heartbeat_at: string;
  created_at: string;
}

interface JobJoinedRow {
  id: string;
  client_request_id: string;
  requester_id: string;
  requester_username: string;
  worker_id: string | null;
  worker_user_id: string | null;
  worker_username: string | null;
  model_id: string;
  prompt: string;
  system_prompt: string | null;
  max_tokens: number;
  temperature: number;
  status: JobRecord['status'];
  response_text: string | null;
  validation_status: JobRecord['validationStatus'];
  validation_notes: string | null;
  credit_cost: number;
  worker_reward: number;
  platform_fee: number;
  credits_settled: number;
  credits_refunded: number;
  retry_count: number;
  max_retries: number;
  lease_expires_at: string | null;
  compute_duration_ms: number | null;
  tokens_generated: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export class ComputeShareScheduler {
  private readonly heartbeatTimeoutMs: number;
  private readonly leaseDurationMs: number;
  private readonly queueTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly onEvent?: (event: SchedulerEvent) => void;

  constructor(
    private readonly db: Database.Database,
    options: SchedulerOptions = {},
  ) {
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 15_000;
    this.leaseDurationMs = options.leaseDurationMs ?? 60_000;
    this.queueTimeoutMs = options.queueTimeoutMs ?? 300_000;
    this.maxRetries = options.maxRetries ?? 3;
    this.onEvent = options.onEvent;
  }

  private emit(event: SchedulerEvent): void {
    this.onEvent?.(event);
  }

  private mapUser(row: UserRow): UserPublic {
    return {
      id: row.id,
      username: row.username,
      email: row.email,
      role: row.role,
      creditBalance: row.credit_balance,
      disabled: row.disabled === 1,
      createdAt: row.created_at,
    };
  }

  private mapWorker(row: WorkerJoinedRow): WorkerRecord {
    return {
      id: row.id,
      userId: row.user_id,
      username: row.username,
      modelId: row.model_id,
      status: row.status,
      gpuVendor: row.gpu_vendor,
      gpuArchitecture: row.gpu_architecture,
      gpuDescription: row.gpu_description,
      shaderF16: row.shader_f16 === 1,
      maxBufferMb: row.max_buffer_mb,
      deviceMemoryGb: row.device_memory_gb,
      completedJobs: row.completed_jobs,
      failedJobs: row.failed_jobs,
      totalComputeMs: row.total_compute_ms,
      disabled: row.disabled === 1,
      disabledReason: row.disabled_reason,
      lastHeartbeatAt: row.last_heartbeat_at,
      createdAt: row.created_at,
    };
  }

  private mapJob(row: JobJoinedRow): JobRecord {
    return {
      id: row.id,
      clientRequestId: row.client_request_id,
      requesterId: row.requester_id,
      requesterUsername: row.requester_username,
      workerId: row.worker_id,
      workerUserId: row.worker_user_id,
      workerUsername: row.worker_username,
      modelId: row.model_id,
      prompt: row.prompt,
      systemPrompt: row.system_prompt,
      maxTokens: row.max_tokens,
      temperature: row.temperature,
      status: row.status,
      responseText: row.response_text,
      validationStatus: row.validation_status,
      validationNotes: row.validation_notes,
      creditCost: row.credit_cost,
      workerReward: row.worker_reward,
      platformFee: row.platform_fee,
      retryCount: row.retry_count,
      maxRetries: row.max_retries,
      leaseExpiresAt: row.lease_expires_at,
      computeDurationMs: row.compute_duration_ms,
      tokensGenerated: row.tokens_generated,
      errorMessage: row.error_message,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
    };
  }

  logError(
    level: 'warn' | 'error',
    category: string,
    message: string,
    context?: Record<string, unknown>,
    refs?: {userId?: string | null; workerId?: string | null; jobId?: string | null},
  ): void {
    try {
      this.db
        .prepare(
          `INSERT INTO error_logs (id, level, category, message, context_json, user_id, worker_id, job_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          level,
          category,
          message,
          context ? JSON.stringify(context) : null,
          refs?.userId ?? null,
          refs?.workerId ?? null,
          refs?.jobId ?? null,
          new Date().toISOString(),
        );
    } catch {
      // Never throw from error logger
    }
  }

  // ==================== AUTH & USERS ====================

  registerUser(username: string, email: string, password: string): UserPublic {
    const cleanUsername = username.trim();
    const cleanEmail = email.trim().toLowerCase();
    const existing = this.db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?')
      .get(cleanEmail, cleanUsername.toLowerCase());
    if (existing) {
      throw new DomainError(
        'ACCOUNT_EXISTS',
        'An account with this email or username already exists.',
        409,
      );
    }

    const userId = randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (id, username, email, password_hash, role, credit_balance, disabled, created_at)
           VALUES (?, ?, ?, ?, 'user', ?, 0, ?)`,
        )
        .run(userId, cleanUsername, cleanEmail, passwordHash, CREDIT_ECONOMY.SIGNUP_BONUS, now);

      this.db
        .prepare(
          `INSERT INTO credit_transactions (id, user_id, job_id, type, amount, balance_after, description, created_at)
           VALUES (?, ?, NULL, 'signup_bonus', ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          userId,
          CREDIT_ECONOMY.SIGNUP_BONUS,
          CREDIT_ECONOMY.SIGNUP_BONUS,
          'Initial demonstration credits granted on account registration (non-cash test credits)',
          now,
        );
    });
    tx();

    this.emit({type: 'network:changed'});
    return this.getUserById(userId)!;
  }

  authenticateUser(emailOrUsername: string, password: string): UserPublic {
    const lookup = emailOrUsername.trim().toLowerCase();
    const row = this.db
      .prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?')
      .get(lookup, lookup) as UserRow | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new DomainError('INVALID_CREDENTIALS', 'Invalid email/username or password.', 401);
    }
    if (row.disabled === 1) {
      throw new DomainError(
        'ACCOUNT_DISABLED',
        'This account has been disabled by an administrator.',
        403,
      );
    }
    return this.mapUser(row);
  }

  getUserById(userId: string): UserPublic | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | UserRow
      | undefined;
    return row ? this.mapUser(row) : null;
  }

  hasAnyAdmin(): boolean {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM users WHERE role = 'admin'`)
      .get() as {count: number};
    return row.count > 0;
  }

  claimAdminAccess(userId: string, passcode?: string): UserPublic {
    const user = this.getUserById(userId);
    if (!user) {
      throw new DomainError('USER_NOT_FOUND', 'User account not found.', 404);
    }
    if (user.role === 'admin') {
      return user;
    }

    const configuredPasscode = process.env['ADMIN_PASSCODE']?.trim();
    if (configuredPasscode) {
      if (!passcode || !verifyConstantTimeSecret(passcode, configuredPasscode)) {
        throw new DomainError(
          'INVALID_ADMIN_PASSCODE',
          'Invalid administrator passcode.',
          403,
        );
      }
    } else {
      const tx = this.db.transaction(() => {
        const adminCount = (
          this.db
            .prepare(`SELECT COUNT(*) AS count FROM users WHERE role = 'admin'`)
            .get() as {count: number}
        ).count;
        if (adminCount > 0) {
          throw new DomainError(
            'ADMIN_ALREADY_CLAIMED',
            'Initial administrator access has already been claimed. Configure ADMIN_PASSCODE on the server to grant additional admins.',
            403,
          );
        }
        this.db.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(userId);
      });
      tx();
      return this.getUserById(userId)!;
    }

    this.db.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(userId);
    return this.getUserById(userId)!;
  }

  // ==================== MODELS ====================

  getModels(): ModelCatalogEntry[] {
    const rows = this.db
      .prepare('SELECT id, enabled, disabled_reason FROM models')
      .all() as {id: string; enabled: number; disabled_reason: string | null}[];
    const dbMap = new Map(rows.map((r) => [r.id, r]));

    return INITIAL_MODEL_CATALOG.map((entry) => {
      const dbRow = dbMap.get(entry.id);
      return {
        ...entry,
        enabled: entry.supported ? (dbRow ? dbRow.enabled === 1 : entry.enabled) : false,
        disabledReason: dbRow?.disabled_reason ?? null,
      };
    });
  }

  setModelEnabled(modelId: string, enabled: boolean, reason?: string): ModelCatalogEntry {
    const existing = this.getModels().find((m) => m.id === modelId);
    if (!existing) {
      throw new DomainError('MODEL_NOT_FOUND', 'Model not found in catalog.', 404);
    }
    if (!existing.supported && enabled) {
      throw new DomainError(
        'MODEL_UNSUPPORTED',
        'Planned roadmap models cannot be enabled until their inference adapter is implemented.',
        400,
      );
    }

    const now = new Date().toISOString();
    const disabledReason = enabled ? null : reason?.trim() || 'Disabled by administrator';

    this.db
      .prepare('UPDATE models SET enabled = ?, disabled_reason = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, disabledReason, now, modelId);

    if (!enabled) {
      this.logError('warn', 'admin_model_disabled', `Model ${modelId} disabled: ${disabledReason}`);
    }
    this.emit({type: 'network:changed'});
    return this.getModels().find((m) => m.id === modelId)!;
  }

  // ==================== WORKERS ====================

  registerWorker(userId: string, modelId: string, gpu: WorkerGpuInfo): WorkerRecord {
    const user = this.getUserById(userId);
    if (!user || user.disabled) {
      throw new DomainError('UNAUTHORIZED', 'Account not eligible to run worker.', 403);
    }

    const model = this.getModels().find((m) => m.id === modelId);
    if (!model || !model.supported) {
      throw new DomainError('UNSUPPORTED_MODEL', `Model ${modelId} is not supported.`, 400);
    }
    if (!model.enabled) {
      throw new DomainError(
        'MODEL_DISABLED',
        `Model ${modelId} is currently disabled by an administrator.`,
        403,
      );
    }

    const workerId = randomUUID();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO workers (
          id, user_id, model_id, status, gpu_vendor, gpu_architecture, gpu_description,
          shader_f16, max_buffer_mb, device_memory_gb, last_heartbeat_at, created_at
        ) VALUES (?, ?, ?, 'idle', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        workerId,
        userId,
        modelId,
        gpu.vendor.slice(0, 120),
        gpu.architecture.slice(0, 120),
        gpu.description.slice(0, 200),
        gpu.shaderF16 ? 1 : 0,
        Math.max(0, Math.round(gpu.maxBufferMb)),
        gpu.deviceMemoryGb ?? null,
        now,
        now,
      );

    this.dispatchPendingJobs();
    this.emit({type: 'network:changed'});
    return this.getWorkerById(workerId)!;
  }

  getWorkerById(workerId: string): WorkerRecord | null {
    const row = this.db
      .prepare(
        `SELECT w.*, u.username
         FROM workers w
         JOIN users u ON u.id = w.user_id
         WHERE w.id = ?`,
      )
      .get(workerId) as WorkerJoinedRow | undefined;
    return row ? this.mapWorker(row) : null;
  }

  heartbeatWorker(
    workerId: string,
    userId: string,
  ): {worker: WorkerRecord; assignedJob: JobRecord | null} {
    const worker = this.getWorkerById(workerId);
    if (!worker || worker.userId !== userId) {
      throw new DomainError('WORKER_NOT_FOUND', 'Worker session not found.', 404);
    }
    if (worker.disabled) {
      throw new DomainError(
        'WORKER_DISABLED',
        worker.disabledReason || 'This worker has been disabled by an administrator.',
        403,
      );
    }
    if (worker.status === 'offline') {
      throw new DomainError(
        'WORKER_OFFLINE',
        'Worker session is offline. Restart worker mode to reconnect.',
        409,
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const extendedLeaseIso = new Date(now.getTime() + this.leaseDurationMs).toISOString();

    this.db
      .prepare('UPDATE workers SET last_heartbeat_at = ? WHERE id = ?')
      .run(nowIso, workerId);

    // Extend active job lease while worker is actively heartbeating
    this.db
      .prepare(
        `UPDATE jobs SET lease_expires_at = ?, updated_at = ?
         WHERE worker_id = ? AND status IN ('assigned', 'running')`,
      )
      .run(extendedLeaseIso, nowIso, workerId);

    if (worker.status === 'idle') {
      this.dispatchPendingJobs();
    }

    const updatedWorker = this.getWorkerById(workerId)!;
    const activeJob = this.getActiveJobForWorker(workerId);
    return {worker: updatedWorker, assignedJob: activeJob};
  }

  getActiveJobForWorker(workerId: string): JobRecord | null {
    const row = this.db
      .prepare(
        `SELECT j.*, req.username AS requester_username, wrk.username AS worker_username
         FROM jobs j
         JOIN users req ON req.id = j.requester_id
         LEFT JOIN users wrk ON wrk.id = j.worker_user_id
         WHERE j.worker_id = ? AND j.status IN ('assigned', 'running')
         ORDER BY j.updated_at DESC
         LIMIT 1`,
      )
      .get(workerId) as JobJoinedRow | undefined;
    return row ? this.mapJob(row) : null;
  }

  setWorkerControlState(
    workerId: string,
    userId: string,
    action: 'start' | 'pause' | 'stop',
  ): WorkerRecord {
    const worker = this.getWorkerById(workerId);
    if (!worker || worker.userId !== userId) {
      throw new DomainError('WORKER_NOT_FOUND', 'Worker session not found.', 404);
    }
    if (worker.disabled && action !== 'stop') {
      throw new DomainError(
        'WORKER_DISABLED',
        worker.disabledReason || 'Worker is disabled by an administrator.',
        403,
      );
    }

    const nowIso = new Date().toISOString();
    if (action === 'pause') {
      this.db
        .prepare(
          `UPDATE workers SET status = CASE WHEN status = 'busy' THEN 'busy' ELSE 'paused' END, last_heartbeat_at = ? WHERE id = ?`,
        )
        .run(nowIso, workerId);
      // If paused while idle, status is now paused. If busy, mark paused immediately only if no active job
      const activeJob = this.getActiveJobForWorker(workerId);
      if (!activeJob) {
        this.db.prepare(`UPDATE workers SET status = 'paused' WHERE id = ?`).run(workerId);
      } else {
        // Release active job on explicit pause so requesters are not blocked
        this.requeueOrFailJob(activeJob.id, 'Worker paused by contributor');
        this.db.prepare(`UPDATE workers SET status = 'paused' WHERE id = ?`).run(workerId);
      }
    } else if (action === 'start') {
      const model = this.getModels().find((m) => m.id === worker.modelId);
      if (!model || !model.enabled) {
        throw new DomainError(
          'MODEL_DISABLED',
          'Selected model is currently disabled by an administrator.',
          403,
        );
      }
      this.db
        .prepare(`UPDATE workers SET status = 'idle', last_heartbeat_at = ? WHERE id = ?`)
        .run(nowIso, workerId);
      this.dispatchPendingJobs();
    } else {
      this.handleWorkerDisconnect(workerId, 'Worker stopped by contributor');
    }

    this.emit({type: 'network:changed'});
    return this.getWorkerById(workerId)!;
  }

  handleWorkerDisconnect(workerId: string, reason = 'Worker disconnected'): void {
    const worker = this.getWorkerById(workerId);
    if (!worker) {
      return;
    }

    if (!worker.disabled) {
      this.db.prepare(`UPDATE workers SET status = 'offline' WHERE id = ?`).run(workerId);
    }

    const activeJobs = this.db
      .prepare(`SELECT id FROM jobs WHERE worker_id = ? AND status IN ('assigned', 'running')`)
      .all(workerId) as {id: string}[];

    for (const job of activeJobs) {
      this.requeueOrFailJob(job.id, reason);
    }
    this.dispatchPendingJobs();
    this.emit({type: 'network:changed'});
  }

  setWorkerDisabledByAdmin(workerId: string, disabled: boolean, reason?: string): WorkerRecord {
    const worker = this.getWorkerById(workerId);
    if (!worker) {
      throw new DomainError('WORKER_NOT_FOUND', 'Worker not found.', 404);
    }

    const disabledReason = disabled ? reason?.trim() || 'Disabled by administrator' : null;
    this.db
      .prepare(
        `UPDATE workers
         SET disabled = ?, disabled_reason = ?, status = CASE WHEN ? = 1 THEN 'disabled' ELSE 'offline' END
         WHERE id = ?`,
      )
      .run(disabled ? 1 : 0, disabledReason, disabled ? 1 : 0, workerId);

    if (disabled) {
      const activeJobs = this.db
        .prepare(`SELECT id FROM jobs WHERE worker_id = ? AND status IN ('assigned', 'running')`)
        .all(workerId) as {id: string}[];
      for (const job of activeJobs) {
        this.requeueOrFailJob(job.id, `Worker disabled by administrator: ${disabledReason}`);
      }
      this.logError(
        'warn',
        'admin_worker_disabled',
        `Worker ${workerId} disabled: ${disabledReason}`,
        undefined,
        {workerId},
      );
      this.emit({type: 'worker:disabled', workerId, reason: disabledReason!});
      this.dispatchPendingJobs();
    }

    this.emit({type: 'network:changed'});
    return this.getWorkerById(workerId)!;
  }

  // ==================== JOBS & CREDIT SETTLEMENT ====================

  submitJob(
    requesterId: string,
    input: {
      clientRequestId: string;
      modelId: string;
      prompt: string;
      systemPrompt?: string;
      maxTokens?: number;
      temperature?: number;
    },
  ): {job: JobRecord; duplicate: boolean} {
    const existing = this.db
      .prepare('SELECT id FROM jobs WHERE requester_id = ? AND client_request_id = ?')
      .get(requesterId, input.clientRequestId) as {id: string} | undefined;
    if (existing) {
      return {job: this.getJobById(existing.id)!, duplicate: true};
    }

    const model = this.getModels().find((m) => m.id === input.modelId);
    if (!model || !model.supported) {
      throw new DomainError('UNSUPPORTED_MODEL', `Model ${input.modelId} is not supported.`, 400);
    }
    if (!model.enabled) {
      throw new DomainError(
        'MODEL_DISABLED',
        `Model ${input.modelId} is currently disabled by an administrator.`,
        403,
      );
    }

    const jobId = randomUUID();
    const now = new Date().toISOString();
    const maxTokens = Math.min(Math.max(Math.round(input.maxTokens ?? 512), 16), 1024);
    const temperature = Math.min(Math.max(input.temperature ?? 0.7, 0), 1.5);

    let duplicateJobId: string | null = null;

    const tx = this.db.transaction(() => {
      // Re-check idempotency inside transaction for race safety
      const raced = this.db
        .prepare('SELECT id FROM jobs WHERE requester_id = ? AND client_request_id = ?')
        .get(requesterId, input.clientRequestId) as {id: string} | undefined;
      if (raced) {
        duplicateJobId = raced.id;
        return;
      }

      const userRow = this.db
        .prepare('SELECT id, disabled, credit_balance FROM users WHERE id = ?')
        .get(requesterId) as {id: string; disabled: number; credit_balance: number} | undefined;

      if (!userRow || userRow.disabled === 1) {
        throw new DomainError('UNAUTHORIZED', 'Account is disabled or unavailable.', 403);
      }

      const debit = this.db
        .prepare(
          `UPDATE users SET credit_balance = credit_balance - ?
           WHERE id = ? AND credit_balance >= ?`,
        )
        .run(CREDIT_ECONOMY.JOB_COST, requesterId, CREDIT_ECONOMY.JOB_COST);

      if (debit.changes === 0) {
        throw new DomainError(
          'INSUFFICIENT_CREDITS',
          `Insufficient credits. A distributed AI request requires ${CREDIT_ECONOMY.JOB_COST} credits (current balance: ${userRow.credit_balance}).`,
          402,
        );
      }

      const updatedUser = this.db
        .prepare('SELECT credit_balance FROM users WHERE id = ?')
        .get(requesterId) as {credit_balance: number};

      this.db
        .prepare(
          `INSERT INTO jobs (
            id, client_request_id, requester_id, model_id, prompt, system_prompt,
            max_tokens, temperature, status, credit_cost, worker_reward, platform_fee,
            retry_count, max_retries, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, 0, ?, ?, ?)`,
        )
        .run(
          jobId,
          input.clientRequestId,
          requesterId,
          input.modelId,
          input.prompt,
          input.systemPrompt?.trim() || null,
          maxTokens,
          temperature,
          CREDIT_ECONOMY.JOB_COST,
          CREDIT_ECONOMY.WORKER_REWARD,
          CREDIT_ECONOMY.PLATFORM_FEE,
          this.maxRetries,
          now,
          now,
        );

      this.db
        .prepare(
          `INSERT INTO credit_transactions (id, user_id, job_id, type, amount, balance_after, description, created_at)
           VALUES (?, ?, ?, 'job_reserve', ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          requesterId,
          jobId,
          -CREDIT_ECONOMY.JOB_COST,
          updatedUser.credit_balance,
          `Reserved ${CREDIT_ECONOMY.JOB_COST} credits for distributed inference (${input.modelId})`,
          now,
        );
    });
    tx();

    if (duplicateJobId) {
      return {job: this.getJobById(duplicateJobId)!, duplicate: true};
    }

    this.dispatchPendingJobs();
    const job = this.getJobById(jobId)!;
    this.emit({type: 'job:updated', requesterId, workerUserId: job.workerUserId, job});
    this.emit({type: 'network:changed'});
    return {job, duplicate: false};
  }

  dispatchPendingJobs(): number {
    const now = new Date();
    const nowIso = now.toISOString();
    const cutoffIso = new Date(now.getTime() - this.heartbeatTimeoutMs).toISOString();
    const leaseExpiresIso = new Date(now.getTime() + this.leaseDurationMs).toISOString();

    const queuedJobs = this.db
      .prepare(
        `SELECT j.id, j.requester_id, j.model_id
         FROM jobs j
         JOIN models m ON m.id = j.model_id
         WHERE j.status = 'queued' AND m.enabled = 1 AND m.supported = 1
         ORDER BY j.created_at ASC
         LIMIT 50`,
      )
      .all() as {id: string; requester_id: string; model_id: string}[];

    let assignedCount = 0;

    for (const qJob of queuedJobs) {
      let assignedWorkerId: string | null = null;
      const tx = this.db.transaction(() => {
        // Confirm job is still queued
        const currentJob = this.db
          .prepare(`SELECT status FROM jobs WHERE id = ?`)
          .get(qJob.id) as {status: string} | undefined;
        if (!currentJob || currentJob.status !== 'queued') {
          return;
        }

        // CRITICAL: Prevent users from earning credits by processing their own requests (w.user_id != ?)
        const worker = this.db
          .prepare(
            `SELECT w.id, w.user_id
             FROM workers w
             JOIN users u ON u.id = w.user_id
             WHERE w.status = 'idle'
               AND w.disabled = 0
               AND u.disabled = 0
               AND w.model_id = ?
               AND w.user_id != ?
               AND w.last_heartbeat_at >= ?
             ORDER BY w.completed_jobs ASC, w.last_heartbeat_at DESC
             LIMIT 1`,
          )
          .get(qJob.model_id, qJob.requester_id, cutoffIso) as
          | {id: string; user_id: string}
          | undefined;

        if (!worker) {
          return;
        }

        const workerUpdate = this.db
          .prepare(`UPDATE workers SET status = 'busy' WHERE id = ? AND status = 'idle'`)
          .run(worker.id);
        if (workerUpdate.changes === 0) {
          return;
        }

        this.db
          .prepare(
            `UPDATE jobs
             SET status = 'assigned',
                 worker_id = ?,
                 worker_user_id = ?,
                 lease_expires_at = ?,
                 updated_at = ?
             WHERE id = ? AND status = 'queued'`,
          )
          .run(worker.id, worker.user_id, leaseExpiresIso, nowIso, qJob.id);

        assignedWorkerId = worker.id;
      });
      tx();

      if (assignedWorkerId) {
        assignedCount++;
        const fullJob = this.getJobById(qJob.id)!;
        this.emit({type: 'job:assigned', workerId: assignedWorkerId, job: fullJob});
        this.emit({
          type: 'job:updated',
          requesterId: fullJob.requesterId,
          workerUserId: fullJob.workerUserId,
          job: fullJob,
        });
      }
    }

    if (assignedCount > 0) {
      this.emit({type: 'network:changed'});
    }
    return assignedCount;
  }

  markJobRunning(workerId: string, userId: string, jobId: string): JobRecord {
    const worker = this.getWorkerById(workerId);
    if (!worker || worker.userId !== userId || worker.disabled) {
      throw new DomainError('UNAUTHORIZED', 'Worker is not authorized for this job.', 403);
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const leaseExpiresIso = new Date(now.getTime() + this.leaseDurationMs).toISOString();

    const result = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'running', lease_expires_at = ?, updated_at = ?
         WHERE id = ? AND worker_id = ? AND status IN ('assigned', 'running')`,
      )
      .run(leaseExpiresIso, nowIso, jobId, workerId);

    if (result.changes === 0) {
      throw new DomainError(
        'JOB_LEASE_INVALID',
        'Job lease is no longer active for this worker.',
        409,
      );
    }

    const job = this.getJobById(jobId)!;
    this.emit({
      type: 'job:updated',
      requesterId: job.requesterId,
      workerUserId: job.workerUserId,
      job,
    });
    return job;
  }

  submitJobResult(
    workerId: string,
    userId: string,
    jobId: string,
    payload: {
      responseText: string;
      computeDurationMs: number;
      tokensGenerated?: number;
    },
  ): JobRecord {
    const worker = this.getWorkerById(workerId);
    if (!worker || worker.userId !== userId) {
      throw new DomainError('UNAUTHORIZED', 'Worker ownership verification failed.', 403);
    }
    if (worker.disabled) {
      throw new DomainError('WORKER_DISABLED', 'Worker is disabled.', 403);
    }

    const currentJob = this.getJobById(jobId);
    if (!currentJob) {
      throw new DomainError('JOB_NOT_FOUND', 'Job not found.', 404);
    }
    if (currentJob.workerId !== workerId) {
      throw new DomainError(
        'JOB_LEASE_MISMATCH',
        'This job is not assigned to the submitting worker.',
        409,
      );
    }
    if (currentJob.requesterId === userId) {
      throw new DomainError(
        'SELF_PROCESSING_FORBIDDEN',
        'Users cannot earn credits by processing their own requests.',
        403,
      );
    }
    if (currentJob.status !== 'assigned' && currentJob.status !== 'running') {
      throw new DomainError(
        'JOB_NOT_ACTIVE',
        `Job cannot be settled from status "${currentJob.status}".`,
        409,
      );
    }

    // Basic Result Validation (explicitly non-cryptographic)
    const trimmedResponse = typeof payload.responseText === 'string' ? payload.responseText.trim() : '';
    const durationMs = Math.round(payload.computeDurationMs);
    const tokensGenerated =
      typeof payload.tokensGenerated === 'number' && Number.isFinite(payload.tokensGenerated)
        ? Math.max(0, Math.round(payload.tokensGenerated))
        : Math.max(1, Math.ceil(trimmedResponse.length / 4));

    const validationIssues: string[] = [];
    if (trimmedResponse.length === 0) {
      validationIssues.push('Response text is empty');
    }
    if (trimmedResponse.length > 32_000) {
      validationIssues.push('Response exceeds maximum output size (32,000 characters)');
    }
    if (!Number.isFinite(durationMs) || durationMs < 1 || durationMs > 600_000) {
      validationIssues.push('Compute duration out of accepted bounds (1ms - 600,000ms)');
    }
    if (tokensGenerated > currentJob.maxTokens * 2 + 128) {
      validationIssues.push('Reported token count exceeds configured max_tokens ceiling');
    }

    if (validationIssues.length > 0) {
      const reason = `Basic result validation rejected: ${validationIssues.join('; ')}`;
      this.db
        .prepare(
          `UPDATE jobs SET validation_status = 'rejected', validation_notes = ? WHERE id = ?`,
        )
        .run(reason, jobId);
      this.db
        .prepare(`UPDATE workers SET failed_jobs = failed_jobs + 1 WHERE id = ?`)
        .run(workerId);
      this.logError('warn', 'result_validation_rejected', reason, undefined, {
        workerId,
        jobId,
        userId,
      });
      this.requeueOrFailJob(jobId, reason);
      this.dispatchPendingJobs();
      throw new DomainError('VALIDATION_FAILED', reason, 422);
    }

    const nowIso = new Date().toISOString();

    const tx = this.db.transaction(() => {
      const jobUpdate = this.db
        .prepare(
          `UPDATE jobs
           SET status = 'completed',
               response_text = ?,
               validation_status = 'basic_passed',
               validation_notes = ?,
               credits_settled = 1,
               compute_duration_ms = ?,
               tokens_generated = ?,
               lease_expires_at = NULL,
               error_message = NULL,
               updated_at = ?,
               completed_at = ?
           WHERE id = ?
             AND worker_id = ?
             AND status IN ('assigned', 'running')
             AND credits_settled = 0
             AND credits_refunded = 0`,
        )
        .run(
          trimmedResponse,
          'Basic validation passed: schema, active lease ownership, non-empty output, and length bounds verified (not cryptographic proof of inference).',
          durationMs,
          tokensGenerated,
          nowIso,
          nowIso,
          jobId,
          workerId,
        );

      if (jobUpdate.changes === 0) {
        throw new DomainError(
          'ALREADY_SETTLED',
          'Job was already settled, cancelled, or reassigned.',
          409,
        );
      }

      this.db
        .prepare(`UPDATE users SET credit_balance = credit_balance + ? WHERE id = ?`)
        .run(currentJob.workerReward, userId);

      const workerOwner = this.db
        .prepare(`SELECT credit_balance FROM users WHERE id = ?`)
        .get(userId) as {credit_balance: number};

      this.db
        .prepare(
          `INSERT INTO credit_transactions (id, user_id, job_id, type, amount, balance_after, description, created_at)
           VALUES (?, ?, ?, 'worker_reward', ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          userId,
          jobId,
          currentJob.workerReward,
          workerOwner.credit_balance,
          `Earned ${currentJob.workerReward} credits for accepted distributed inference (${currentJob.modelId})`,
          nowIso,
        );

      this.db
        .prepare(
          `INSERT INTO credit_transactions (id, user_id, job_id, type, amount, balance_after, description, created_at)
           VALUES (?, NULL, ?, 'platform_fee', ?, NULL, ?, ?)`,
        )
        .run(
          randomUUID(),
          jobId,
          currentJob.platformFee,
          `Platform fee (${currentJob.platformFee} credits) recorded for settled job ${jobId.slice(0, 8)}`,
          nowIso,
        );

      this.db
        .prepare(
          `UPDATE workers
           SET status = CASE WHEN disabled = 1 THEN 'disabled' ELSE 'idle' END,
               completed_jobs = completed_jobs + 1,
               total_compute_ms = total_compute_ms + ?,
               last_heartbeat_at = ?
           WHERE id = ?`,
        )
        .run(durationMs, nowIso, workerId);
    });
    tx();

    const settledJob = this.getJobById(jobId)!;
    this.emit({
      type: 'job:updated',
      requesterId: settledJob.requesterId,
      workerUserId: settledJob.workerUserId,
      job: settledJob,
    });
    this.dispatchPendingJobs();
    this.emit({type: 'network:changed'});
    return settledJob;
  }

  reportJobFailure(workerId: string, userId: string, jobId: string, errorMessage: string): JobRecord {
    const worker = this.getWorkerById(workerId);
    if (!worker || worker.userId !== userId) {
      throw new DomainError('UNAUTHORIZED', 'Worker ownership verification failed.', 403);
    }

    const job = this.getJobById(jobId);
    if (!job || job.workerId !== workerId) {
      throw new DomainError('JOB_LEASE_MISMATCH', 'Job is not assigned to this worker.', 409);
    }

    const cleanErr = errorMessage.trim().slice(0, 500) || 'Worker reported inference error';
    this.db.prepare(`UPDATE workers SET failed_jobs = failed_jobs + 1 WHERE id = ?`).run(workerId);
    this.logError('error', 'worker_inference_failed', cleanErr, undefined, {
      userId,
      workerId,
      jobId,
    });

    const updated = this.requeueOrFailJob(jobId, cleanErr);
    this.dispatchPendingJobs();
    return updated!;
  }

  requeueOrFailJob(jobId: string, reason: string): JobRecord | null {
    const nowIso = new Date().toISOString();
    let updatedRequesterId: string | null = null;

    const tx = this.db.transaction(() => {
      const job = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as
        | {
            id: string;
            requester_id: string;
            worker_id: string | null;
            status: string;
            credit_cost: number;
            credits_settled: number;
            credits_refunded: number;
            retry_count: number;
            max_retries: number;
            model_id: string;
          }
        | undefined;

      if (!job || job.credits_settled === 1 || job.status === 'completed' || job.status === 'cancelled') {
        return;
      }

      updatedRequesterId = job.requester_id;

      // Free the assigned worker back to idle if still online and not disabled/paused
      if (job.worker_id) {
        this.db
          .prepare(
            `UPDATE workers
             SET status = CASE WHEN status = 'busy' AND disabled = 0 THEN 'idle' ELSE status END
             WHERE id = ?`,
          )
          .run(job.worker_id);
      }

      const nextRetry = job.retry_count + 1;
      if (nextRetry < job.max_retries) {
        this.db
          .prepare(
            `UPDATE jobs
             SET status = 'queued',
                 worker_id = NULL,
                 worker_user_id = NULL,
                 lease_expires_at = NULL,
                 retry_count = ?,
                 error_message = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(nextRetry, reason, nowIso, jobId);
      } else {
        this.db
          .prepare(
            `UPDATE jobs
             SET status = 'failed',
                 worker_id = NULL,
                 worker_user_id = NULL,
                 lease_expires_at = NULL,
                 retry_count = ?,
                 error_message = ?,
                 credits_refunded = 1,
                 updated_at = ?,
                 completed_at = ?
             WHERE id = ? AND credits_refunded = 0 AND credits_settled = 0`,
          )
          .run(nextRetry, reason, nowIso, nowIso, jobId);

        if (job.credits_refunded === 0) {
          this.db
            .prepare(`UPDATE users SET credit_balance = credit_balance + ? WHERE id = ?`)
            .run(job.credit_cost, job.requester_id);

          const requester = this.db
            .prepare(`SELECT credit_balance FROM users WHERE id = ?`)
            .get(job.requester_id) as {credit_balance: number};

          this.db
            .prepare(
              `INSERT INTO credit_transactions (id, user_id, job_id, type, amount, balance_after, description, created_at)
               VALUES (?, ?, ?, 'job_refund', ?, ?, ?, ?)`,
            )
            .run(
              randomUUID(),
              job.requester_id,
              jobId,
              job.credit_cost,
              requester.credit_balance,
              `Refunded ${job.credit_cost} reserved credits after permanent job failure: ${reason.slice(0, 120)}`,
              nowIso,
            );
        }
      }
    });
    tx();

    const updated = this.getJobById(jobId);
    if (updated && updatedRequesterId) {
      if (updated.status === 'failed') {
        this.logError('error', 'job_permanently_failed', reason, undefined, {
          userId: updatedRequesterId,
          jobId,
        });
      }
      this.emit({type: 'job:updated', requesterId: updatedRequesterId, job: updated});
      this.emit({type: 'network:changed'});
    }
    return updated;
  }

  cancelJob(jobId: string, userId: string, isAdmin = false): JobRecord {
    const existing = this.getJobById(jobId);
    if (!existing) {
      throw new DomainError('JOB_NOT_FOUND', 'Job not found.', 404);
    }
    if (existing.requesterId !== userId && !isAdmin) {
      throw new DomainError('FORBIDDEN', 'Only the job requester or an admin can cancel this job.', 403);
    }
    if (existing.status === 'completed' || existing.status === 'failed' || existing.status === 'cancelled') {
      throw new DomainError('JOB_FINALIZED', `Job is already ${existing.status}.`, 409);
    }

    const nowIso = new Date().toISOString();
    const assignedWorkerId = existing.workerId;

    const tx = this.db.transaction(() => {
      const update = this.db
        .prepare(
          `UPDATE jobs
           SET status = 'cancelled',
               credits_refunded = 1,
               lease_expires_at = NULL,
               error_message = 'Cancelled by user',
               updated_at = ?,
               completed_at = ?
           WHERE id = ?
             AND status IN ('queued', 'assigned', 'running')
             AND credits_settled = 0
             AND credits_refunded = 0`,
        )
        .run(nowIso, nowIso, jobId);

      if (update.changes === 0) {
        throw new DomainError('JOB_FINALIZED', 'Job could not be cancelled because it already completed.', 409);
      }

      if (assignedWorkerId) {
        this.db
          .prepare(
            `UPDATE workers
             SET status = CASE WHEN status = 'busy' AND disabled = 0 THEN 'idle' ELSE status END
             WHERE id = ?`,
          )
          .run(assignedWorkerId);
      }

      this.db
        .prepare(`UPDATE users SET credit_balance = credit_balance + ? WHERE id = ?`)
        .run(existing.creditCost, existing.requesterId);

      const requester = this.db
        .prepare(`SELECT credit_balance FROM users WHERE id = ?`)
        .get(existing.requesterId) as {credit_balance: number};

      this.db
        .prepare(
          `INSERT INTO credit_transactions (id, user_id, job_id, type, amount, balance_after, description, created_at)
           VALUES (?, ?, ?, 'job_refund', ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          existing.requesterId,
          jobId,
          existing.creditCost,
          requester.credit_balance,
          `Refunded ${existing.creditCost} reserved credits for cancelled job`,
          nowIso,
        );
    });
    tx();

    const cancelled = this.getJobById(jobId)!;
    if (assignedWorkerId) {
      this.emit({type: 'job:cancelled', workerId: assignedWorkerId, jobId});
    }
    this.emit({type: 'job:updated', requesterId: cancelled.requesterId, job: cancelled});
    this.dispatchPendingJobs();
    this.emit({type: 'network:changed'});
    return cancelled;
  }

  // ==================== SWEEP & MAINTENANCE ====================

  sweepTimeouts(nowDate = new Date()): {
    expiredWorkers: number;
    expiredLeases: number;
    expiredQueued: number;
  } {
    const heartbeatCutoff = new Date(nowDate.getTime() - this.heartbeatTimeoutMs).toISOString();
    const nowIso = nowDate.toISOString();
    const queueCutoff = new Date(nowDate.getTime() - this.queueTimeoutMs).toISOString();

    const staleWorkers = this.db
      .prepare(
        `SELECT id FROM workers
         WHERE status IN ('idle', 'busy', 'paused') AND last_heartbeat_at < ?`,
      )
      .all(heartbeatCutoff) as {id: string}[];

    for (const w of staleWorkers) {
      this.handleWorkerDisconnect(w.id, 'Worker heartbeat timed out');
    }

    const expiredLeaseJobs = this.db
      .prepare(
        `SELECT id FROM jobs
         WHERE status IN ('assigned', 'running')
           AND lease_expires_at IS NOT NULL
           AND lease_expires_at < ?`,
      )
      .all(nowIso) as {id: string}[];

    for (const j of expiredLeaseJobs) {
      this.requeueOrFailJob(j.id, 'Worker job lease timed out before completion');
    }

    const staleQueued = this.db
      .prepare(
        `SELECT id FROM jobs
         WHERE status = 'queued' AND created_at < ?`,
      )
      .all(queueCutoff) as {id: string}[];

    for (const q of staleQueued) {
      // Force permanent failure & refund if queued past queueTimeoutMs
      this.db.prepare('UPDATE jobs SET retry_count = max_retries WHERE id = ?').run(q.id);
      this.requeueOrFailJob(q.id, 'No compatible community worker became available before queue timeout');
    }

    this.dispatchPendingJobs();

    return {
      expiredWorkers: staleWorkers.length,
      expiredLeases: expiredLeaseJobs.length,
      expiredQueued: staleQueued.length,
    };
  }

  // ==================== QUERIES & TELEMETRY ====================

  getJobById(jobId: string): JobRecord | null {
    const row = this.db
      .prepare(
        `SELECT j.*, req.username AS requester_username, wrk.username AS worker_username
         FROM jobs j
         JOIN users req ON req.id = j.requester_id
         LEFT JOIN users wrk ON wrk.id = j.worker_user_id
         WHERE j.id = ?`,
      )
      .get(jobId) as JobJoinedRow | undefined;
    return row ? this.mapJob(row) : null;
  }

  getJobsForUser(userId: string, limit = 50): JobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT j.*, req.username AS requester_username, wrk.username AS worker_username
         FROM jobs j
         JOIN users req ON req.id = j.requester_id
         LEFT JOIN users wrk ON wrk.id = j.worker_user_id
         WHERE j.requester_id = ? OR j.worker_user_id = ?
         ORDER BY j.created_at DESC
         LIMIT ?`,
      )
      .all(userId, userId, limit) as JobJoinedRow[];
    return rows.map((r) => this.mapJob(r));
  }

  getRecentPublicJobs(limit = 30): Omit<JobRecord, 'prompt' | 'responseText' | 'systemPrompt'>[] {
    const rows = this.db
      .prepare(
        `SELECT j.*, req.username AS requester_username, wrk.username AS worker_username
         FROM jobs j
         JOIN users req ON req.id = j.requester_id
         LEFT JOIN users wrk ON wrk.id = j.worker_user_id
         ORDER BY j.created_at DESC
         LIMIT ?`,
      )
      .all(limit) as JobJoinedRow[];
    return rows.map((r) => {
      const full = this.mapJob(r);
      return {
        id: full.id,
        clientRequestId: full.clientRequestId,
        requesterId: full.requesterId,
        requesterUsername: full.requesterUsername,
        workerId: full.workerId,
        workerUserId: full.workerUserId,
        workerUsername: full.workerUsername,
        modelId: full.modelId,
        maxTokens: full.maxTokens,
        temperature: full.temperature,
        status: full.status,
        validationStatus: full.validationStatus,
        validationNotes: full.validationNotes,
        creditCost: full.creditCost,
        workerReward: full.workerReward,
        platformFee: full.platformFee,
        retryCount: full.retryCount,
        maxRetries: full.maxRetries,
        leaseExpiresAt: full.leaseExpiresAt,
        computeDurationMs: full.computeDurationMs,
        tokensGenerated: full.tokensGenerated,
        errorMessage: full.errorMessage,
        createdAt: full.createdAt,
        updatedAt: full.updatedAt,
        completedAt: full.completedAt,
      };
    });
  }

  getWorkers(includeOffline = false): WorkerRecord[] {
    const sql = includeOffline
      ? `SELECT w.*, u.username FROM workers w JOIN users u ON u.id = w.user_id ORDER BY w.last_heartbeat_at DESC LIMIT 100`
      : `SELECT w.*, u.username FROM workers w JOIN users u ON u.id = w.user_id WHERE w.status IN ('idle', 'busy', 'paused') AND w.disabled = 0 ORDER BY w.last_heartbeat_at DESC`;
    const rows = this.db.prepare(sql).all() as WorkerJoinedRow[];
    return rows.map((r) => this.mapWorker(r));
  }

  getCreditTransactions(userId?: string, limit = 100): CreditTransaction[] {
    const sql = userId
      ? `SELECT t.*, u.username FROM credit_transactions t LEFT JOIN users u ON u.id = t.user_id WHERE t.user_id = ? ORDER BY t.created_at DESC LIMIT ?`
      : `SELECT t.*, u.username FROM credit_transactions t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC LIMIT ?`;

    const rows = (
      userId ? this.db.prepare(sql).all(userId, limit) : this.db.prepare(sql).all(limit)
    ) as {
      id: string;
      user_id: string | null;
      username: string | null;
      job_id: string | null;
      type: CreditTransaction['type'];
      amount: number;
      balance_after: number | null;
      description: string;
      created_at: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username,
      jobId: r.job_id,
      type: r.type,
      amount: r.amount,
      balanceAfter: r.balance_after,
      description: r.description,
      createdAt: r.created_at,
    }));
  }

  getUserSummary(userId: string): UserDashboardSummary {
    const user = this.getUserById(userId);
    if (!user) {
      throw new DomainError('USER_NOT_FOUND', 'User not found.', 404);
    }

    const reqCount = (
      this.db
        .prepare(`SELECT COUNT(*) AS c FROM jobs WHERE requester_id = ? AND status = 'completed'`)
        .get(userId) as {c: number}
    ).c;

    const workStats = this.db
      .prepare(
        `SELECT COUNT(*) AS c, COALESCE(SUM(compute_duration_ms), 0) AS ms
         FROM jobs WHERE worker_user_id = ? AND status = 'completed'`,
      )
      .get(userId) as {c: number; ms: number};

    const earned = (
      this.db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) AS total FROM credit_transactions WHERE user_id = ? AND type = 'worker_reward'`,
        )
        .get(userId) as {total: number}
    ).total;

    const spentRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN type = 'job_reserve' THEN -amount WHEN type = 'job_refund' THEN -amount ELSE 0 END), 0) AS net_spent
         FROM credit_transactions WHERE user_id = ?`,
      )
      .get(userId) as {net_spent: number};

    const activeWorkers = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM workers WHERE user_id = ? AND status IN ('idle', 'busy', 'paused') AND disabled = 0`,
        )
        .get(userId) as {c: number}
    ).c;

    return {
      user,
      completedRequestedJobs: reqCount,
      completedWorkedJobs: workStats.c,
      contributedComputeMs: workStats.ms,
      creditsEarned: earned,
      creditsSpent: Math.max(0, spentRow.net_spent),
      activeUserWorkers: activeWorkers,
    };
  }

  getNetworkMetrics(): NetworkMetrics {
    const workerCounts = this.db
      .prepare(
        `SELECT
          SUM(CASE WHEN status = 'idle' AND disabled = 0 THEN 1 ELSE 0 END) AS idle_c,
          SUM(CASE WHEN status = 'busy' AND disabled = 0 THEN 1 ELSE 0 END) AS busy_c,
          SUM(CASE WHEN status = 'paused' AND disabled = 0 THEN 1 ELSE 0 END) AS paused_c
         FROM workers`,
      )
      .get() as {idle_c: number | null; busy_c: number | null; paused_c: number | null};

    const jobCounts = this.db
      .prepare(
        `SELECT
          SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued_c,
          SUM(CASE WHEN status IN ('assigned', 'running') THEN 1 ELSE 0 END) AS active_c,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_c,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_c,
          COALESCE(SUM(CASE WHEN status = 'completed' THEN compute_duration_ms ELSE 0 END), 0) AS compute_ms
         FROM jobs`,
      )
      .get() as {
      queued_c: number | null;
      active_c: number | null;
      completed_c: number | null;
      failed_c: number | null;
      compute_ms: number;
    };

    const txTotals = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN type = 'platform_fee' THEN amount ELSE 0 END), 0) AS fees,
          COALESCE(SUM(CASE WHEN type = 'signup_bonus' THEN amount ELSE 0 END), 0) AS issued,
          COALESCE(SUM(CASE WHEN type = 'worker_reward' THEN amount ELSE 0 END), 0) AS rewards
         FROM credit_transactions`,
      )
      .get() as {fees: number; issued: number; rewards: number};

    const usersCount = (this.db.prepare('SELECT COUNT(*) AS c FROM users').get() as {c: number}).c;
    const modelsCount = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM models WHERE supported = 1 AND enabled = 1')
        .get() as {c: number}
    ).c;

    // Build 12 real time-buckets (last 12 hours) from actual completed/failed jobs
    const now = Date.now();
    const bucketMs = 60 * 60 * 1000;
    const series: ThroughputPoint[] = [];
    const recentRows = this.db
      .prepare(
        `SELECT status, compute_duration_ms, updated_at
         FROM jobs
         WHERE status IN ('completed', 'failed') AND updated_at >= ?`,
      )
      .all(new Date(now - 12 * bucketMs).toISOString()) as {
      status: string;
      compute_duration_ms: number | null;
      updated_at: string;
    }[];

    for (let i = 11; i >= 0; i--) {
      const start = now - (i + 1) * bucketMs;
      const end = now - i * bucketMs;
      const labelDate = new Date(end);
      const label = `${String(labelDate.getUTCHours()).padStart(2, '0')}:00`;
      const inBucket = recentRows.filter((r) => {
        const ts = Date.parse(r.updated_at);
        return ts >= start && ts < end;
      });
      const completed = inBucket.filter((r) => r.status === 'completed');
      const failed = inBucket.filter((r) => r.status === 'failed');
      const avgMs =
        completed.length > 0
          ? Math.round(
              completed.reduce((acc, r) => acc + (r.compute_duration_ms ?? 0), 0) /
                completed.length,
            )
          : 0;
      series.push({
        bucketLabel: label,
        completedJobs: completed.length,
        failedJobs: failed.length,
        avgComputeMs: avgMs,
      });
    }

    const availableWorkers = workerCounts.idle_c ?? 0;
    const busyWorkers = workerCounts.busy_c ?? 0;
    const pausedWorkers = workerCounts.paused_c ?? 0;

    return {
      availableWorkers,
      busyWorkers,
      pausedWorkers,
      totalOnlineWorkers: availableWorkers + busyWorkers + pausedWorkers,
      queuedJobs: jobCounts.queued_c ?? 0,
      activeJobs: jobCounts.active_c ?? 0,
      completedJobs: jobCounts.completed_c ?? 0,
      failedJobs: jobCounts.failed_c ?? 0,
      totalComputeMs: jobCounts.compute_ms ?? 0,
      totalPlatformFees: txTotals.fees,
      totalCreditsIssued: txTotals.issued,
      totalWorkerRewardsPaid: txTotals.rewards,
      registeredUsers: usersCount,
      availableModelsCount: modelsCount,
      throughputSeries: series,
    };
  }

  // ==================== ADMIN QUERIES ====================

  getAllUsers(): UserPublic[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 200').all() as
      UserRow[];
    return rows.map((r) => this.mapUser(r));
  }

  getErrorLogs(limit = 100): ErrorLogRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM error_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as {
      id: string;
      level: 'warn' | 'error';
      category: string;
      message: string;
      context_json: string | null;
      user_id: string | null;
      worker_id: string | null;
      job_id: string | null;
      created_at: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      level: r.level,
      category: r.category,
      message: r.message,
      contextJson: r.context_json,
      userId: r.user_id,
      workerId: r.worker_id,
      jobId: r.job_id,
      createdAt: r.created_at,
    }));
  }

  getAllJobsAdmin(limit = 100): JobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT j.*, req.username AS requester_username, wrk.username AS worker_username
         FROM jobs j
         JOIN users req ON req.id = j.requester_id
         LEFT JOIN users wrk ON wrk.id = j.worker_user_id
         ORDER BY j.created_at DESC
         LIMIT ?`,
      )
      .all(limit) as JobJoinedRow[];
    return rows.map((r) => this.mapJob(r));
  }
}
