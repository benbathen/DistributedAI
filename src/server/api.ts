import express, {type NextFunction, type Request, type Response} from 'express';
import type {WebSocket} from 'ws';
import {z} from 'zod';
import {signSessionToken, verifySessionToken} from './auth';
import {getDatabase} from './db';
import {createRateLimiter} from './rate-limit';
import {ComputeShareScheduler, DomainError, type SchedulerEvent} from './scheduler';

interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    username: string;
    role: 'user' | 'admin';
  };
}

interface WsClientRecord {
  socket: WebSocket;
  userId: string;
  role: 'user' | 'admin';
  workerId: string | null;
}

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(32, 'Username must be 32 characters or fewer')
    .regex(/^[a-zA-Z0-9_-]+$/, 'Username may only contain letters, numbers, underscores, and hyphens'),
  email: z.string().trim().email('Please provide a valid email address').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or username is required').max(120),
  password: z.string().min(1, 'Password is required').max(128),
});

const claimAdminSchema = z.object({
  passcode: z.string().max(128).optional(),
});

const registerWorkerSchema = z.object({
  modelId: z.string().trim().min(1).max(120),
  gpu: z.object({
    vendor: z.string().max(120).default('Unknown'),
    architecture: z.string().max(120).default('Unknown'),
    description: z.string().max(200).default('WebGPU Adapter'),
    shaderF16: z.boolean().default(false),
    maxBufferMb: z.number().finite().min(0).max(1_000_000).default(0),
    deviceMemoryGb: z.number().finite().min(0).max(1024).nullable().default(null),
  }),
});

const workerStateSchema = z.object({
  action: z.enum(['start', 'pause', 'stop']),
});

const submitJobSchema = z.object({
  clientRequestId: z.string().trim().min(8).max(100),
  modelId: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1, 'Prompt cannot be empty').max(6000, 'Prompt max length is 6,000 characters'),
  systemPrompt: z.string().trim().max(1000).optional(),
  maxTokens: z.number().int().min(16).max(1024).optional(),
  temperature: z.number().min(0).max(1.5).optional(),
});

const submitResultSchema = z.object({
  workerId: z.string().trim().min(1).max(100),
  responseText: z.string().min(1).max(32000),
  computeDurationMs: z.number().finite().min(1).max(600000),
  tokensGenerated: z.number().int().min(0).max(4096).optional(),
});

const failJobSchema = z.object({
  workerId: z.string().trim().min(1).max(100),
  errorMessage: z.string().trim().min(1).max(500),
});

const toggleFlagSchema = z.object({
  enabled: z.boolean().optional(),
  disabled: z.boolean().optional(),
  reason: z.string().trim().max(240).optional(),
});

export interface BackendRuntime {
  router: express.Router;
  scheduler: ComputeShareScheduler;
  handleWebSocketConnection: (socket: WebSocket, reqUrl: string) => void;
  shutdown: () => void;
}

export function createBackendRuntime(): BackendRuntime {
  const wsClients = new Set<WsClientRecord>();

  const sendWs = (socket: WebSocket, payload: unknown): void => {
    if (socket.readyState === 1) {
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // Ignore closed socket
      }
    }
  };

  const broadcastEvent = (event: SchedulerEvent): void => {
    for (const client of wsClients) {
      if (event.type === 'job:assigned' && client.workerId === event.workerId) {
        sendWs(client.socket, event);
      } else if (event.type === 'job:cancelled' && client.workerId === event.workerId) {
        sendWs(client.socket, event);
      } else if (event.type === 'worker:disabled' && client.workerId === event.workerId) {
        sendWs(client.socket, event);
      } else if (
        event.type === 'job:updated' &&
        (client.userId === event.requesterId ||
          client.userId === event.workerUserId ||
          client.role === 'admin')
      ) {
        sendWs(client.socket, event);
      } else if (event.type === 'network:changed') {
        sendWs(client.socket, {type: 'network:changed'});
      }
    }
  };

  const db = getDatabase();
  const scheduler = new ComputeShareScheduler(db, {
    onEvent: broadcastEvent,
  });

  // Periodic scheduler sweep for stale worker heartbeats and expired leases
  const sweepTimer = setInterval(() => {
    try {
      scheduler.sweepTimeouts();
    } catch {
      // Never crash sweep interval
    }
  }, 3000);
  sweepTimer.unref?.();

  const router = express.Router();
  router.use(express.json({limit: '128kb'}));

  const authRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'auth',
  });

  const jobSubmitLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'job_submit',
  });

  const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({error: 'UNAUTHORIZED', message: 'Missing Bearer authentication token.'});
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({error: 'UNAUTHORIZED', message: 'Invalid or expired session token.'});
      return;
    }
    const user = scheduler.getUserById(payload.sub);
    if (!user || user.disabled) {
      res.status(401).json({error: 'UNAUTHORIZED', message: 'Account is disabled or unavailable.'});
      return;
    }
    req.authUser = {id: user.id, username: user.username, role: user.role};
    next();
  };

  const requireAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser || req.authUser.role !== 'admin') {
      res.status(403).json({error: 'FORBIDDEN', message: 'Administrator privileges required.'});
      return;
    }
    next();
  };

  const handleError = (res: Response, err: unknown): void => {
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({error: err.code, message: err.message});
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: err.issues.map((i) => i.message).join('; '),
      });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Internal server error';
    scheduler.logError('error', 'api_unhandled', msg);
    res.status(500).json({error: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.'});
  };

  // ==================== PUBLIC / AUTH ROUTES ====================

  router.get('/health', (_req, res) => {
    res.json({ok: true, timestamp: new Date().toISOString()});
  });

  router.get('/auth/bootstrap-status', (_req, res) => {
    res.json({
      hasAdmin: scheduler.hasAnyAdmin(),
      requiresEnvPasscode: Boolean(process.env['ADMIN_PASSCODE']?.trim()),
    });
  });

  router.post('/auth/register', authRateLimiter, (req, res) => {
    try {
      const body = registerSchema.parse(req.body);
      const user = scheduler.registerUser(body.username, body.email, body.password);
      const token = signSessionToken(user.id, user.username, user.role);
      res.status(201).json({token, user});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/auth/login', authRateLimiter, (req, res) => {
    try {
      const body = loginSchema.parse(req.body);
      const user = scheduler.authenticateUser(body.identifier, body.password);
      const token = signSessionToken(user.id, user.username, user.role);
      res.json({token, user});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const summary = scheduler.getUserSummary(req.authUser!.id);
      res.json(summary);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/auth/claim-admin', requireAuth, authRateLimiter, (req: AuthenticatedRequest, res) => {
    try {
      const body = claimAdminSchema.parse(req.body ?? {});
      const user = scheduler.claimAdminAccess(req.authUser!.id, body.passcode);
      const token = signSessionToken(user.id, user.username, user.role);
      res.json({token, user});
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==================== NETWORK & MODELS ====================

  router.get('/models', (_req, res) => {
    try {
      res.json({models: scheduler.getModels()});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/network/overview', (_req, res) => {
    try {
      res.json({
        metrics: scheduler.getNetworkMetrics(),
        workers: scheduler.getWorkers(false),
        recentJobs: scheduler.getRecentPublicJobs(25),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==================== WORKER ROUTES ====================

  router.post('/workers/register', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const body = registerWorkerSchema.parse(req.body);
      const worker = scheduler.registerWorker(req.authUser!.id, body.modelId, body.gpu);
      const assignedJob = scheduler.getActiveJobForWorker(worker.id);
      res.status(201).json({worker, assignedJob});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/workers/:workerId/heartbeat', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const workerId = String(req.params['workerId'] ?? '');
      const result = scheduler.heartbeatWorker(workerId, req.authUser!.id);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/workers/:workerId/state', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const workerId = String(req.params['workerId'] ?? '');
      const body = workerStateSchema.parse(req.body);
      const worker = scheduler.setWorkerControlState(workerId, req.authUser!.id, body.action);
      res.json({worker});
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==================== JOB ROUTES ====================

  router.get('/jobs', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const jobs = scheduler.getJobsForUser(req.authUser!.id, 60);
      res.json({jobs});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/jobs', requireAuth, jobSubmitLimiter, (req: AuthenticatedRequest, res) => {
    try {
      const body = submitJobSchema.parse(req.body);
      const result = scheduler.submitJob(req.authUser!.id, body);
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/jobs/:jobId', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const jobId = String(req.params['jobId'] ?? '');
      const job = scheduler.getJobById(jobId);
      if (!job) {
        res.status(404).json({error: 'JOB_NOT_FOUND', message: 'Job not found.'});
        return;
      }
      if (
        job.requesterId !== req.authUser!.id &&
        job.workerUserId !== req.authUser!.id &&
        req.authUser!.role !== 'admin'
      ) {
        res.status(403).json({error: 'FORBIDDEN', message: 'Access denied for this job.'});
        return;
      }
      res.json({job});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/jobs/:jobId/start', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const jobId = String(req.params['jobId'] ?? '');
      const workerId = z.string().min(1).max(100).parse(req.body?.workerId);
      const job = scheduler.markJobRunning(workerId, req.authUser!.id, jobId);
      res.json({job});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/jobs/:jobId/result', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const jobId = String(req.params['jobId'] ?? '');
      const body = submitResultSchema.parse(req.body);
      const job = scheduler.submitJobResult(body.workerId, req.authUser!.id, jobId, {
        responseText: body.responseText,
        computeDurationMs: body.computeDurationMs,
        tokensGenerated: body.tokensGenerated,
      });
      res.json({job});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/jobs/:jobId/fail', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const jobId = String(req.params['jobId'] ?? '');
      const body = failJobSchema.parse(req.body);
      const job = scheduler.reportJobFailure(body.workerId, req.authUser!.id, jobId, body.errorMessage);
      res.json({job});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/jobs/:jobId/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const jobId = String(req.params['jobId'] ?? '');
      const job = scheduler.cancelJob(
        jobId,
        req.authUser!.id,
        req.authUser!.role === 'admin',
      );
      res.json({job});
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==================== CREDITS ROUTES ====================

  router.get('/credits/transactions', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const transactions = scheduler.getCreditTransactions(req.authUser!.id, 100);
      const summary = scheduler.getUserSummary(req.authUser!.id);
      res.json({transactions, summary});
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==================== ADMIN ROUTES ====================

  router.get('/admin/dashboard', requireAuth, requireAdmin, (_req, res) => {
    try {
      res.json({
        metrics: scheduler.getNetworkMetrics(),
        users: scheduler.getAllUsers(),
        workers: scheduler.getWorkers(true),
        models: scheduler.getModels(),
        jobs: scheduler.getAllJobsAdmin(100),
        transactions: scheduler.getCreditTransactions(undefined, 150),
        errorLogs: scheduler.getErrorLogs(100),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/admin/workers/:workerId/disable', requireAuth, requireAdmin, (req, res) => {
    try {
      const workerId = String(req.params['workerId'] ?? '');
      const body = toggleFlagSchema.parse(req.body ?? {});
      const disabled = body.disabled ?? true;
      const worker = scheduler.setWorkerDisabledByAdmin(workerId, disabled, body.reason);
      res.json({worker});
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/admin/models/:modelId/toggle', requireAuth, requireAdmin, (req, res) => {
    try {
      const modelId = String(req.params['modelId'] ?? '');
      const body = toggleFlagSchema.parse(req.body ?? {});
      const enabled = body.enabled ?? false;
      const model = scheduler.setModelEnabled(modelId, enabled, body.reason);
      res.json({model});
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==================== WEBSOCKET HANDLER ====================

  const handleWebSocketConnection = (socket: WebSocket, reqUrl: string): void => {
    const parsedUrl = new URL(reqUrl, 'http://localhost');
    const token = parsedUrl.searchParams.get('token')?.trim() ?? '';
    const workerId = parsedUrl.searchParams.get('workerId')?.trim() || null;

    const payload = verifySessionToken(token);
    if (!payload) {
      socket.close(4001, 'Unauthorized');
      return;
    }

    const user = scheduler.getUserById(payload.sub);
    if (!user || user.disabled) {
      socket.close(4003, 'Account unavailable');
      return;
    }

    // Verify worker ownership if attaching a workerId
    let verifiedWorkerId: string | null = null;
    if (workerId) {
      const w = scheduler.getWorkerById(workerId);
      if (w && w.userId === user.id && !w.disabled) {
        verifiedWorkerId = w.id;
      }
    }

    const client: WsClientRecord = {
      socket,
      userId: user.id,
      role: user.role,
      workerId: verifiedWorkerId,
    };
    wsClients.add(client);

    sendWs(socket, {
      type: 'ws:connected',
      userId: user.id,
      workerId: verifiedWorkerId,
    });

    // If worker already has an assigned job, push immediately
    if (verifiedWorkerId) {
      const pending = scheduler.getActiveJobForWorker(verifiedWorkerId);
      if (pending) {
        sendWs(socket, {type: 'job:assigned', workerId: verifiedWorkerId, job: pending});
      }
    }

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {type?: string; workerId?: string};
        if (msg.type === 'worker:attach' && typeof msg.workerId === 'string') {
          const w = scheduler.getWorkerById(msg.workerId);
          if (w && w.userId === user.id && !w.disabled) {
            client.workerId = w.id;
            const pending = scheduler.getActiveJobForWorker(w.id);
            if (pending) {
              sendWs(socket, {type: 'job:assigned', workerId: w.id, job: pending});
            }
          }
        } else if (msg.type === 'worker:detach') {
          client.workerId = null;
        } else if (msg.type === 'ping') {
          sendWs(socket, {type: 'pong'});
        }
      } catch {
        // Ignore malformed messages
      }
    });

    socket.on('close', () => {
      wsClients.delete(client);
      if (client.workerId) {
        scheduler.handleWorkerDisconnect(client.workerId, 'Worker WebSocket connection closed');
      }
    });
  };

  return {
    router,
    scheduler,
    handleWebSocketConnection,
    shutdown: () => {
      clearInterval(sweepTimer);
      for (const client of wsClients) {
        client.socket.close();
      }
      wsClients.clear();
    },
  };
}
