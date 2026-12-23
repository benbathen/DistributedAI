import Database from 'better-sqlite3';
import {mkdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {INITIAL_MODEL_CATALOG} from '../shared/models';

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  credit_balance INTEGER NOT NULL DEFAULT 100 CHECK (credit_balance >= 0),
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  family TEXT NOT NULL,
  modality TEXT NOT NULL CHECK (modality IN ('text', 'audio', 'image')),
  vram_required_mb REAL NOT NULL,
  license TEXT NOT NULL,
  supported INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  disabled_reason TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL REFERENCES models(id),
  status TEXT NOT NULL CHECK (status IN ('idle', 'busy', 'paused', 'offline', 'disabled')),
  gpu_vendor TEXT NOT NULL DEFAULT 'Unknown',
  gpu_architecture TEXT NOT NULL DEFAULT 'Unknown',
  gpu_description TEXT NOT NULL DEFAULT 'Unknown',
  shader_f16 INTEGER NOT NULL DEFAULT 0,
  max_buffer_mb INTEGER NOT NULL DEFAULT 0,
  device_memory_gb REAL,
  completed_jobs INTEGER NOT NULL DEFAULT 0,
  failed_jobs INTEGER NOT NULL DEFAULT 0,
  total_compute_ms INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  disabled_reason TEXT,
  last_heartbeat_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  client_request_id TEXT NOT NULL,
  requester_id TEXT NOT NULL REFERENCES users(id),
  worker_id TEXT REFERENCES workers(id),
  worker_user_id TEXT REFERENCES users(id),
  model_id TEXT NOT NULL REFERENCES models(id),
  prompt TEXT NOT NULL,
  system_prompt TEXT,
  max_tokens INTEGER NOT NULL DEFAULT 512,
  temperature REAL NOT NULL DEFAULT 0.7,
  status TEXT NOT NULL CHECK (status IN ('queued', 'assigned', 'running', 'completed', 'failed', 'cancelled')),
  response_text TEXT,
  validation_status TEXT NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending', 'basic_passed', 'rejected')),
  validation_notes TEXT,
  credit_cost INTEGER NOT NULL DEFAULT 10,
  worker_reward INTEGER NOT NULL DEFAULT 8,
  platform_fee INTEGER NOT NULL DEFAULT 2,
  credits_settled INTEGER NOT NULL DEFAULT 0,
  credits_refunded INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  lease_expires_at TEXT,
  compute_duration_ms INTEGER,
  tokens_generated INTEGER,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (requester_id, client_request_id)
);

CREATE TABLE IF NOT EXISTS credit_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  job_id TEXT REFERENCES jobs(id),
  type TEXT NOT NULL CHECK (type IN ('signup_bonus', 'job_reserve', 'worker_reward', 'platform_fee', 'job_refund', 'admin_adjustment')),
  amount INTEGER NOT NULL,
  balance_after INTEGER,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS error_logs (
  id TEXT PRIMARY KEY,
  level TEXT NOT NULL CHECK (level IN ('warn', 'error')),
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  context_json TEXT,
  user_id TEXT,
  worker_id TEXT,
  job_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workers_matching ON workers (status, model_id, disabled, last_heartbeat_at);
CREATE INDEX IF NOT EXISTS idx_workers_user ON workers (user_id);
CREATE INDEX IF NOT EXISTS idx_jobs_queue ON jobs (status, model_id, created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_requester ON jobs (requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_worker ON jobs (worker_id, status);
CREATE INDEX IF NOT EXISTS idx_jobs_lease ON jobs (status, lease_expires_at);
CREATE INDEX IF NOT EXISTS idx_credit_tx_user ON credit_transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_credit_tx_type ON credit_transactions (type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_logs_created ON error_logs (created_at DESC);
`;

export function createDatabase(dbPath?: string): Database.Database {
  const targetPath = dbPath ?? process.env['DATABASE_PATH'] ?? './data/computeshare.db';
  if (targetPath !== ':memory:') {
    const absPath = resolve(targetPath);
    mkdirSync(dirname(absPath), {recursive: true});
  }

  const db = new Database(targetPath);
  db.pragma('foreign_keys = ON');
  if (targetPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA_SQL);

  seedSupportedModels(db);
  return db;
}

function seedSupportedModels(db: Database.Database): void {
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO models (id, name, family, modality, vram_required_mb, license, supported, enabled, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      family = excluded.family,
      modality = excluded.modality,
      vram_required_mb = excluded.vram_required_mb,
      license = excluded.license,
      supported = excluded.supported
  `);

  const tx = db.transaction(() => {
    for (const model of INITIAL_MODEL_CATALOG) {
      upsert.run(
        model.id,
        model.name,
        model.family,
        model.modality,
        model.vramRequiredMb,
        model.license,
        model.supported ? 1 : 0,
        model.supported && model.enabled ? 1 : 0,
        now,
      );
    }
  });
  tx();
}

let sharedDb: Database.Database | null = null;

export function getDatabase(): Database.Database {
  if (!sharedDb) {
    sharedDb = createDatabase();
  }
  return sharedDb;
}
