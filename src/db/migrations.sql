CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  base_backoff INTEGER NOT NULL DEFAULT 2, 
  run_after INTEGER NOT NULL DEFAULT 0,   
  locked_by TEXT DEFAULT NULL,            
  locked_at INTEGER DEFAULT NULL,         
  idempotency_key TEXT DEFAULT NULL,
  last_error TEXT DEFAULT NULL,
  output TEXT DEFAULT NULL,               
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_state_runafter ON jobs(state, run_after);
CREATE INDEX IF NOT EXISTS idx_jobs_locked_at ON jobs(locked_at);
CREATE UNIQUE INDEX IF NOT EXISTS ux_jobs_idempotency_key ON jobs(idempotency_key);

CREATE TABLE IF NOT EXISTS dead_letter (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  command TEXT,
  attempts INTEGER,
  last_error TEXT,
  payload TEXT,
  moved_at INTEGER NOT NULL
);
