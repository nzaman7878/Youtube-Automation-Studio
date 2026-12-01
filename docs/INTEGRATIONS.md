# External Integrations — YouTube APIs & n8n

**Document Version:** 2.0.0  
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

n8n runs in Docker (`yt-studio-n8n`, port `5678`) on the isolated `yt-network` bridge with persistent SQLite storage (`n8n_data`) and basic authentication.

```mermaid
sequenceDiagram
    participant API as Express API / Worker
    participant N8N as n8n Engine (Port 5678)
    participant Ext as External Tools (Discord, X, Notion)

    API->>N8N: POST Webhook (N8nWebhookPayload + HMAC Signature)
    N8N->>Ext: Execute Workflow Nodes
    Ext-->>N8N: Action Result
    N8N->>API: Signed Callback / Inbound Trigger
```

### 2.1 Webhook Event Catalog (`packages/shared/src/schemas/webhook.schema.ts`)
Outbound signed events (`N8nWebhookPayloadSchema`) carry `eventId`, `eventType`, `workspaceId`, `channelId`, `data`, ISO `timestamp`, and HMAC `signature`:
- Pipeline lifecycle: `video.drafted`, `video.scheduled`, `video.upload_started`, `video.upload_progress`, `video.published`, `video.failed`
- Moderation & engagement: `comment.received`, `comment.flagged`, `comment.replied`
- System & experiments: `quota.warning`, `quota.circuit_breaker`, `ab_test.concluded`

### 2.2 Backend as Source of Truth
n8n never connects directly to MongoDB or stores unencrypted Google OAuth tokens. All state transitions and YouTube API mutations flow exclusively through authenticated backend endpoints so RBAC, quota tracking, and audit logging remain enforced.
