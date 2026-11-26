# Debugging, Observability & Failure Playbooks

**Document Version:** 1.0.0  
**Related Documents:** [TESTING.md](TESTING.md) · [SETUP.md](SETUP.md) · [ARCHITECTURE.md](ARCHITECTURE.md)

---

## 1. Request Tracing & Structured Logging

- **Correlation ID (`X-Request-Id`):** `requestIdMiddleware` attaches a UUID to every incoming HTTP request and echoes it in the `X-Request-Id` response header and any JSON error envelope (`error.requestId`).
- **Pino Structured Logger (`apps/api/src/logger/index.ts`):**
  - Emits pretty-printed logs in `development`, structured JSON in `production`, and stays `silent` in `test`.
  - Automatically redacts `authorization`, `cookie`, `x-api-key`, `password`, `token`, `secret`, `refreshToken`, `accessToken`, and `apiKey`.
- **Health Diagnostics (`GET /api/v1/health`):** Reports live RSS/heap memory MB, process uptime, MongoDB `readyState`, and YouTube quota circuit breaker threshold (`85%`).

---

## 2. Common Failure Playbooks

### 2.1 Startup Fails with `ConfigValidationError`
- **Symptom:** API or Worker exits immediately listing bulleted environment variable errors.
- **Cause:** Missing or invalid `.env` values (e.g., `TOKEN_ENCRYPTION_KEY_HEX` is not 64 hex chars, or `JWT_ACCESS_SECRET` < 32 chars).
- **Resolution:** Generate valid keys with `openssl rand -hex 32` and verify `.env` against `.env.example` (see [SETUP.md](SETUP.md)).

### 2.2 MongoDB Transaction Error (`Transaction numbers are only allowed on a replica set`)
- **Symptom:** `BaseRepository.withTransaction` fails locally.
- **Resolution:** Ensure Docker container `yt-studio-mongo` started with `--replSet rs0` and `yt-studio-mongo-init` completed `rs.initiate()`, and `MONGODB_URI` includes `?replicaSet=rs0&directConnection=true`.

### 2.3 BullMQ Jobs Disappearing Under Load
- **Symptom:** Delayed or queued jobs vanish silently.
- **Resolution:** Confirm Redis runs with `infra/docker/redis.conf` (`maxmemory-policy noeviction` and `appendonly yes`).

### 2.4 YouTube API `429 QUOTA_EXCEEDED`
- **Symptom:** Non-upload endpoints return `QUOTA_EXCEEDED` while scheduled uploads continue.
- **Cause:** Workspace daily quota consumption crossed the **85% circuit breaker threshold** (`8,500` of `10,000` units).
- **Resolution:** Inspect Redis quota key `quota:{workspaceId}:{YYYY-MM-DD}`, reduce polling frequency, and verify Redis metadata caches (`cache:channel:*`, `cache:video:*`) are hitting before calling YouTube API.
