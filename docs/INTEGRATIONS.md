# External Integrations — YouTube APIs & n8n

**Document Version:** 2.1.0  
**Related Documents:** [SETUP.md](SETUP.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [DATABASE.md](DATABASE.md) · [API.md](API.md)

---

## 1. Google Cloud OAuth 2.0 & YouTube APIs

YT Automation Studio integrates with three Google API surfaces via `YouTubeClientService` (`apps/api/src/services/youtube-client.service.ts`):
1. **YouTube Data API v3 (`surface: 'data'`, `https://www.googleapis.com/youtube/v3`):** Channel discovery, uploads & playlist sync, batch video hydration, metadata updates, playlist item ordering, scheduled publishing, and category lookup.
2. **YouTube Upload API v3 (`surface: 'upload'`, `https://www.googleapis.com/upload/youtube/v3`):** Resumable multi-chunk video uploads (`videos?uploadType=resumable`) and custom thumbnail binary uploads (`thumbnails/set?uploadType=media`).
3. **YouTube Analytics API (`surface: 'analytics'`, `https://youtubeanalytics.googleapis.com/v2`):** Reporting surface reserved for channel watch-time, CTR, and retention ingestion.

### 1.1 OAuth 2.0 Connect Flow, Scopes & Token Lifecycle
- See [SETUP.md](SETUP.md) for Google Cloud Console setup, redirect URI allowlisting, and OAuth credential configuration.
- Requested scopes (`YOUTUBE_OAUTH_SCOPES` in `packages/shared/src/config/index.ts`):
  - `https://www.googleapis.com/auth/youtube.readonly`
  - `https://www.googleapis.com/auth/youtube.upload`
  - `https://www.googleapis.com/auth/youtube.force-ssl`
  - `https://www.googleapis.com/auth/yt-analytics.readonly`

```mermaid
sequenceDiagram
    participant User as Workspace Admin
    participant API as Express API (/api/v1/youtube)
    participant Google as Google OAuth 2.0
    participant DB as MongoDB (channels)

    User->>API: POST /oauth2/connect (CHANNEL_CONNECT)
    API->>API: Sign 10-min HMAC state (workspaceId, userId, nonce)
    API-->>User: Authorization URL (access_type=offline, prompt=consent)
    User->>Google: Approve YouTube Scopes
    Google-->>User: Redirect /oauth2/callback?code=...&state=...
    User->>API: POST /oauth2/callback { code, state }
    API->>Google: Exchange code for access_token & refresh_token
    API->>Google: GET /youtube/v3/channels?mine=true
    API->>API: Verify workspace SubscriptionTier channel limit
    API->>DB: Encrypt tokens (AES-256-GCM) & upsert ChannelModel
    API-->>User: Sanitized Channel payload + AuditLog (CONNECT)
```

- **Token Security & Automatic Refresh (`ChannelTokenService`):**
  - `accessTokenEncrypted` and `refreshTokenEncrypted` are encrypted at rest with **AES-256-GCM** ([AUTH_SECURITY.md](AUTH_SECURITY.md)) and excluded from JSON responses via `select: false` and `toJSONPlugin`.
  - Tokens within `5` minutes of expiry (`DEFAULT_EXPIRY_BUFFER_MS`) are proactively refreshed before upstream calls.
  - On upstream `401 Unauthorized`, `YouTubeClientService` forces a single-shot token refresh and retries transparently without exhausting the transient retry budget.
  - If Google rejects a refresh grant (revoked access / `invalid_grant`), `handleUpstreamAuthFailure` marks `syncStatus: 'ERROR'` and `isActive: false`, records a disconnect audit event, and raises `OAuthTokenRevokedError` (`401`).
  - Disconnecting a channel (`DELETE /api/v1/youtube/channels/:channelId`) best-effort revokes the upstream token with Google and soft-deletes the local channel record.

### 1.2 Resilient HTTP Wrapper & Quota Tracker
- **Transient Fault Handling (`DEFAULT_YOUTUBE_RETRY_POLICY`):**
  - Retries `429`, `5xx`, transient `403` rate-limit reasons (`rateLimitExceeded`, `userRateLimitExceeded`, `servingLimitExceeded`), timeouts, and network faults up to `maxRetries: 3` times (`timeoutMs: 15000`) using `Retry-After` headers when supplied or jittered exponential backoff (`baseDelayMs: 300`, `maxDelayMs: 10000`).
- **Workspace Quota Ledger & Upload Reservation (`QuotaTrackerService`):**
  - Enforces YouTube's **10,000 units/day** default budget resetting daily at **00:00 America/Los_Angeles (PST/PDT)** via atomic Redis Lua (`RedisQuotaStore`) or `InMemoryQuotaStore`.
  - **Circuit Breaker:** When non-upload consumption hits **`85%`** (or general headroom excluding reserved upload units is exhausted), standard read/polling requests halt cleanly (`429 QUOTA_EXCEEDED`) and log a once-per-day `CIRCUIT_BREAKER_TRIGGERED` audit event.
  - **Upload Reservation:** `6,000` units are protected for `CRITICAL_UPLOAD` operations (`surface: 'upload'` or cost ≥ `1,600`), ensuring scheduled uploads can complete even after general polling is paused.

| Operation | Quota Cost | Priority & Caching / Batching Strategy |
| :--- | :--- | :--- |
| Resumable Video Upload Initiation (`POST /upload/youtube/v3/videos`) | `1,600` | `CRITICAL_UPLOAD`; charged once at session creation |
| Chunk PUT / Resume Offset Probe (`PUT <sessionUri>`) | `0` | Streamed directly to Google's upload session URI |
| Search (`search.list`) | `100` | Avoided; replaced by `playlistItems.list` (`1` unit) |
| Mutations (Playlist CRUD/Items, Metadata, Thumbnails, Schedule) | `50` | Validated locally pre-flight; local drafts incur `0` units |
| Read Lists (`channels.list`, `videos.list`, `playlists.list`, `videoCategories.list`) | `1` | Up to 50 video IDs per `videos.list` batch; Redis cache-aside (`1h` TTL) |

### 1.3 Channel Sync, Video Sync & Cache-Aside Layer
- **Channel Sync (`ChannelSyncService`):** Updates channel snippet/statistics, discovers the channel's `uploads` playlist ID, and paginates `playlistItems.list` (`1` quota unit per 50-item page) while transitioning `syncStatus` (`SYNCING -> IDLE` or `ERROR`).
- **Video Batch Sync & Cache (`VideoSyncService` & `VideoCacheService`):**
  - Chunks discovered upload video IDs into batches of `50` (`YOUTUBE_VIDEOS_BATCH_SIZE`), calling `/videos?part=snippet,contentDetails,status,statistics` (`1` unit per batch), parsing ISO-8601 durations (`PT#H#M#S`), mapping `SCHEDULED` vs `PUBLISHED`, and upserting `VideoModel` ([DATABASE.md](DATABASE.md)).
  - Reads via `GET /api/v1/videos/:videoId` resolve cache-first from Redis key `cache:video:{videoId}` (`1h` / `3600s` TTL) with strict `workspaceId` verification on every cached entry, or bypass cache when `?refresh=true` is supplied.

### 1.4 Resumable Video Upload, Metadata, Thumbnails & Scheduled Publishing
- **Resumable Video Upload (`VideoUploadService`):**
  - Initiates a YouTube upload session (`X-Upload-Content-Length`, `X-Upload-Content-Type`, 256 GB max), persists progress metadata on `VideoModel.resumableUpload`, and strips Google's signed `sessionUri` from API JSON responses.
  - Intermediate chunks validate **256 KiB (`262,144` bytes)** alignment; intermediate `PUT` requests accept HTTP **`308 Resume Incomplete`** and track `Range: bytes=0-<end>`. Interrupted transfers probe remote byte offsets using `Content-Range: bytes */<totalBytes>`.
- **Metadata Updates & Categories (`VideoMetadataService`):**
  - Merges partial edits (`title`, `description`, `tags`, `categoryId`, `privacyStatus`, `defaultLanguage`, `defaultAudioLanguage`) against stored metadata before issuing `PUT /videos?part=snippet[,status]`, ensuring YouTube's full-replacement `snippet` semantics never wipe untouched descriptions or tags.
  - Enforces YouTube constraints (title ≤ `100` chars, description ≤ `5,000` chars, comma-joined tags ≤ `500` chars, numeric `categoryId`). Local drafts or `syncToYouTube: false` edits incur `0` quota units.
- **Custom Thumbnails (`VideoThumbnailService`):**
  - Inspects binary PNG (`IHDR`) and JPEG (`SOF0`/`SOF2`) magic bytes and enforces YouTube's **`2 MiB`** (`2,097,152` bytes) limit pre-flight before consuming `50` units on `POST /upload/youtube/v3/thumbnails/set?uploadType=media`.
- **Scheduled Publishing (`VideoPublishService`):**
  - Scheduling requires a future timestamp (`>= 60` seconds ahead) and enforces YouTube's constraint of `privacyStatus: 'private'` alongside `status.publishAt`.
  - Supports chronological schedule listing (`GET /api/v1/videos/scheduled`), cancellation (`DELETE /api/v1/videos/:videoId/schedule`), immediate publishing (`POST /api/v1/videos/:videoId/publish`), and automated/manual due-schedule dispatch (`POST /api/v1/videos/schedule/dispatch`) guarded by `Permission.VIDEO_PUBLISH`.

### 1.5 Implemented YouTube, Video & Playlist API Endpoints

| Route | Method | RBAC Permission | Summary |
| :--- | :--- | :--- | :--- |
| `/api/v1/youtube/oauth2/connect` | `POST` | `CHANNEL_CONNECT` | Generate signed Google OAuth consent URL |
| `/api/v1/youtube/oauth2/callback` | `GET` / `POST` | Public / `CHANNEL_CONNECT` | Handle OAuth callback or exchange code + state |
| `/api/v1/youtube/channels` | `GET` | `CHANNEL_READ` | List connected workspace channels |
| `/api/v1/youtube/channels/sync-all` | `POST` | `VIDEO_WRITE` | Sync all active channels in workspace |
| `/api/v1/youtube/channels/:channelId` | `GET` / `PATCH` / `DELETE` | `CHANNEL_READ` / `CHANNEL_CONNECT` | Inspect, configure settings/budget, or disconnect channel |
| `/api/v1/youtube/channels/:channelId/sync` | `POST` | `VIDEO_WRITE` | Sync channel metadata and uploads playlist |
| `/api/v1/youtube/channels/:channelId/uploads` | `GET` | `CHANNEL_READ` | List paginated uploads playlist items |
| `/api/v1/youtube/channels/:channelId/default` | `POST` | `CHANNEL_CONNECT` | Mark channel as workspace default |
| `/api/v1/youtube/channels/:channelId/refresh-token` | `POST` | `CHANNEL_CONNECT` | Force OAuth access token refresh |
| `/api/v1/youtube/quota` | `GET` | `CHANNEL_READ` | Read live workspace PST quota usage & circuit-breaker state |
| `/api/v1/youtube/quota/budget` | `PATCH` | `WORKSPACE_UPDATE` | Update daily limit, reserved upload units, or threshold |
| `/api/v1/videos` | `GET` | `VIDEO_READ` | Paginated workspace video list (status, privacy, search) |
| `/api/v1/videos/categories` | `GET` | `VIDEO_READ` | List assignable YouTube video categories |
| `/api/v1/videos/scheduled` | `GET` | `VIDEO_READ` | List chronologically ordered scheduled videos |
| `/api/v1/videos/schedule/dispatch` | `POST` | `VIDEO_PUBLISH` | Publish due scheduled videos |
| `/api/v1/videos/sync` | `POST` | `VIDEO_WRITE` | Batch-sync up to 50 video IDs per `/videos` API call |
| `/api/v1/videos/upload/initiate` | `POST` | `VIDEO_WRITE` | Create YouTube resumable upload session (`1,600` units) |
| `/api/v1/videos/:videoId` | `GET` | `VIDEO_READ` | Cache-first single video lookup (`?refresh=true` supported) |
| `/api/v1/videos/:videoId/upload/chunk` | `PUT` | `VIDEO_WRITE` | Stream raw binary or base64 upload chunk (`308`/`200`) |
| `/api/v1/videos/:videoId/upload/status` | `GET` | `VIDEO_READ` | Probe remote YouTube byte offset (`Content-Range: bytes */N`) |
| `/api/v1/videos/:videoId/metadata` | `PATCH` | `VIDEO_WRITE` | Partial update merged into full YouTube `snippet`/`status` |
| `/api/v1/videos/:videoId/thumbnail` | `PUT` | `VIDEO_WRITE` | Validate (PNG/JPEG ≤ `2 MiB`) and set custom thumbnail |
| `/api/v1/videos/:videoId/schedule` | `POST` / `DELETE` | `VIDEO_PUBLISH` | Schedule future `publishAt` or cancel active schedule |
| `/api/v1/videos/:videoId/publish` | `POST` | `VIDEO_PUBLISH` | Publish video immediately (`public` or `unlisted`) |
| `/api/v1/playlists` | `GET` / `POST` | `VIDEO_READ` / `VIDEO_WRITE` | List local playlists or create playlist on YouTube |
| `/api/v1/playlists/sync` | `POST` | `VIDEO_WRITE` | Sync channel playlists and ordered items |
| `/api/v1/playlists/:playlistId` | `GET` / `PATCH` / `DELETE` | `VIDEO_READ` / `VIDEO_WRITE` | Read, update, or soft-delete playlist remotely & locally |
| `/api/v1/playlists/:playlistId/items` | `POST` | `VIDEO_WRITE` | Insert video (`videoId` or `youtubeVideoId`) into playlist |
| `/api/v1/playlists/:playlistId/items/:itemId` | `PATCH` / `DELETE` | `VIDEO_WRITE` | Reorder item position or remove item from playlist |

### 1.6 YouTube API Services Compliance
- **Zero Fake Engagement:** No view, like, or subscriber exchange, botting, or artificial metric inflation.
- **Human-in-the-Loop Replies:** AI-drafted comment replies default to `PENDING_APPROVAL` and require explicit human approval before publishing.

---

## 2. Self-Hosted n8n Automation Integration

YT Automation Studio integrates a hardened, self-hosted **n8n** workflow automation engine (`infra/docker` / `docker-compose.yml`) behind an authenticated backend orchestration layer (`apps/api/src/routes/n8n.routes.ts` mounted at `/api/v1/n8n`).

```mermaid
sequenceDiagram
    participant API as Express API / Worker
    participant N8N as n8n Engine (Port 5678)
    participant Ext as External Apps (X, Discord, Slack, Notion)

    API->>N8N: POST /webhook/<path> (N8nWebhookPayload + HMAC-SHA256, 429/5xx Backoff Retry)
    N8N->>Ext: Execute Node Workflow & YtStudioAction Calls
    Ext-->>N8N: Action Result
    N8N->>API: POST /api/v1/n8n/webhooks/inbound (HMAC-SHA256 Signed Callback)
    API->>N8N: Sync Executions, Replay Failed Deliveries, Rollback Versions, Import/Export
```

### 2.1 Container Deployment, Isolation & Security Hardening
- Configured in `docker-compose.yml` using a pinned image (`n8nio/n8n:${N8N_IMAGE_TAG:-1.80.3}`) on the private `yt-network` Docker bridge with persistent volume `n8n_data` mounted at `/home/node/.n8n` and read-only workflow template/extension mounts (`./infra/n8n`, `./packages/n8n-nodes-yt-studio` → `/home/node/.n8n/custom/n8n-nodes-yt-studio`).
- Security controls enforced on the n8n container and checked via `infra/docker/validate-compose.mjs` (`pnpm run test:compose`):
  - `security_opt: [no-new-privileges:true]` and basic auth protection (`N8N_BASIC_AUTH_ACTIVE=true`).
  - `N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS=true`, `N8N_PUBLIC_API_SWAGGERUI_DISABLED=true`, `N8N_DIAGNOSTICS_ENABLED=false`, `N8N_VERSION_NOTIFICATIONS_ENABLED=false`, and `N8N_PERSONALIZATION_ENABLED=false`.
  - `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` and `N8N_RESTRICT_FILE_ACCESS_TO=/home/node/.n8n/storage`.
  - `NODES_EXCLUDE=["n8n-nodes-base.executeCommand","n8n-nodes-base.readWriteFile","n8n-nodes-base.localFileTrigger"]` enforced both in runtime configuration and at API ingestion (`N8nWorkflowService` `assertSafeWorkflowNodes`).
  - Execution data retention enabled via `EXECUTIONS_DATA_PRUNE=true` (default `168` hours via `EXECUTIONS_DATA_MAX_AGE`).
- `N8nClientService` (`apps/api/src/services/n8n-client.service.ts`) restricts API calls to relative paths, injects `X-N8N-API-KEY`, rejects URL-embedded basic-auth credentials, applies explicit request timeouts (`timeoutMs`), and exposes redacted posture checks via `GET /api/v1/n8n/status` and `GET /api/v1/n8n/health` ([AUTH_SECURITY.md](AUTH_SECURITY.md)).

### 2.2 Bi-Directional Webhook Contract, HMAC Signing & Idempotency
Defined in `packages/shared/src/schemas/webhook.schema.ts` and `packages/shared/src/utils/webhook-signature.ts`:
- **Canonical Headers (`N8N_WEBHOOK_HEADERS`):**
  - `x-yt-studio-signature`: HMAC-SHA256 digest (`sha256=<64-hex>`) computed over `<timestamp>.<rawJsonBody>`.
  - `x-yt-studio-timestamp`: ISO-8601 UTC timestamp (or epoch seconds/ms) enforced against a **`300_000` ms (`5` minute)** replay window (`DEFAULT_WEBHOOK_REPLAY_WINDOW_MS`).
  - `x-yt-studio-event-id`: UUID event identifier matching payload `eventId`.
  - `x-yt-studio-delivery-id` and `x-yt-studio-workspace-id`: delivery correlation and tenant scoping metadata.
- **Constant-Time Verification & Idempotency:** Incoming callbacks at `POST /api/v1/n8n/webhooks/inbound` validate signatures with timing-safe comparison (`verifyWebhookSignature`), reject tampered/expired payloads (recording `AuditAction.REJECT`), and deduplicate duplicate deliveries in `WebhookDeliveryModel` per `(workspaceId, direction, eventId)`.
- **Outbound Event Catalog (`WebhookEventTypeSchema`, 16 events):**
  - **Video Lifecycle:** `video.drafted`, `video.scheduled`, `video.upload_started`, `video.upload_progress`, `video.published`, `video.failed`
  - **Comments & Moderation:** `comment.received`, `comment.flagged`, `comment.replied`
  - **Quota & Reliability:** `quota.warning`, `quota.circuit_breaker`, `job.dead_lettered`
  - **Agents, Schedules & Experiments:** `agent.run_completed`, `agent.approval_required`, `schedule.triggered`, `ab_test.concluded`
- **Inbound Actions (`N8nInboundActionEnum`):** `TRIGGER_AGENT`, `INGEST_TREND_TOPIC`, `SYNC_CHANNEL`, `SCHEDULE_DRAFT`, `NOTIFY_WORKSPACE`.

### 2.3 Trigger Subscriptions, Curated Template Library & Live Workflow CRUD
- **Event Triggers (`N8nTriggerDispatcherService`):** Workspace-scoped `N8nTriggerSubscriptionModel` rules bind selected `eventTypes` (and optional `channelId`) to target n8n webhook paths and dispatch signed outbound payloads when platform events fire.
- **Curated Template Library (`N8nTemplateService`):** Ships **6** built-in parameterized templates ready for validation and instantiation (`POST /api/v1/n8n/templates/:templateId/instantiate`):

| Template ID | Category | Default Trigger Events | Default Webhook Path |
| :--- | :--- | :--- | :--- |
| `auto-tweet-new-video` | `DISTRIBUTION` | `video.published` | `webhook/yt-studio-auto-tweet` |
| `discord-video-milestone-alert` | `ANALYTICS` | `video.published`, `ab_test.concluded` | `webhook/yt-studio-discord-alerts` |
| `slack-negative-comment-escalation` | `MODERATION` | `comment.flagged` | `webhook/yt-studio-comment-escalation` |
| `new-video-ai-seo-packaging` | `PRODUCTION` | `video.drafted` | `webhook/yt-studio-new-video-seo` |
| `scheduled-content-pipeline-digest` | `PRODUCTION` | `video.scheduled`, `schedule.triggered` | `webhook/yt-studio-schedule-tracker` |
| `quota-circuit-breaker-ops-alert` | `OPERATIONS` | `quota.warning`, `quota.circuit_breaker`, `job.dead_lettered` | `webhook/yt-studio-ops-escalation` |

- **Live Workflow CRUD & Tier Quotas (`N8nWorkflowService`):**
  - Enforces workspace workflow limits via `WORKSPACE_WORKFLOW_LIMITS` (`STARTER: 2`, `PRO: 10`, `AGENCY`/`ENTERPRISE`: unlimited), raising `403 WORKFLOW_LIMIT_REACHED` when exceeded.
  - Validates every node against `EXCLUDED_N8N_NODE_TYPES` before calling `/api/v1/workflows`, synchronizes `activate`/`deactivate` transitions with linked trigger subscriptions, and persists `N8nWorkflowModel` snapshots in MongoDB ([DATABASE.md](DATABASE.md)).

### 2.4 Execution Run History, Scrubbed Node Logs & Web UI Inspector
- **Execution Sync (`N8nExecutionService`):** Polls `GET /api/v1/executions?includeData=true` and strictly filters executions to workflows owned by the requesting `workspaceId`.
- **Token-Scrubbed Node Step Logs:** Extracts per-node timings and step statuses (`SUCCEEDED`, `FAILED`, `RUNNING`, `SKIPPED`) while redacting credentials/API keys via `redactSensitiveTokens` before storing `N8nExecutionLogModel`.
- **In-App Viewer:** Rendered at `/automation/runs` (`AutomationRunsPage.tsx`) with status metrics, search/filter controls, per-node trace breakdown, manual sync refresh, and one-click retry for failed executions.

### 2.5 Custom Platform Nodes & Encrypted Credential Provisioning
- **Custom Node Extension Package (`@yt-studio/n8n-nodes`):** Registered via `YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST` (`n8nNodesApiVersion: 1`) and surfaced at `GET /api/v1/n8n/nodes/custom`:
  - `YtStudioApi` credential (`baseUrl`, `apiKey`, `webhookSecret`, `defaultWorkspaceId`)
  - `YtStudioAction` node (resources: `video`, `agent`, `channel`, `analytics`)
  - `YtStudioTrigger` node (platform event listener)
- **Encrypted Credential Store (`N8nCredentialService`):** Encrypts API keys and webhook secrets at rest in `N8nCredentialModel` using **AES-256-GCM** (`TokenEncryptionService`), returns only redacted fingerprints (`keyFingerprint`) and scopes provisioning/deletion against `/api/v1/credentials` to the active workspace.

### 2.6 Failure Handling, Exponential Backoff Retries & Replay Recovery
- **Bounded Outbound Retries (`N8nWebhookService`):** `dispatchOutboundEvent` retries transient **`429`**, **`5xx`**, and network failures with exponential backoff (up to `defaultMaxRetries: 2`, i.e., `3` attempts) while failing fast after `1` attempt on non-retryable `4xx` responses. Payload data (`payloadData`) is stored on `WebhookDeliveryModel` for safe replay.
- **Webhook Delivery Replay:**
  - Single replay (`POST /api/v1/n8n/webhooks/deliveries/:deliveryId/replay`) re-signs preserved `eventId` payloads with a fresh timestamp, increments `replayCount`, updates `lastReplayedAt`, rejects `INBOUND` records (`400`), and blocks already-succeeded deliveries (`409 Conflict`).
  - Batch recovery (`POST /api/v1/n8n/webhooks/deliveries/replay-failed`) replays failed outbound deliveries filtered by optional `eventType` and `limit`.
- **Execution Retry:** `POST /api/v1/n8n/executions/:executionId/retry` calls `POST /api/v1/executions/:n8nExecutionId/retry` for `FAILED` or `CANCELED` runs (rejecting active/succeeded runs with `409 Conflict`) and links the new log via `retriedFromExecutionId` and `retryCount`.

### 2.7 Workflow Versioning, Rollback & Portable Import/Export
- **Immutable Version History:** `N8nWorkflowModel` stores `currentVersion` and an append-only `versions` array tracking every `CREATE`, `UPDATE`, `ROLLBACK`, and `IMPORT` change snapshot with changelog metadata (`GET /api/v1/n8n/workflows/:workflowId/versions`).
- **Non-Destructive Rollback:** `POST /api/v1/n8n/workflows/:workflowId/rollback` validates `targetVersion`, checks `EXCLUDED_N8N_NODE_TYPES`, pushes the restored graph to n8n via `PUT`, aligns `activate`/`deactivate` state and triggers, and records a new monotonic forward version (`source: 'ROLLBACK'`).
- **Portable Import/Export:**
  - `GET /api/v1/n8n/workflows/:workflowId/export` generates a `yt-studio-n8n-workflow/v1` bundle containing portable `n8nJson` plus optional `versions`, stripping `credentials` keys and scrubbing token strings via `redactSensitiveTokens`.
  - `POST /api/v1/n8n/workflows/import` accepts either a `yt-studio-n8n-workflow/v1` `bundle` or raw `n8nJson`, enforces workspace tier limits and blocked-node checks, creates the live n8n workflow, optionally preserves version lineage (`preserveVersionHistory`), and binds triggers.

### 2.8 Implemented n8n Automation API Endpoints

All authenticated routes require workspace membership headers (`x-workspace-id`) and RBAC enforcement ([API.md](API.md)).

| Route | Method | Auth / RBAC Permission | Summary |
| :--- | :--- | :--- | :--- |
| `/api/v1/n8n/status` | `GET` | `WORKFLOW_READ` | Inspect redacted n8n configuration & security posture |
| `/api/v1/n8n/health` | `GET` | `WORKFLOW_MANAGE` | Actively probe live n8n instance health |
| `/api/v1/n8n/webhooks/inbound` | `POST` | HMAC-SHA256 + `5m` Replay Window | Receive idempotent signed callbacks from n8n |
| `/api/v1/n8n/webhooks/dispatch` | `POST` | `WORKFLOW_MANAGE` | Dispatch signed outbound event with `429`/`5xx` backoff |
| `/api/v1/n8n/webhooks/deliveries` | `GET` | `WORKFLOW_READ` | List workspace webhook delivery logs & status |
| `/api/v1/n8n/webhooks/deliveries/replay-failed` | `POST` | `WORKFLOW_MANAGE` | Batch-replay failed outbound webhook deliveries |
| `/api/v1/n8n/webhooks/deliveries/:deliveryId/replay` | `POST` | `WORKFLOW_MANAGE` | Re-sign & replay single failed outbound delivery |
| `/api/v1/n8n/triggers` | `GET` / `POST` | `WORKFLOW_READ` / `WORKFLOW_MANAGE` | List or create event trigger subscriptions |
| `/api/v1/n8n/triggers/:subscriptionId` | `PATCH` / `DELETE` | `WORKFLOW_MANAGE` | Update or soft-delete a trigger subscription |
| `/api/v1/n8n/triggers/emit` | `POST` | `WORKFLOW_MANAGE` | Manually emit a workspace event to matching triggers |
| `/api/v1/n8n/templates` | `GET` | `WORKFLOW_READ` | List/filter curated built-in n8n workflow templates |
| `/api/v1/n8n/templates/:templateId` | `GET` | `WORKFLOW_READ` | Inspect template schema, parameters, and blueprint |
| `/api/v1/n8n/templates/:templateId/instantiate` | `POST` | `WORKFLOW_MANAGE` | Parameterize & validate template workflow JSON |
| `/api/v1/n8n/workflows` | `GET` / `POST` | `WORKFLOW_READ` / `WORKFLOW_MANAGE` | List or create workspace workflows (tier-checked) |
| `/api/v1/n8n/workflows/import` | `POST` | `WORKFLOW_MANAGE` | Import workflow from portable bundle or raw n8n JSON |
| `/api/v1/n8n/workflows/:workflowId` | `GET` / `PUT` / `DELETE` | `WORKFLOW_READ` / `WORKFLOW_MANAGE` | Inspect, update (`+1` version), or delete workflow |
| `/api/v1/n8n/workflows/:workflowId/versions` | `GET` | `WORKFLOW_READ` | List immutable workflow version snapshots |
| `/api/v1/n8n/workflows/:workflowId/rollback` | `POST` | `WORKFLOW_MANAGE` | Restore workflow state from target version |
| `/api/v1/n8n/workflows/:workflowId/export` | `GET` | `WORKFLOW_READ` | Export scrubbed portable `yt-studio-n8n-workflow/v1` bundle |
| `/api/v1/n8n/workflows/:workflowId/activate` | `POST` | `WORKFLOW_MANAGE` | Activate workflow in n8n and enable linked trigger |
| `/api/v1/n8n/workflows/:workflowId/deactivate` | `POST` | `WORKFLOW_MANAGE` | Deactivate workflow in n8n and pause linked trigger |
| `/api/v1/n8n/executions` | `GET` | `WORKFLOW_READ` | List paginated workspace execution logs & metrics |
| `/api/v1/n8n/executions/sync` | `POST` | `WORKFLOW_MANAGE` | Sync tenant-owned executions & node logs from n8n |
| `/api/v1/n8n/executions/:executionId` | `GET` | `WORKFLOW_READ` | Inspect single execution log (`?refresh=true` supported) |
| `/api/v1/n8n/executions/:executionId/retry` | `POST` | `WORKFLOW_MANAGE` | Retry `FAILED`/`CANCELED` execution in n8n |
| `/api/v1/n8n/workflows/:workflowId/executions` | `GET` | `WORKFLOW_READ` | List execution history scoped to one workflow |
| `/api/v1/n8n/nodes/custom` | `GET` | `WORKFLOW_READ` | Inspect `@yt-studio/n8n-nodes` extension manifest |
| `/api/v1/n8n/credentials` | `GET` / `POST` | `WORKFLOW_READ` / `WORKFLOW_MANAGE` | List masked credentials or provision AES-GCM encrypted entry |
| `/api/v1/n8n/credentials/:credentialId` | `DELETE` | `WORKFLOW_MANAGE` | Revoke & delete provisioned n8n credential |

### 2.9 Backend as Source of Truth
n8n never connects directly to MongoDB, Redis, or unencrypted Google OAuth tokens. All state mutations, AI agent dispatches, YouTube Data API calls, and approval gates execute exclusively through authenticated Express API endpoints so RBAC, quota limits, and audit logging remain authoritative.
