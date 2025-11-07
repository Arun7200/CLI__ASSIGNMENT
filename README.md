## **README Expectations**

This README covers:

1. Setup Instructions — How to run locally
2. Usage Examples — CLI commands with example outputs
3. Architecture Overview — Job lifecycle, data persistence, worker logic
4. Assumptions & Trade-offs — Decisions made, any simplifications
5. Testing Instructions — How to verify functionality

---

## Setup Instructions

Prerequisites

- Node.js (>= 16 recommended)
Install dependencies:

```powershell
npm inti -y
npm install commander sqlite3 better-sqlite3 uuid execa chalk
npm install -D typescript ts-node @types/node
npx tsc --init
```
Run the CLI directly (development):

Notes:

- The project uses `better-sqlite3` and defaults to a SQLite DB at `./queue.db` (see `src/db/initDB.ts`). If `migrations.sql` is present the schema will be created automatically on first run.
- Worker processes are started via `ts-node` and tracked in `.queuectl-workers.json`.
---

## Usage Examples

All examples assume you run via `npx ts-node ` from the project root.

- Enqueue a job by passing a JSON payload:

```powershell
npx ts-node src/cli.ts enqueue "echo 'Hello from QueueCTL'"

# output enqueue job 123e4567-e89b-12d3-a456-426614174000 -> echo Hello World
```

- List jobs (all):

```powershell
npx ts-node src/cli.ts list
# Example outputs:
# No jobs found.
# OR prints a table of jobs with columns like id, state, attempts, run_after, ...
npx ts-node src/cli.ts list --state pending or complete or failure or dead
# show pending  etc
```
- Start workers (start 2 workers):

```powershell
npx ts-node src/cli.ts worker:start --count 2
# Example output:
# Worker 1 started (PID 12345)
# Worker 2 started (PID 12346)
```

- Stop workers:

```powershell
npx ts-node src/cli.ts worker:stop
# Example output:
# Stopped worker PID 12345
# Stopped worker PID 12346
```

- Status summary:

```powershell
npx ts-node src/cli.ts status
# Example output (conceptual):
# Job Status is :
# ┌─────────┬───────┐
# │ state   │ count │
# ├─────────┼───────┤
# │ pending │ 3     │
# │ dead    │ 1     │
# └─────────┴───────┘
# Active Workers:
# - PID 12345
```
- Dead Letter Queue listing:

```powershell
npx ts-node src/cli.ts dlq:list
# Example output:
# No jobs in DLQ.
# OR prints table of dead jobs
```
- Retry a DLQ job:
```powershell
npx ts-node src/cli.ts dlq:retry 123e4567-e89b-12d3-a456-426614174000
# Example output:
# Job 123e4567-e89b-12d3-a456-426614174000 requeued successfully.
```
- View / Set configuration:

```powershell
npx ts-node src/cli.ts config:get
# Current Configuration:
# { maxRetries: 5, baseBackoff: 2 }
npx ts-node src/cli.ts config:set max-retries 10
# Updated max-retries = 10
```

- Delete a job:
```powershell
npx ts-node src/cli.ts delete <jobId>
# Example output:
# job <jobId> deleted successfully (was state=pending).
```
---
##  Features 
```
- **Enqueue shell commands** for background execution  
- **Persistent job storage** using SQLite (`better-sqlite3`)  
- **Multiple workers** to process jobs concurrently  
- **Automatic retries** with exponential backoff on failure  
- **Dead Letter Queue (DLQ)** for inspecting permanently failed jobs  
- **CLI interface** built using `commander`  
- **Locking & heartbeat system** to prevent duplicate job processing  
- **Configurable retry limits and timeouts
```
## Architecture Overview

### 🔹 High-Level Components

| Component | Description |
|------------|-------------|
| **CLI (`src/cli.ts`)** | Provides commands for enqueuing jobs, managing workers, listing jobs, and inspecting the DLQ. |
| **Database (`src/db/initDB.ts`, `migrations.sql`)** | Handles job persistence using SQLite. Applies schema migrations automatically. |
| **Job Repository (`src/repositories/jobRepo.ts`)** | Encapsulates database operations: enqueue, claim, complete, fail, retry, and list jobs. |
| **Worker (`src/workers/worker.ts`)** | A background process that continuously fetches pending jobs, executes them, and updates their state. |
| **Executor (`src/executor/executeCommand.ts`)** | Runs the actual shell commands using Node’s `child_process.spawn()` and captures their output. |

---
Job lifecycle

1. **Enqueue:**  
   The CLI inserts a new job into the `jobs` table with status `pending`.

2. **Claim:**  
   A worker atomically claims a pending job and locks it to prevent duplication.

3. **Execute:**  
   The worker runs the command via `executeCommand`, capturing stdout/stderr.

4. **Success:**  
   If the command exits with code `0`, the job is marked `completed` and output is stored.

5. **Failure & Retry:**  
   If a command fails, `attempts` is incremented. The job may retry after a backoff period or be moved to the **Dead Letter Queue** if retries are exhausted.

6. **Dead Letter Queue (DLQ):**  
   Stores permanently failed jobs for manual inspection or reprocessing.

---

## Assumptions & Trade-offs

- Uses a **local SQLite database** for simplicity (not distributed).  
- Designed for **single-machine usage** — ideal for local testing or demos.  
- Commands executed by workers run on the **host shell** — sandboxing is not implemented.  
- Includes optional support for **idempotency keys** (manual de-duplication).  
---

## Testing Instructions

Manual verification (quick test):

1. Ensure dependencies are installed: `npm install`.
2. Start a worker in one terminal:

```powershell
npx ts-node src/cli.ts worker:start --count 1
```

3. Enqueue a job in another terminal:

```powershell
npx ts-node src/cli.ts enqueue '{"command":"node -e \"console.log(\'hi\')\""}'
```

4. Observe worker logs — it should claim and process the job, then mark it completed.
5. Run `npx ts-node src/cli.ts -- list` and `npx ts-node src/cli.ts -- status` to confirm job states.
---

## Files of interest

- `src/cli.ts` — CLI commands and options
- `src/workers/worker.ts` — worker loop & execution
- `src/db/initDB.ts` — DB initialization and migrations
- `src/repositories/jobRepo.ts` — DB access patterns
- `queuectl.config.json` — optional local config file

---