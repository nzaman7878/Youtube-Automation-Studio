# Debugging, Queue Observability & Failure Playbooks

**Document Version:** 1.2.0  
**Related Documents:** [API.md](API.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [DATABASE.md](DATABASE.md) · [INTEGRATIONS.md](INTEGRATIONS.md) · [MCP.md](MCP.md) · [SETUP.md](SETUP.md) · [TESTING.md](TESTING.md)

---

## 1. Request Tracing & Structured Logging

- **Correlation ID (`X-Request-Id`):** `requestIdMiddleware` attaches a UUID to every incoming HTTP request and echoes it in the `X-Request-Id` response header and JSON error envelopes (`error.requestId`).
- **Pino Structured Logger (`apps/api/src/logger/index.ts`):**
  - Emits pretty-printed logs in `development`, structured JSON in `production`, and stays `silent` in `test`.
  - Automatically redacts `authorization`, `cookie`, `x-api-key`, `password`, `token`, `secret`, `refreshToken`, `accessToken`, and `apiKey`.
- **API Health Diagnostics (`GET /api/v1/health`):** Reports RSS/heap memory MB, process uptime, MongoDB `readyState`, and the YouTube quota circuit breaker threshold (`85%`).

---

## 2. Queue & Worker Observability

All BullMQ queue contracts live in `@yt-studio/shared` (`packages/shared/src/config/queues.ts`), with worker runtime execution in `@yt-studio/worker` and workspace-scoped REST/SSE observability in `@yt-studio/api`.

### 2.1 Queue SLAs & Retry Defaults

| Queue Name | Purpose | Concurrency | Default Attempts | Base Backoff |
| :--- | :--- | :---: | :---: | :---: |
| `yt-video-upload` | Resumable multi-chunk YouTube video uploads | 2 | 5 | 5,000 ms |
| `yt-video-publish` | Scheduled & immediate video publishing transitions | 5 | 4 | 3,000 ms |
| `yt-channel-sync` | Channel metadata, uploads playlist & video hydration | 3 | 3 | 4,000 ms |
| `yt-ai-generation` | AI research, script, SEO & thumbnail generation | 4 | 3 | 2,500 ms |
| `yt-comment-moderation` | Comment ingestion, classification & reply drafts | 4 | 3 | 3,000 ms |
| `yt-analytics-ingest` | YouTube Analytics daily snapshot ingestion | 2 | 4 | 5,000 ms |
| `yt-dead-letter` | Terminal unrecoverable jobs archived for operator review | 1 | 1 | 0 ms |

### 2.2 Workspace Observability & Prometheus Endpoints (`/api/v1/jobs`)

Every endpoint below requires `Authorization: Bearer <token>`, valid `x-workspace-id` membership, and `Permission.WORKFLOW_READ` (or `Permission.WORKFLOW_MANAGE` for mutations):

| Endpoint | Format | What It Reports |
| :--- | :--- | :--- |
| `GET /api/v1/jobs/summary` | JSON | Workspace totals by `JobStatus`, per-queue counts, DLQ status counts, and schedule counts. |
| `GET /api/v1/jobs/queues` | JSON | Queue topology metadata (`concurrency`, `defaultAttempts`, `backoffDelayMs`) + live per-queue status counts. |
| `GET /api/v1/jobs/observability?staleMinutes=15` | JSON | Overall health (`healthy` / `degraded` / `critical`), execution latency (`avgExecutionMs`, `maxExecutionMs`), queue wait latency (`avgQueueWaitMs`), success/failure rates, stale `ACTIVE` jobs, top `errorCode` distribution, active SSE connection count, and actionable `alerts`. |
| `GET /api/v1/jobs/metrics?staleMinutes=15` | `text/plain; version=0.0.4` | Prometheus scrape metrics: `yt_studio_jobs_total`, `yt_studio_jobs_avg_execution_ms`, `yt_studio_jobs_avg_queue_wait_ms`, `yt_studio_jobs_stale_active`, `yt_studio_dlq_entries`, `yt_studio_schedules`, and `yt_studio_realtime_sse_connections`. |
| `GET /api/v1/jobs/dlq` | JSON | Paginated dead-letter entries (`PENDING_REVIEW`, `REPLAYED`, `DISCARDED`). |
| `GET /api/v1/jobs/schedules` | JSON | Configured workspace cron tasks (`nextRunAt`, `lastRunAt`, `runCount`, `lastError`). |

### 2.3 Worker Runtime Telemetry (`@yt-studio/worker`)

- `WorkerApplication.getHealth()` returns live running status, `uptimeMs`, active per-queue worker handles, and configured Redis host/port.
- `WorkerApplication.getObservabilitySnapshot()` (powered by `WorkerQueueMetricsCollector` in `apps/worker/src/observability/queue-metrics.ts`) computes per-queue `processedCount`, `succeededCount`, `failedCount`, `deadLetteredCount`, `failureRatePercent`, and sliding-window latency statistics (`min`, `avg`, `p95`, `max` ms), plus `lastErrorCode` and `lastErrorMessage`.

---

## 3. Realtime SSE Stream Diagnostics

- **Workspace Stream:** `GET /api/v1/jobs/events?queueName=...&events=job.progress,job.completed`
- **Single-Job Stream:** `GET /api/v1/jobs/:jobId/events`
- **Resumable Replay:** Clients pass `Last-Event-ID` (header) or `lastEventId` (query parameter) to replay missed events from the bounded per-workspace ring buffer (200 events max).
- **Proxy & Compression Checklist:**
  - The Express `compression` middleware skips `Accept: text/event-stream` requests so frames flush immediately without gzip buffering.
  - Responses include `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`. Behind Nginx or Cloudflare, verify upstream proxy buffering is disabled (`proxy_buffering off`).
- **Multi-Replica Fan-Out:** In non-test environments, `RedisPubSubRealtimeBus` broadcasts events across API instances via Redis channel `yt:realtime:events`. Check Redis Pub/Sub subscribers with `PUBSUB NUMSUB yt:realtime:events`.

---

## 4. Common Failure Playbooks

### 4.1 Startup Fails with `ConfigValidationError`
- **Symptom:** API or Worker exits immediately listing invalid or missing environment variables.
- **Cause:** Invalid `.env` values (e.g., `TOKEN_ENCRYPTION_KEY_HEX` is not 64 hex chars, or `JWT_ACCESS_SECRET` < 32 chars).
- **Resolution:** Generate valid secrets with `openssl rand -hex 32` and verify `.env` against `.env.example` (see [SETUP.md](SETUP.md)).

### 4.2 MongoDB Transaction Error (`Transaction numbers are only allowed on a replica set`)
- **Symptom:** `BaseRepository.withTransaction` fails during atomic workspace/billing/allocation operations.
- **Resolution:** Ensure Docker container `yt-studio-mongo` runs `--replSet rs0`, `yt-studio-mongo-init` completed `rs.initiate()`, and `MONGODB_URI` uses `?replicaSet=rs0&directConnection=true` (see [DATABASE.md](DATABASE.md)).

### 4.3 BullMQ Delayed or Queued Jobs Vanish Under Memory Pressure
- **Symptom:** Scheduled or retrying jobs silently disappear from queues.
- **Resolution:** Verify Redis runs with `infra/docker/redis.conf` (`maxmemory-policy noeviction` and `appendonly yes`). Never run BullMQ on a volatile/LRU Redis instance.

### 4.4 YouTube API `429 QUOTA_EXCEEDED` & Circuit Breaker Trips
- **Symptom:** Non-upload endpoints return `QUOTA_EXCEEDED` while critical scheduled uploads still execute.
- **Cause:** Workspace daily quota consumption crossed the **85% circuit breaker threshold** (`8,500` of `10,000` units).
- **Resolution:** Inspect Redis quota counter `quota:{workspaceId}:{YYYY-MM-DD}`, pause high-frequency sync cron schedules (`PATCH /api/v1/jobs/schedules/:scheduleId` with `{"enabled": false}`), and confirm Redis read-through metadata caches (`cache:channel:*`, `cache:video:*`) are online.

### 4.5 OAuth Token Errors (`OAUTH_TOKEN_REVOKED` / `invalid_grant`)
- **Symptom:** Channel sync/upload jobs fail non-retryably on attempt 1 and enter `FAILED` / DLQ immediately.
- **Cause:** Channel creator revoked Google OAuth consent or refresh token expired. Non-retryable error codes (`OAUTH_TOKEN_REVOKED`, `VALIDATION_ERROR`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`) intentionally skip retry backoff.
- **Resolution:** Prompt workspace admin to reconnect the channel via `POST /api/v1/youtube/oauth2/connect` (see [INTEGRATIONS.md](INTEGRATIONS.md)), then replay affected DLQ entries via `POST /api/v1/jobs/dlq/:dlqId/replay`.

### 4.6 Stale `ACTIVE` Jobs or Stuck Idempotency Locks
- **Symptom:** `GET /api/v1/jobs/observability` reports `status: "critical"` with `STALE_ACTIVE_JOBS` alerts, or duplicate jobs fail to acquire cron/action locks.
- **Cause:** A worker crashed mid-execution without reaching `markCompleted` or `recordAttemptFailure`, or a lock TTL (default `30s` for distributed locks, `24h` for idempotency records) is still live.
- **Diagnosis & Resolution:**
  1. Inspect stale jobs returned in `observability.staleActiveJobs` and check worker container logs.
  2. Verify distributed locks use Lua owner-token comparison (`RELEASE_LOCK_LUA`) in Redis rather than blind `DEL`.
  3. After confirming the worker process is idle, inspect Redis keys under `lock:*` or `idem:*` and retry or replace stalled jobs cleanly from the job dashboard API.

### 4.7 Dead-Letter Queue (DLQ) Surge & Webhook Alert Throttling
- **Symptom:** `observability.alerts` shows `DLQ_PENDING_REVIEW`, and Slack/Discord/webhook alerts stopped arriving after an initial burst.
- **Cause:** `AlertDispatcherService` throttles repeated webhook alerts per workspace/queue/error signature inside its cooldown window to prevent alert storms, while persisting every dead-lettered job in `DeadLetterModel`.
- **Resolution:**
  1. Query `GET /api/v1/jobs/dlq?status=PENDING_REVIEW` and inspect `attemptLogs` & `errorCode`.
  2. Verify webhook signatures on receivers using header `X-YT-Signature-256` (HMAC-SHA256 over the JSON body).
  3. After fixing root cause, run `POST /api/v1/jobs/dlq/:dlqId/replay` (or `POST /api/v1/jobs/dlq/:dlqId/discard` for obsolete tasks).

### 4.8 Duplicate or Skipped Cron Schedule Executions
- **Symptom:** A scheduled task triggers unexpectedly twice or misses an execution window.
- **Diagnosis:** Check `ScheduledTask.lastRunAt`, `ScheduledTask.nextRunAt`, `ScheduledTask.timezone`, and `BackgroundJob.idempotencyKey`.
- **Resolution:**
  - Verify valid IANA timezone names (e.g., `America/New_York`, `UTC`) and 5-field cron syntax; DST spring-forward/fall-back transitions evaluate local wall-clock parts via `Intl.DateTimeFormat`.
  - Confirm `cron:{workspaceId}:{scheduleId}:{window}` idempotency keys and Redis distributed locks are functioning across worker replicas.
  - Trigger an immediate catch-up execution safely with `POST /api/v1/jobs/schedules/:scheduleId/trigger`.

### 4.9 MCP Server & n8n Integration Failures
- **Symptom:** External AI agents fail to discover `@yt-studio/mcp-server` tools, or n8n webhook triggers fail signature validation.
- **Resolution:**
  - Verify `MCP_AUTH_TOKEN` and stdio/HTTP transport configuration in your client against [MCP.md](MCP.md), and inspect JSON-RPC error payloads returned by `packages/mcp-server`.
  - For n8n webhooks, verify `X-N8N-Signature` HMAC-SHA256 verification and confirm dangerous built-in nodes remain disabled via `NODES_EXCLUDE` in `docker-compose.yml` (see [INTEGRATIONS.md](INTEGRATIONS.md) and [AUTH_SECURITY.md](AUTH_SECURITY.md)).

### 4.10 Test, Coverage, `MongoMemoryServer` & Playwright E2E Troubleshooting
- **Symptom (`NODE_ENV` assertion errors in Vitest):** Config or logger tests fail when run without `NODE_ENV=test`.
  - **Resolution:** Prefix commands with `$env:NODE_ENV='test';` in PowerShell (or `NODE_ENV=test` on POSIX shells) before `pnpm run test` / `pnpm run test:coverage`.
- **Symptom (`MongoMemoryServer` download or startup timeout):** `integration-db-repositories.test.ts` or `integration-api-flows.test.ts` times out on first run.
  - **Resolution:** Ensure outbound HTTPS access is available on the first run to cache the MongoDB binary, or pre-populate `MONGOMS_DOWNLOAD_DIR` in CI environments.
- **Symptom (Stale doc-integrity results after editing `docs/*.md`):** Turbo returns `FULL TURBO` cache hit for `@yt-studio/web:test`.
  - **Resolution:** Run `$env:NODE_ENV='test'; pnpm --filter @yt-studio/web test` directly so `docs-integrity.test.tsx` and `docs-features.test.tsx` re-execute against updated Markdown files (see [TESTING.md](TESTING.md)).
- **Symptom (Playwright browser missing or port conflict on `:3000` / `:4000`):** `pnpm run test:e2e` fails to launch Chromium or bind webServer ports.
  - **Resolution:** Run `pnpm --filter @yt-studio/web exec playwright install chromium` and stop any conflicting local dev servers before executing `pnpm run test:e2e`.

---

## 5. Quick CLI Diagnostic Commands

```bash
# 1. Inspect workspace queue health and alerts
curl -sS -H "Authorization: Bearer $ACCESS_TOKEN" -H "x-workspace-id: $WORKSPACE_ID" \
  "http://localhost:4000/api/v1/jobs/observability?staleMinutes=15" | jq '.data.observability | {status, totals, dlq, alerts, staleActiveJobs, topErrorCodes}'

# 2. Scrape workspace Prometheus metrics
curl -sS -H "Authorization: Bearer $ACCESS_TOKEN" -H "x-workspace-id: $WORKSPACE_ID" \
  "http://localhost:4000/api/v1/jobs/metrics"

# 3. Tail live SSE job events for a workspace
curl -N -H "Accept: text/event-stream" -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "x-workspace-id: $WORKSPACE_ID" "http://localhost:4000/api/v1/jobs/events"

# 4. Inspect Redis Pub/Sub & queue keys locally
redis-cli PUBSUB NUMSUB yt:realtime:events
redis-cli INFO memory | grep -E "used_memory_human|maxmemory_policy"
```
