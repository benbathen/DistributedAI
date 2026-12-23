import {beforeEach, describe, expect, it} from 'vitest';
import {createDatabase} from './db';
import {ComputeShareScheduler, DomainError} from './scheduler';

const MODEL_05B = 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC';
const SAMPLE_GPU = {
  vendor: 'nvidia',
  architecture: 'ada',
  description: 'NVIDIA GeForce RTX 4070',
  shaderF16: true,
  maxBufferMb: 4096,
  deviceMemoryGb: 16,
};

describe('ComputeShareScheduler — Distributed Jobs & Credit Economy', () => {
  let scheduler: ComputeShareScheduler;
  let db: ReturnType<typeof createDatabase>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    scheduler = new ComputeShareScheduler(db, {
      heartbeatTimeoutMs: 15_000,
      leaseDurationMs: 60_000,
      queueTimeoutMs: 300_000,
      maxRetries: 2,
    });
  });

  it('grants 100 demonstration credits on signup and settles -10 / +8 / +2 fee across two users', () => {
    const userA = scheduler.registerUser('worker_alice', 'alice@example.com', 'Password123!');
    const userB = scheduler.registerUser('requester_bob', 'bob@example.com', 'Password123!');

    expect(userA.creditBalance).toBe(100);
    expect(userB.creditBalance).toBe(100);

    // User A starts worker with verified Qwen 0.5B model
    const workerA = scheduler.registerWorker(userA.id, MODEL_05B, SAMPLE_GPU);
    expect(workerA.status).toBe('idle');

    // User B submits a distributed AI request
    const {job, duplicate} = scheduler.submitJob(userB.id, {
      clientRequestId: 'req-uuid-0001',
      modelId: MODEL_05B,
      prompt: 'Explain WebGPU compute shaders in two sentences.',
      maxTokens: 128,
    });

    expect(duplicate).toBe(false);
    expect(job.status).toBe('assigned');
    expect(job.workerId).toBe(workerA.id);
    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(90);

    // Worker A marks running and submits real inference output
    scheduler.markJobRunning(workerA.id, userA.id, job.id);
    const settled = scheduler.submitJobResult(workerA.id, userA.id, job.id, {
      responseText:
        'WebGPU compute shaders run general-purpose parallel workloads directly on the GPU inside modern web browsers. They enable client-side neural network inference without sending data to a remote cloud.',
      computeDurationMs: 1420,
      tokensGenerated: 34,
    });

    expect(settled.status).toBe('completed');
    expect(settled.validationStatus).toBe('basic_passed');
    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(90);
    expect(scheduler.getUserById(userA.id)?.creditBalance).toBe(108);

    const metrics = scheduler.getNetworkMetrics();
    expect(metrics.completedJobs).toBe(1);
    expect(metrics.totalPlatformFees).toBe(2);
    expect(metrics.totalWorkerRewardsPaid).toBe(8);

    // Duplicate result submission must fail and never double-reward
    expect(() =>
      scheduler.submitJobResult(workerA.id, userA.id, job.id, {
        responseText: 'Duplicate attempt',
        computeDurationMs: 100,
      }),
    ).toThrow(DomainError);
    expect(scheduler.getUserById(userA.id)?.creditBalance).toBe(108);
  });

  it('prevents users from earning credits by processing their own requests', () => {
    const userA = scheduler.registerUser('self_worker', 'self@example.com', 'Password123!');
    scheduler.registerWorker(userA.id, MODEL_05B, SAMPLE_GPU);

    const {job} = scheduler.submitJob(userA.id, {
      clientRequestId: 'self-req-0001',
      modelId: MODEL_05B,
      prompt: 'Should remain queued and never assign to own worker',
    });

    expect(job.status).toBe('queued');
    expect(job.workerId).toBeNull();
  });

  it('protects against duplicate job submissions using clientRequestId idempotency', () => {
    const userB = scheduler.registerUser('bob_idem', 'bob2@example.com', 'Password123!');

    const first = scheduler.submitJob(userB.id, {
      clientRequestId: 'idem-key-9999',
      modelId: MODEL_05B,
      prompt: 'Hello world',
    });
    const second = scheduler.submitJob(userB.id, {
      clientRequestId: 'idem-key-9999',
      modelId: MODEL_05B,
      prompt: 'Hello world',
    });

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.job.id).toBe(first.job.id);
    // Only charged 10 credits once
    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(90);
  });

  it('rejects requests when credits are insufficient and prevents negative balances', () => {
    const userB = scheduler.registerUser('bob_low', 'bob_low@example.com', 'Password123!');
    // Submit 10 jobs to exhaust all 100 demonstration credits
    for (let i = 0; i < 10; i++) {
      scheduler.submitJob(userB.id, {
        clientRequestId: `exhaust-req-${i}-0000`,
        modelId: MODEL_05B,
        prompt: `Prompt #${i}`,
      });
    }
    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(0);

    expect(() =>
      scheduler.submitJob(userB.id, {
        clientRequestId: 'exhaust-req-overflow-11',
        modelId: MODEL_05B,
        prompt: 'Should fail with insufficient credits',
      }),
    ).toThrow(/Insufficient credits/i);

    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(0);
  });

  it('reassigns unfinished jobs when a worker disconnects mid-execution', () => {
    const userA = scheduler.registerUser('worker_one', 'w1@example.com', 'Password123!');
    const userC = scheduler.registerUser('worker_two', 'w2@example.com', 'Password123!');
    const userB = scheduler.registerUser('requester_d', 'req@example.com', 'Password123!');

    const workerA = scheduler.registerWorker(userA.id, MODEL_05B, SAMPLE_GPU);
    const {job} = scheduler.submitJob(userB.id, {
      clientRequestId: 'disconnect-req-0001',
      modelId: MODEL_05B,
      prompt: 'Test disconnect reassignment',
    });
    expect(job.workerId).toBe(workerA.id);

    // Worker C joins, then Worker A disconnects
    const workerC = scheduler.registerWorker(userC.id, MODEL_05B, SAMPLE_GPU);
    scheduler.handleWorkerDisconnect(workerA.id, 'Socket dropped');

    const reassigned = scheduler.getJobById(job.id)!;
    expect(reassigned.status).toBe('assigned');
    expect(reassigned.workerId).toBe(workerC.id);
    expect(reassigned.retryCount).toBe(1);

    // Worker C completes the job
    scheduler.submitJobResult(workerC.id, userC.id, job.id, {
      responseText: 'Completed by backup worker C after disconnect.',
      computeDurationMs: 850,
    });

    expect(scheduler.getUserById(userC.id)?.creditBalance).toBe(108);
    expect(scheduler.getUserById(userA.id)?.creditBalance).toBe(100);
    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(90);
  });

  it('refunds reserved credits when inference permanently fails after max retries', () => {
    const userA = scheduler.registerUser('flaky_worker', 'flaky@example.com', 'Password123!');
    const userB = scheduler.registerUser('patient_user', 'patient@example.com', 'Password123!');

    const workerA = scheduler.registerWorker(userA.id, MODEL_05B, SAMPLE_GPU);
    const {job} = scheduler.submitJob(userB.id, {
      clientRequestId: 'fail-req-0001',
      modelId: MODEL_05B,
      prompt: 'Trigger WebGPU OOM failure',
    });
    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(90);

    // First failure -> requeued and immediately reassigned (maxRetries = 2)
    scheduler.reportJobFailure(workerA.id, userA.id, job.id, 'WebGPU device lost');
    const afterFirstFail = scheduler.getJobById(job.id)!;
    expect(afterFirstFail.retryCount).toBe(1);
    expect(afterFirstFail.status).toBe('assigned');

    // Second failure -> hits maxRetries (2), permanently fails & refunds 10 credits
    scheduler.reportJobFailure(workerA.id, userA.id, job.id, 'WebGPU out of memory');
    const finalJob = scheduler.getJobById(job.id)!;
    expect(finalJob.status).toBe('failed');
    expect(scheduler.getUserById(userB.id)?.creditBalance).toBe(100);
    expect(scheduler.getUserById(userA.id)?.creditBalance).toBe(100);
  });

  it('enforces first-run admin bootstrap lock and admin disable controls for workers and models', () => {
    const adminCandidate = scheduler.registerUser('admin_one', 'a1@example.com', 'Password123!');
    const secondUser = scheduler.registerUser('user_two', 'u2@example.com', 'Password123!');

    expect(scheduler.hasAnyAdmin()).toBe(false);
    const promoted = scheduler.claimAdminAccess(adminCandidate.id);
    expect(promoted.role).toBe('admin');
    expect(scheduler.hasAnyAdmin()).toBe(true);

    // Second user cannot claim admin once claimed
    expect(() => scheduler.claimAdminAccess(secondUser.id)).toThrow(/already been claimed/i);

    // Admin disables a worker and a model
    const worker = scheduler.registerWorker(secondUser.id, MODEL_05B, SAMPLE_GPU);
    const disabledWorker = scheduler.setWorkerDisabledByAdmin(worker.id, true, 'Invalid outputs');
    expect(disabledWorker.disabled).toBe(true);
    expect(disabledWorker.status).toBe('disabled');

    scheduler.setModelEnabled(MODEL_05B, false, 'Maintenance');
    expect(() =>
      scheduler.submitJob(secondUser.id, {
        clientRequestId: 'blocked-model-req-1',
        modelId: MODEL_05B,
        prompt: 'Blocked by model toggle',
      }),
    ).toThrow(/disabled by an administrator/i);
  });
});
