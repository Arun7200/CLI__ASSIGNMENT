import { randomBytes } from "crypto";

function envInt(key: string, fallback: number) {
	const v = process.env[key];
	if (!v) return fallback;
	const n = parseInt(v, 10);
	return Number.isNaN(n) ? fallback : n;
}

export const DB_FILE = process.env.DB_FILE || "./queue.db";

export const JOB_MAX_ATTEMPTS = envInt("JOB_MAX_ATTEMPTS", 5);
export const JOB_BASE_BACKOFF_SECONDS = envInt("JOB_BASE_BACKOFF_SECONDS", 2);
export const JOB_MAX_BACKOFF_SECONDS = envInt("JOB_MAX_BACKOFF_SECONDS", 300);

export const JOB_LOCK_STALE_SECONDS = envInt("JOB_LOCK_STALE_SECONDS", 60 * 5); 


export const WORKER_ID = process.env.WORKER_ID || randomBytes(6).toString("hex");

export const WORKER_IDLE_MS = envInt("WORKER_IDLE_MS", 2000);
export const COMMAND_TIMEOUT_MS = envInt("COMMAND_TIMEOUT_MS", 10000);


export const DEFAULT_MAX_RETRIES = JOB_MAX_ATTEMPTS;
export const DEFAULT_BASE_BACKOFF = JOB_BASE_BACKOFF_SECONDS;

export default {
	DB_FILE,
	JOB_MAX_ATTEMPTS,
	JOB_BASE_BACKOFF_SECONDS,
	JOB_MAX_BACKOFF_SECONDS,
	JOB_LOCK_STALE_SECONDS,
    WORKER_ID,
    WORKER_IDLE_MS,
    COMMAND_TIMEOUT_MS,
    DEFAULT_MAX_RETRIES,
    DEFAULT_BASE_BACKOFF,
};
