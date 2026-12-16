# REST API Reference & Contracts

**Document Version:** 1.0.0  
**Base URL:** `/api/v1` (Default local port `4000`)  
**Related Documents:** [AUTH_SECURITY.md](AUTH_SECURITY.md) · [DATABASE.md](DATABASE.md) · [INTEGRATIONS.md](INTEGRATIONS.md)

---

## 1. Envelope, Tracing & Validation Standards

Every endpoint in `@yt-studio/api` is validated at runtime with Zod schemas from `@yt-studio/shared` and wrapped by global middleware in `apps/api/src/app.ts`.

### 1.1 Standard Response Envelope (`apps/api/src/utils/response.ts`)

Success responses:
```json
{
  "success": true,
  "data": {},
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 42
  }
}
```

Error responses (`apps/api/src/middlewares/error.middleware.ts`):
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request data provided",
    "details": [{ "path": "title", "message": "YouTube video title cannot exceed 100 characters" }],
    "requestId": "9f8c2a1b-4d3e-4a7b-9c12-0192837465ab",
    "timestamp": "2026-11-26T12:00:00.000Z"
  }
}
```

### 1.2 Request Correlation & Security Headers
- Every request receives a UUID `X-Request-Id` header (preserving client-supplied `X-Request-Id` when present).
- `helmet`, `compression`, and origin-restricted `cors({ credentials: true })` are active on all routes.

### 1.3 Error Code Mapping (`apps/api/src/errors/app-error.ts`)

| Status | Error Class | Code | Trigger Condition |
| :--- | :--- | :--- | :--- |
| `400` | `BadRequestError` / `ZodError` | `BAD_REQUEST` / `VALIDATION_ERROR` / `MALFORMED_JSON` | Invalid payload, syntax error, bad query |
| `401` | `UnauthorizedError` | `UNAUTHORIZED` | Missing, expired, or invalid JWT |
| `403` | `ForbiddenError` | `FORBIDDEN` | Insufficient workspace RBAC role |
| `404` | `NotFoundError` | `NOT_FOUND` | Missing resource or unmatched route |
| `409` | `ConflictError` | `CONFLICT` | Duplicate email, slug, or idempotency clash |
| `422` | `ValidationError` | `VALIDATION_ERROR` | Semantic domain validation failure |
| `429` | `QuotaExceededError` | `QUOTA_EXCEEDED` | YouTube daily quota circuit breaker tripped (85%+) |
| `500` | `InternalServerError` | `INTERNAL_SERVER_ERROR` | Unhandled exception (stack hidden in production) |

---

## 2. Implemented & Planned Endpoints

### 2.1 System Health (Implemented)

#### `GET /api/v1/health` (Alias: `GET /health` → `301`)
Returns process uptime, RSS/heap memory metrics, live MongoDB connection state, and quota circuit breaker configuration.

```json
{
  "success": true,
  "data": {
    "status": "healthy",
    "version": "1.0.0",
    "environment": "development",
    "timestamp": "2026-11-26T12:00:00.000Z",
    "uptimeSeconds": 142,
    "memory": { "rssMb": 68.4, "heapTotalMb": 32.1, "heapUsedMb": 24.8 },
    "services": {
      "api": "up",
      "database": "connected",
      "redis": "pending_connection"
    },
    "quota": {
      "defaultLimit": 10000,
      "circuitBreakerThresholdPercent": 85
    }
  }
}
```

### 2.2 Resource Route Map (Phases 17–97)

| Prefix | Domain | Key Operations |
| :--- | :--- | :--- |
| `/api/v1/auth` | Authentication & Sessions | Register, login, rotating refresh cookie, logout, email verify, password reset |
| `/api/v1/workspaces` | Multi-Tenant Workspaces | Workspace CRUD, member RBAC assignment, invitations, audit logs |
| `/api/v1/youtube` | Channels & OAuth | Google OAuth connect/callback, multi-channel switch, quota budget status, sync |
| `/api/v1/videos` | Content Pipeline | Kanban draft CRUD, AI script/SEO triggers, resumable upload, scheduled publish |
| `/api/v1/comments` | Moderation Inbox | Sync comments, AI classification, draft replies, human-in-the-loop approval |
| `/api/v1/analytics` | Metrics & A/B Tests | Channel/video retention snapshots, title/thumbnail split-tests, PDF/CSV exports |
| `/api/v1/jobs` | Queue Observability | BullMQ job status, retry, dead-letter queue replay, SSE progress stream |
| `/api/v1/workflows` | n8n Automation | Webhook receiver, workflow CRUD proxy, run history logs |
| `/api/v1/public` | Public API | Scoped API-key authenticated endpoints for external automation |

---

## 3. Public REST API (`/api/v1/public`) & API Keys

### 3.1 Authentication Headers
Create workspace API keys (`ytk_live_*`) in **Workspace Settings** (`/settings` or `POST /api/v1/settings/api-keys`). Present keys using either header:
- `Authorization: Bearer ytk_live_...`
- `x-api-key: ytk_live_...`

Optionally pass `x-workspace-id` to assert tenant binding (requests with a mismatched workspace ID fail with `403 FORBIDDEN`).

### 3.2 Scoped Permissions & RBAC
Each API key carries explicit `WorkspaceKeyScope` grants (`videos:read`, `videos:write`, `analytics:read`, `comments:moderate`, `webhooks:trigger`, `mcp:read`) AND inherits the effective workspace RBAC role of its creator (`VIEWER`, `EDITOR`, `ADMIN`, `OWNER`).

| Endpoint | Method | Auth / Scope | Description |
| :--- | :--- | :--- | :--- |
| `/api/v1/public/openapi.json` | `GET` | Public | Machine-readable OpenAPI 3.0.3 JSON specification |
| `/api/v1/public/docs` | `GET` | Public | HTML or JSON (`Accept: application/json`) reference catalog |
| `/api/v1/public/me` | `GET` | Valid API key | Inspect workspace ID, RBAC role, key prefix, and scopes |
| `/api/v1/public/channels` | `GET` | `videos:read` or `analytics:read` | List connected channels (OAuth tokens omitted) |
| `/api/v1/public/videos` | `GET` | `videos:read` | Paginated workspace videos filtered by status/channel/search |
| `/api/v1/public/videos/:videoId/metadata` | `PATCH` | `videos:write` + `EDITOR` | Patch title (`<=100`), description (`<=5000`), tags (`<=500`) |
| `/api/v1/public/videos/:videoId/schedule` | `POST` | `videos:write` + `EDITOR` | Schedule staged video publication timestamp |
| `/api/v1/public/analytics/channel` | `GET` | `analytics:read` | Workspace/channel analytics KPIs across `7D`/`28D`/`90D` |
| `/api/v1/mcp/auth/verify` | `POST` | Valid API key | Verify key context for `@yt-studio/mcp-server` sessions |
