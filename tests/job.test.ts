import fs from "fs";
import path from "path";
import assert from "assert";

process.env.DB_FILE = path.resolve(process.cwd(), "./test-queue.db");
const TEST_DB = process.env.DB_FILE as string;
if (fs.existsSync(TEST_DB)) {
  try {
    fs.unlinkSync(TEST_DB);
  } catch (e) {
  }
}

const { initDB } = require("../src/db/initDB");
const { JobRepository } = require("../src/repositories/jobRepo");
const { executeCommand } = require("../src/executor/executeCommand");

async function main() {
  console.log("Starting job test");

  const db = initDB();
  const repo = new JobRepository(db);

  const command = process.platform === "win32" ? "node -e \"console.log('hello')\"" : "node -e \"console.log('hello')\"";
  const jobId = repo.enqueue(command, { maxRetries: 2 });
  assert.ok(jobId, "enqueue should return an id");
  console.log("Enqueued job:", jobId);

  const workerId = "test-worker";
  const job = repo.claimOne(workerId);
  assert.ok(job, "claimOne should return a job");
  assert.strictEqual(job.id, jobId, "claimed job id should match enqueued id");

  const result = await executeCommand(job.command, 5000);
  const output = `${result.stdout || ""}\n${result.stderr || ""}`;

  if (result.code === 0 && !result.timedOut) {
    repo.completeJob(job.id);
  } else {
    repo.failJob(job, result.stderr || "unknown error");
  }

  // Small delay to ensure DB writes complete
  await new Promise((r) => setTimeout(r, 200));

  // Verify job state and output
  const stored = db.prepare("SELECT * FROM jobs WHERE id = ?").get(job.id);
  assert.ok(stored, "job row should exist");
  assert.strictEqual(stored.state, "completed", "job should be completed");
  assert.ok((stored.output || output).includes("hello"), "output should contain 'hello'");

  console.log("Job test pass");

  try {
    db.close();
    fs.unlinkSync(TEST_DB);
  } catch (e) {
  }
}

main().catch((err) => {
  console.error("Job test failed:", err);
  process.exit(1);
});
