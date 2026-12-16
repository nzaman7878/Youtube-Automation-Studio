# REST API Reference & Contracts

**Document Version:** 1.1.0  
**Base URL:** `/api/v1` (Default local port `4000`)  
**Related Documents:** [AUTH_SECURITY.md](AUTH_SECURITY.md) · [MCP.md](MCP.md) · [DATABASE.md](DATABASE.md) · [INTEGRATIONS.md](INTEGRATIONS.md)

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
    "timestamp": "2026-12-16T12:00:00.000Z"
  }
}
```

### 1.2 Request Correlation & Security Headers
- Every request receives a UUID `X-Request-Id` header (preserving client-supplied `X-Request-Id` when present).
- `helmet`, `compression`, `cookie-parser`, and origin-restricted `cors({ credentials: true })` are active on all routes.
- Workspace-scoped endpoints require Bearer JWT (or API key on `/public` and `/mcp`) plus `x-workspace-id` resolution (`requireWorkspaceMember`).

### 1.3 Error Code Mapping (`apps/api/src/errors/app-error.ts`)

| Status | Error Class | Code | Trigger Condition |
| :--- | :--- | :--- | :--- |
| `400` | `BadRequestError` / `ZodError` | `BAD_REQUEST` / `VALIDATION_ERROR` / `MALFORMED_JSON` | Invalid payload, syntax error, bad query |
| `401` | `UnauthorizedError` | `UNAUTHORIZED` | Missing, expired, revoked, or invalid JWT / API key |
| `403` | `ForbiddenError` | `FORBIDDEN` | Insufficient workspace RBAC role, missing scope, or cross-tenant access |
| `404` | `NotFoundError` | `NOT_FOUND` | Missing resource or unmatched route |
| `409` | `ConflictError` | `CONFLICT` | Duplicate email, slug, or idempotency clash |
| `422` | `ValidationError` | `VALIDATION_ERROR` | Semantic domain validation failure |
| `429` | `QuotaExceededError` | `QUOTA_EXCEEDED` | YouTube daily quota circuit breaker tripped (`85%+`) or rate limit exceeded |
| `500` | `InternalServerError` | `INTERNAL_SERVER_ERROR` | Unhandled exception (stack hidden in production) |

---

## 2. Full API v1 Endpoint Inventory (`apps/api/src/routes/index.ts`)

### 2.1 System Health

#### `GET /api/v1/health` (Alias: `GET /health` → `301`)
Returns process uptime, RSS/heap memory metrics, live MongoDB connection state, and quota circuit breaker configuration.

### 2.2 Resource Route Map

| Prefix | Domain | Key Endpoints & Operations |
| :--- | :--- | :--- |
| `/api/v1/health` | System Health | `GET /` (DB state, memory, quota thresholds) |
| `/api/v1/auth` | Auth & Sessions | `GET /csrf-token`, `POST /register`, `POST /verify-email`, `POST /forgot-password`, `POST /reset-password`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me` |
| `/api/v1/workspaces` | Multi-Tenant Workspaces | Workspace CRUD, member invitations, RBAC role updates, audit log queries (`GET /:workspaceId/audit-logs`) |
| `/api/v1/youtube` | Channels & Quota | Google OAuth connect/callback, token refresh, channel sync, default channel switch, quota budget meter |
| `/api/v1/videos` | Content Pipeline & Upload | Video list/detail, Kanban stage transitions, resumable chunk upload, thumbnail upload, metadata patch, script CRUD, scheduled publish, publish-now |
| `/api/v1/assets` | Asset Library | Manage thumbnails, media clips, attach/detach to videos, enforce YouTube 2 MiB thumbnail guardrail |
| `/api/v1/comments` | Moderation Inbox | Sync comments, bulk/single triage, AI moderation queue, draft replies, approve/publish replies |
| `/api/v1/analytics` | Channel & Video Analytics | `GET /channel` (`7D`/`28D`/`90D` KPIs), `GET /videos/:videoId` (retention curves, drop-offs, traffic sources) |
| `/api/v1/ab-tests` | Split Testing | Create/start/rotate/conclude title & thumbnail A/B experiments with statistical significance |
| `/api/v1/competitors` | Competitor Intelligence | Track rival channels, sync VPH outlier videos, generate AI content gap briefs |
| `/api/v1/notifications` | Alerts & Preferences | In-app feed, unread count, mark read/dismiss, digest preferences, test alert dispatch |
| `/api/v1/settings` | Workspace Config & Keys | `GET /`, `PATCH /` preferences & quota reserves, `POST /api-keys`, `DELETE /api-keys/:keyId`, `PUT/DELETE /provider-secrets` |
| `/api/v1/reports` | CSV & PDF Exports | `GET /` history, `POST /export` (`CHANNEL_ANALYTICS`, `CONTENT_PIPELINE`, `COMPETITORS`, `AB_TESTS`), `GET /:reportId/download`, `DELETE /:reportId` |
| `/api/v1/playlists` | YouTube Playlists | List/create/update/delete playlists and manage playlist items |
| `/api/v1/jobs` | BullMQ & Scheduler | Queue metrics, cron schedules CRUD/run, DLQ list/retry, SSE live job/workspace streams |
| `/api/v1/ai` | LangGraph Multi-Agent | Run Research, Idea, Script, SEO, Thumbnail Brief, Calendar, Moderation, Reply, and Analytics agents; Brand Voice memory CRUD; Prompt Registry; Eval harness |
| `/api/v1/n8n` | n8n Orchestration | Inbound HMAC webhook receiver, workflow CRUD proxy, execution logs, failure replay, immutable version rollback, portable import/export |
| `/api/v1/public` | Public REST API | Scoped API-key authenticated automation endpoints & OpenAPI 3.0.3 docs |
| `/api/v1/mcp` | MCP Verification | `POST /auth/verify` session key verification for `@yt-studio/mcp-server` |

---

## 3. Public REST API (`/api/v1/public`) & API Keys

### 3.1 Authentication Headers
Create workspace API keys (`ytk_live_*`) in **Workspace Settings** (`/settings` or `POST /api/v1/settings/api-keys`). Plaintext tokens are revealed once at creation and stored as SHA-256 hashes. Present keys on Public REST API requests using either header:
- `Authorization: Bearer ytk_live_...`
- `x-api-key: ytk_live_...`

Optionally include `x-workspace-id` to assert tenant binding (mismatched workspace IDs fail with `403 FORBIDDEN`).

### 3.2 Scoped Permissions & RBAC
Each API key carries explicit `WorkspaceKeyScope` grants (`videos:read`, `videos:write`, `analytics:read`, `comments:moderate`, `webhooks:trigger`, `mcp:read`) AND inherits the effective workspace RBAC role of its creator (`VIEWER`, `EDITOR`, `ADMIN`, `OWNER`).

| Endpoint | Method | Auth / Scope | Description |
| :--- | :--- | :--- | :--- |
| `/api/v1/public/openapi.json` | `GET` | Public | Machine-readable OpenAPI 3.0.3 JSON specification |
| `/api/v1/public/docs` | `GET` | Public | Interactive HTML or JSON (`Accept: application/json`) catalog |
| `/api/v1/public/me` | `GET` | Valid API key | Inspect workspace ID, RBAC role, key prefix, and scopes |
| `/api/v1/public/channels` | `GET` | `videos:read` or `analytics:read` | List connected channels (OAuth tokens omitted) |
| `/api/v1/public/videos` | `GET` | `videos:read` | Paginated workspace videos filtered by status/channel/search |
| `/api/v1/public/videos/:videoId/metadata` | `PATCH` | `videos:write` + `EDITOR` | Patch title (`<=100`), description (`<=5000`), tags (`<=500`) |
| `/api/v1/public/videos/:videoId/schedule` | `POST` | `videos:write` + `EDITOR` | Schedule staged video publication timestamp |
| `/api/v1/public/analytics/channel` | `GET` | `analytics:read` | Workspace/channel analytics KPIs across `7D`/`28D`/`90D` |
| `/api/v1/mcp/auth/verify` | `POST` | Valid API key | Verify key context for `@yt-studio/mcp-server` sessions |

### 3.3 Usage Examples

```bash
# Inspect API key identity & scopes
curl -H "x-api-key: ytk_live_your_key" \
  http://localhost:4000/api/v1/public/me

# Update video metadata via Public API
curl -X PATCH \
  -H "Authorization: Bearer ytk_live_your_key" \
  -H "Content-Type: application/json" \
  -d '{"title":"Quota Circuit Breaker Architecture","tags":["youtube","quota"],"syncToYouTube":false}' \
  http://localhost:4000/api/v1/public/videos/<videoId>/metadata

# Download machine-readable OpenAPI 3.0.3 specification
curl http://localhost:4000/api/v1/public/openapi.json
```
