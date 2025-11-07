import { initDB } from "../db/initDB";
import { JobRepository, Job } from "../repositories/jobRepo";
import { executeCommand } from "../executor/executeCommand";
import config from "../config";

const db = initDB();
const repo = new JobRepository(db);

let shuttingDown = false;
process.on("SIGINT", () => (shuttingDown = true));
process.on("SIGTERM", () => (shuttingDown = true));

async function runWorker() {
  console.log(`Worker started (id=${config.WORKER_ID})...`);

  while (!shuttingDown) {
    const job: Job | undefined = repo.claimOne(config.WORKER_ID);

    if (!job) {
      await new Promise((r) => setTimeout(r, config.WORKER_IDLE_MS));
      continue;
    }

    console.log(`Processig job: ${job.id} (${job.command})`);

    const heartbeatIntervalMs = Math.max(1000, (config.JOB_LOCK_STALE_SECONDS * 1000) / 3);
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    try {
      try {
        heartbeat = setInterval(() => {
            try {
              const ok = repo.extendLock(job.id, config.WORKER_ID);
              if (!ok) {
                console.warn(`Worker ${config.WORKER_ID} failed to extend lock for job ${job.id} (lock lost?)`);
              }
            } catch (e) {
              console.warn("extendLock error:", (e as Error).message);
            }
        }, heartbeatIntervalMs);
      } catch (e) {
        heartbeat = null;
      }

  const result = await executeCommand(job.command, config.COMMAND_TIMEOUT_MS);
      const output = `${result.stdout || ""}\n${result.stderr || ""}`;

      if (result.code === 0 && !result.timedOut) {
        console.log(`Job ${job.id} completed successfully`);
          repo.completeJob(job.id, config.WORKER_ID);
      } else {
        const errMsg = result.timedOut ? "Job timed out" : result.stderr || "Unknown error";
        console.error(`job ${job.id} failed: ${errMsg}`);
          repo.failJob(job, errMsg, config.WORKER_ID);
      }

      try {
        repo.saveOutput(job.id, output);
      } catch (e) {
        console.warn(`Could not save output for job ${job.id}:`, (e as Error).message);
      }
  if (heartbeat) clearInterval(heartbeat as any);
    } catch (err) {
      console.error(`Error executing job ${job.id}:`, err);
      try {
        repo.failJob(job, (err as Error).message || "unknown error", config.WORKER_ID);
      } catch (e) {
        console.error("Failed to record job failure:", (e as Error).message);
      }
      try {
        if (typeof heartbeat !== "undefined" && heartbeat) clearInterval(heartbeat as any);
      } catch (_) {}
    }
  }

  console.log("stopped.");
}

runWorker();
