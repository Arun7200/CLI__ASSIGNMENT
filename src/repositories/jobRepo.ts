import { v4 as uuidv4 } from "uuid";
import { Database } from "better-sqlite3";
import config from "../config";

export interface Job {
  id: string;
  command: string;
  state: "pending" | "processing" | "completed" | "dead";
  max_retries: number;
  attempts: number;
  base_backoff: number;
  run_after: number; 
  locked_by?: string | null;
  locked_at?: number | null;
  idempotency_key?: string | null;
  last_error?: string | null;
  output?: string | null;
  created_at: string;
  updated_at: string;
}

export class JobRepository {
  private db: Database;

  constructor(db: Database) {
    this.db = db;
  }
  enqueue(command: string, opts?: { maxRetries?: number; baseBackoff?: number; idempotencyKey?: string }) {
    const id = uuidv4();
    const nowISO = new Date().toISOString();
    const runAfter = Math.floor(Date.now() / 1000);
    const maxRetries = opts?.maxRetries ?? config.JOB_MAX_ATTEMPTS;
    const baseBackoff = opts?.baseBackoff ?? config.JOB_BASE_BACKOFF_SECONDS;
    const idempotencyKey = opts?.idempotencyKey ?? null;

    try {
      this.db
        .prepare(
          `INSERT INTO jobs (id, command, state, attempts, max_retries, base_backoff, run_after, idempotency_key, created_at, updated_at)
           VALUES (@id, @command, 'pending', 0, @maxRetries, @baseBackoff, @runAfter, @idempotencyKey, @created, @updated)`
        )
        .run({ id, command, maxRetries, baseBackoff, runAfter, idempotencyKey, created: nowISO, updated: nowISO });

      return id;
    } catch (err: any) {
      const msg = String(err?.message || err);
      if (msg.includes("UNIQUE") && idempotencyKey) {
    const existing = this.db.prepare(`SELECT id FROM jobs WHERE idempotency_key = ? LIMIT 1`).get(idempotencyKey) as { id?: string } | undefined;
    if (existing && existing.id) return existing.id;
      }
      throw err;
    }
  }

  list(state?: string): Job[] {
    if (state) return this.db.prepare("SELECT * FROM jobs WHERE state = ? ORDER BY created_at DESC").all(state) as Job[];
    return this.db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all() as Job[];
  }

  recoverStaleLocks() {
    const threshold = Math.floor(Date.now() / 1000) - config.JOB_LOCK_STALE_SECONDS;
    this.db
      .prepare(
        `UPDATE jobs SET state = 'pending', locked_by = NULL, locked_at = NULL, updated_at = datetime('now')
         WHERE state = 'processing' AND locked_at IS NOT NULL AND locked_at < @threshold`
      )
      .run({ threshold });
  }

  
  claimOne(workerId: string): Job | undefined {
    const nowEpoch = Math.floor(Date.now() / 1000);
    const nowISO = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.recoverStaleLocks();

      const row = this.db
        .prepare(
          `SELECT id FROM jobs WHERE state = 'pending' AND run_after <= @nowEpoch ORDER BY run_after ASC, created_at ASC LIMIT 1`
        )
        .get({ nowEpoch }) as { id: string } | undefined;

      if (!row) return undefined;

      const res = this.db
        .prepare(`UPDATE jobs SET state = 'processing', locked_by = @workerId, locked_at = @nowEpoch, updated_at = @nowISO WHERE id = @id AND state = 'pending'`)
        .run({ workerId, nowEpoch, nowISO, id: row.id });

      if (res.changes === 0) return undefined;

      const job = this.db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(row.id) as Job | undefined;
      return job;
    });

    return tx();
  }
  extendLock(jobId: string, workerId: string): boolean {
    const nowEpoch = Math.floor(Date.now() / 1000);
    const res = this.db
      .prepare("UPDATE jobs SET locked_at = @nowEpoch, updated_at = @nowISO WHERE id = @id AND locked_by = @workerId")
      .run({ id: jobId, workerId, nowEpoch, nowISO: new Date().toISOString() });
    return res.changes > 0;
  }

  completeJob(id: string, workerId?: string) {
    const now = new Date().toISOString();
    if (workerId) {
      const res = this.db
        .prepare(
          `UPDATE jobs SET state = 'completed', locked_by = NULL, locked_at = NULL, updated_at = @now WHERE id = @id AND locked_by = @workerId`
        )
        .run({ id, now, workerId });
      return res.changes > 0;
    }

    this.db
      .prepare(`UPDATE jobs SET state = 'completed', locked_by = NULL, locked_at = NULL, updated_at = @now WHERE id = @id`)
      .run({ id, now });
    return true;
  }

  failJob(job: Job, error: string, workerId?: string) {
    const attempts = (job.attempts || 0) + 1;
    const nowEpoch = Math.floor(Date.now() / 1000);
    const nowISO = new Date().toISOString();

    if (attempts >= (job.max_retries ?? config.JOB_MAX_ATTEMPTS)) {
      const movedAt = nowEpoch;
      this.db
        .prepare(`INSERT INTO dead_letter (id, job_id, command, attempts, last_error, moved_at) VALUES (@id, @jobId, @command, @attempts, @last_error, @movedAt)`)
        .run({ id: uuidv4(), jobId: job.id, command: job.command, attempts, last_error: error, movedAt });

      this.db.prepare(`DELETE FROM jobs WHERE id = ?`).run(job.id);
    } else {
      const base = job.base_backoff ?? config.JOB_BASE_BACKOFF_SECONDS;
      const delay = Math.min(Math.pow(base, attempts), config.JOB_MAX_BACKOFF_SECONDS);
      const nextRun = nowEpoch + Math.floor(delay);
      if (workerId) {
        this.db
          .prepare(
            `UPDATE jobs SET state = 'pending', attempts = @attempts, last_error = @error, run_after = @nextRun, locked_by = NULL, locked_at = NULL, updated_at = @nowISO WHERE id = @id AND locked_by = @workerId`
          )
          .run({ attempts, error, nextRun, nowISO, id: job.id, workerId });
      } else {
        this.db
          .prepare(
            `UPDATE jobs SET state = 'pending', attempts = @attempts, last_error = @error, run_after = @nextRun, locked_by = NULL, locked_at = NULL, updated_at = @nowISO WHERE id = @id`
          )
          .run({ attempts, error, nextRun, nowISO, id: job.id });
      }
    }
  }

  deleteJob(jobId: string): boolean {
    const result = this.db.prepare(`DELETE FROM jobs WHERE id = ?`).run(jobId);
    return result.changes > 0;
  }

  retryDeadJob(jobId: string): boolean {
    const nowEpoch = Math.floor(Date.now() / 1000);
    const nowISO = new Date().toISOString();
  const dead = this.db.prepare(`SELECT * FROM dead_letter WHERE job_id = ? LIMIT 1`).get(jobId) as any;
    if (!dead) return false;

    try {
      this.db
        .prepare(
          `INSERT INTO jobs (id, command, state, attempts, max_retries, base_backoff, run_after, created_at, updated_at)
           VALUES (@id, @command, 'pending', 0, @max_retries, @base_backoff, @run_after, @nowISO, @nowISO)`
        )
        .run({ id: jobId, command: dead.command ?? null, max_retries: config.JOB_MAX_ATTEMPTS, base_backoff: config.JOB_BASE_BACKOFF_SECONDS, run_after: nowEpoch, nowISO });

      this.db.prepare(`DELETE FROM dead_letter WHERE job_id = ?`).run(jobId);
      return true;
    } catch (err) {
      return false;
    }
  }

  saveOutput(id: string, output: string) {
    this.db.prepare(`UPDATE jobs SET output = @output, updated_at = @updated WHERE id = @id`).run({ output, updated: new Date().toISOString(), id });
  }
}
