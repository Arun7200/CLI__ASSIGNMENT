import Database from "better-sqlite3";
import { readFileSync, existsSync } from "fs";
import path from "path";
import config from "../config";

const dbFile = path.resolve(process.cwd(), config.DB_FILE || "./queue.db");
const migrationFile = path.resolve(__dirname, "./migrations.sql");

export function initDB() {
  const db = new Database(dbFile);
  console.log("Connected to DB:", dbFile);
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("busy_timeout = 5000");
  } catch (e) {
    console.warn("Could not set pragmas:", (e as Error).message);
  }
  if (!existsSync(migrationFile)) {
    console.warn("No migration file found — skipping schema setup.");
    return db;
  }

  const migrationSQL = readFileSync(migrationFile, "utf8");
  try {
    const jobsTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='jobs'").get();
    if (!jobsTable) {
      db.exec(migrationSQL);
      console.log("Database initialized (fresh) successfully!");
    } else {
      const cols = db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>;
      const existing = new Set(cols.map((c) => c.name));

      const ensureColumn = (name: string, def: string) => {
        if (!existing.has(name)) {
          try {
            db.prepare(`ALTER TABLE jobs ADD COLUMN ${name} ${def}`).run();
            console.log(`Added column jobs.${name}`);
          } catch (e) {
            console.warn(`Failed to add column ${name}:`, (e as Error).message);
          }
        }
      };

      // Add columns we expect
      ensureColumn("locked_by", "TEXT DEFAULT NULL");
      ensureColumn("locked_at", "INTEGER DEFAULT NULL");
      ensureColumn("idempotency_key", "TEXT DEFAULT NULL");
      ensureColumn("last_error", "TEXT DEFAULT NULL");
      ensureColumn("output", "TEXT DEFAULT NULL");
      ensureColumn("created_at", "TEXT DEFAULT NULL");
      ensureColumn("updated_at", "TEXT DEFAULT NULL");

      // Ensure dead_letter table exists
      try {
        db.exec(`
          CREATE TABLE IF NOT EXISTS dead_letter (
            id TEXT PRIMARY KEY,
            job_id TEXT NOT NULL,
            command TEXT,
            attempts INTEGER,
            last_error TEXT,
            payload TEXT,
            moved_at INTEGER NOT NULL
          );
        `);
        console.log("Ensured dead_letter table exists");
      } catch (e) {
        console.warn("Could not ensure dead_letter table:", (e as Error).message);
      }

      try {
        db.exec("CREATE INDEX IF NOT EXISTS idx_jobs_state_runafter ON jobs(state, run_after);");
      } catch (e) {
        console.warn("Could not create idx_jobs_state_runafter:", (e as Error).message);
      }

      if (existing.has("locked_at") || true) {
        
        try {
          db.exec("CREATE INDEX IF NOT EXISTS idx_jobs_locked_at ON jobs(locked_at);");
        } catch (e) {
          console.warn("Could not create idx_jobs_locked_at:", (e as Error).message);
        }
      }

      if (existing.has("idempotency_key") || true) {
        try {
          db.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_jobs_idempotency_key ON jobs(idempotency_key);");
        } catch (e) {
          console.warn("Could not create ux_jobs_idempotency_key:", (e as Error).message);
        }
      }

      console.log("Database additive migrations applied (existing DB)");
    }
  } catch (err) {
    console.error("Database initialization failed:", err);
  }

  return db; 
}
