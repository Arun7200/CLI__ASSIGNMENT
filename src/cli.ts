import { Command } from "commander";
import { initDB } from "./db/initDB";
import { JobRepository } from "./repositories/jobRepo";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";

const program = new Command();
const db = initDB();
const repo = new JobRepository(db);


import cfg from "./config";
const CONFIG_PATH = path.resolve("./queuectl.config.json");

function getConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    return { maxRetries: cfg.JOB_MAX_ATTEMPTS, baseBackoff: cfg.JOB_BASE_BACKOFF_SECONDS };
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
}

function setConfig(newCfg: any) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(newCfg, null, 2));
}


program
  .command("enqueue [input...]")
  .description("Add a new job to the queue (accepts JSON or plain command)")
  .action((inputParts) => {
    const input = inputParts.join(" ");
    const config = getConfig();
    let command: string;

    try {
      const job = JSON.parse(input);
      command = job.command;
    } catch {
      command = input;
    }

    const id = repo.enqueue(command, { maxRetries: config.maxRetries, baseBackoff: config.baseBackoff });
    console.log(`Enqueue job ${id} -> ${command}`);
  });


program
  .command("list")
  .option("--state <state>", "Filter by job state (pending, processing, completed, dead)")
  .description("List jobs in the queue")
  .action((opts) => {
    const jobs = repo.list(opts.state);
    if (jobs.length === 0) console.log("No jobs found.");
    else console.table(jobs);
  });

const WORKER_PID_FILE = path.resolve(".queuectl-workers.json");

program
  .command("worker:start")
  .option("--count <n>", "Number of workers", "1")
  .description("Start one or more workers")
  .action((opts) => {
    const count = parseInt(opts.count);
    const tsNodePath = path.resolve("node_modules/.bin/ts-node");
    const workerScript = path.resolve("src/workers/worker.ts");
    const pids: number[] = [];

    for (let i = 0; i < count; i++) {
      let worker;

      if (process.platform === "win32") {
        
        const fullCmd = `"${tsNodePath}" "${workerScript}"`;
        worker = spawn(fullCmd, { stdio: "inherit", shell: true });
      } else {
        worker = spawn(tsNodePath, [workerScript], { stdio: "inherit" });
      }

      console.log(`Worker ${i + 1} started (PID ${worker.pid})`);
      if (worker.pid) pids.push(worker.pid);
    }

    fs.writeFileSync(WORKER_PID_FILE, JSON.stringify(pids, null, 2));
    console.log("Workers started and tracked in .queuectl-workers.json");
  });

program
  .command("worker:stop")
  .description("Stop running workers gracefully")
  .action(() => {
    if (!fs.existsSync(WORKER_PID_FILE)) {
      console.log("No worker PID file found — are any workers running?");
      return;
    }

    const pids: number[] = JSON.parse(fs.readFileSync(WORKER_PID_FILE, "utf8"));

    for (const pid of pids) {
      try {
        process.kill(pid, "SIGTERM");
        console.log(`Stopped worker PID ${pid}`);
      } catch (err: any) {
        if (err.code === "ESRCH") {
          console.warn(`Worker ${pid} already exited.`);
        } else {
          console.error(`Failed to stop worker ${pid}:`, err);
        }
      }
    }

    fs.unlinkSync(WORKER_PID_FILE);
    console.log("Worker PID file removed.");
  });


program
  .command("status")
  .description("Show summary of all job states & active workers")
  .action(() => {
    const rows = db.prepare("SELECT state, COUNT(*) as count FROM jobs GROUP BY state").all();
    console.log("Job Status is :");
    console.table(rows);

    if (fs.existsSync(WORKER_PID_FILE)) {
      const pids: number[] = JSON.parse(fs.readFileSync(WORKER_PID_FILE, "utf8"));
      console.log("Active Workers:");
      pids.forEach((pid) => console.log(`- PID ${pid}`));
    } else {
      console.log("No active workers found.");
    }
  });

program
  .command("dlq:list")
  .description("List all jobs in the Dead Letter Queue")
  .action(() => {
    const rows = db.prepare("SELECT * FROM dead_letter ORDER BY moved_at DESC").all();
    if (!rows || rows.length === 0) console.log("No jobs in DLQ.");
    else console.table(rows);
  });

program
  .command("dlq:retry <jobId>")
  .description("Retry a failed DLQ job")
  .action((jobId: string) => {
    const ok = repo.retryDeadJob(jobId);
    if (ok) console.log(`Job ${jobId} requeued successfully.`);
    else console.error(`Failed to requeue job ${jobId} — not found in DLQ.`);
  });



program
  .command("config:set <key> <value>")
  .description("Set configuration (max-retries, base-backoff)")
  .action((key, value) => {
    const config = getConfig();
    if (key === "max-retries") config.maxRetries = parseInt(value);
    else if (key === "base-backoff") config.baseBackoff = parseInt(value);
    else {
      console.error("Unknown config key. Use: max-retries or base-backoff");
      return;
    }
    setConfig(config);
    console.log(`Updated ${key} = ${value}`);
  });

program
  .command("config:get")
  .description("Show current configuration")
  .action(() => {
    console.log("Current Configuration:");
    console.table(getConfig());
  });



program
  .command("delete <jobId>")
  .description("Delete a job from the queue (any state)")
  .action((jobId: string) => {
    type Job = {
      id: string;
      command: string;
      state: string;
      attempts: number;
      max_retries: number;
      base_backoff: number;
      last_error?: string | null;
      run_after: number;
    };

    const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as Job | undefined;

    if (!job) {
      console.error("job not found.");
      return;
    }

    db.prepare("DELETE FROM jobs WHERE id = ?").run(jobId);

    console.log(`job ${jobId} deleted successfully (was state=${job.state}).`);
  });
program.parse(process.argv);
