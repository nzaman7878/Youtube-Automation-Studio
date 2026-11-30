# External Integrations — YouTube APIs & n8n

**Document Version:** 1.0.0  
**Related Documents:** [ARCHITECTURE.md](ARCHITECTURE.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [API.md](API.md)

---

## 1. Google Cloud OAuth 2.0 & YouTube APIs

YT Automation Studio integrates with three Google API surfaces:
1. **YouTube Data API v3:** Channel discovery, uploads playlist sync, video metadata updates, thumbnail uploads, resumable video uploads, and comment thread moderation.
2. **YouTube Analytics API:** Impressions, CTR, watch time, average view duration (AVD), and audience retention curves.
3. **YouTube Reporting API:** Bulk historical CSV reports for multi-channel agency aggregation.

### 1.1 OAuth Scopes & Token Security
- See [SETUP.md](SETUP.md) for the step-by-step Google Cloud Console project, consent screen, and OAuth credential provisioning guide.
- Scopes requested during channel connection (`ConnectChannelSchema`):
  - `https://www.googleapis.com/auth/youtube.readonly`
  - `https://www.googleapis.com/auth/youtube.upload`
  - `https://www.googleapis.com/auth/youtube.force-ssl`
  - `https://www.googleapis.com/auth/yt-analytics.readonly`
- All `access_token` and `refresh_token` payloads are encrypted at rest with **AES-256-GCM** (see [AUTH_SECURITY.md](AUTH_SECURITY.md)).

### 1.2 Quota Management & Circuit Breaker
Standard Google Cloud projects enforce a strict **10,000 units/day** quota resetting at midnight Pacific Time (PST/PDT):

| Operation | Quota Unit Cost | Policy & Caching Strategy |
| :--- | :--- | :--- |
| Resumable Video Upload (`videos.insert`) | `1,600` | Prioritized via reserved upload bucket |
| Search (`search.list`) | `100` | Avoided; replaced by `playlistItems.list` (`1` unit) |
| Write / Metadata / Thumbnail / Reply | `50` | Deduplicated with idempotency keys |
| Read List (`channels.list`, `videos.list`) | `1` | Cached in Redis (1h–24h TTL) & local MongoDB |

> [!IMPORTANT]
> When workspace consumption reaches **85%** (`8,500` units), the Redis-backed circuit breaker trips automatically, pausing non-critical polling (`429 QUOTA_EXCEEDED`) while preserving remaining units for scheduled video uploads.

### 1.3 YouTube API Services Compliance
- **Zero Fake Engagement:** No view/like/subscriber exchange, botting, or artificial metric inflation.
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
