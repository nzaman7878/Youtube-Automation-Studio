# Database Architecture & Schema Specification

**Document Version:** 1.0.0  
**Datastores:** MongoDB 7.0 (Replica Set `rs0`) + Redis 7.2 (`appendonly yes`, `noeviction`)  
**Related Documents:** [ARCHITECTURE.md](ARCHITECTURE.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [SETUP.md](SETUP.md)

---

## 1. MongoDB Connection & Resilience

The Express API (`apps/api`) connects to MongoDB through the `DatabaseConnection` singleton (`apps/api/src/database/connection.ts`) backed by Mongoose 9.

- **Replica Set Mandate (`rs0`):** Multi-document ACID transactions (used for workspace quota reservations, billing updates, and atomic channel linking) require a replica set. Local Docker Compose automatically initializes `rs0` via `infra/docker/mongo-init.sh`.
- **Pool Tuning:** `maxPoolSize: 20`, `minPoolSize: 2`, `serverSelectionTimeoutMS: 5000`, `socketTimeoutMS: 45000`, `autoIndex` disabled in `production`.
- **Health Readiness:** `database.getState()` and `database.ping()` expose real-time connectivity states (`disconnected`, `connecting`, `connected`, `disconnecting`) to `GET /api/v1/health`.

---

## 2. Base Mongoose Patterns & Plugins

All domain models inherit standardized lifecycle behavior through shared plugins and `BaseRepository<T>` (`apps/api/src/repositories/base.repository.ts`):

### 2.1 `toJSONPlugin` (`apps/api/src/database/plugins/toJSON.plugin.ts`)
- Converts internal ObjectId `_id` to string `id` and removes `_id` and `__v`.
- Strips sensitive fields before serialization: `password`, `passwordHash`, `token`, `refreshToken`, `secret`, `encryptionKey`, `oauthAccessToken`, `oauthRefreshToken`.

### 2.2 `softDeletePlugin` (`apps/api/src/database/plugins/soft-delete.plugin.ts`)
- Injects indexed `isDeleted: Boolean` (default `false`) and `deletedAt: Date | null`.
- Attaches `pre` query hooks to `find`, `findOne`, `findOneAndUpdate`, and `countDocuments` to exclude soft-deleted documents unless `includeDeleted: true` is explicitly passed.
- Provides `doc.softDelete()`, `doc.restore()`, `Model.findDeleted()`, and `Model.restoreById(id)`.

### 2.3 `BaseRepository<T>`
Provides typed `findById`, `findOne`, `findMany` (capped pagination up to 100 items/page), `create`, `updateById`, `deleteById`, `softDeleteById`, `restoreById`, `count`, `exists`, and `withTransaction<R>(fn)` with automatic abort on exception.

---

## 3. Domain Collections & Entity Relationships

All MongoDB collections align with the Zod domain contracts exported from `@yt-studio/shared` (`packages/shared/src/schemas/`):

```mermaid
erDiagram
    WORKSPACE ||--o{ WORKSPACE_MEMBER : contains
    WORKSPACE ||--o{ CHANNEL : owns
    WORKSPACE ||--o{ AUDIT_LOG : records
    USER ||--o{ WORKSPACE_MEMBER : participates
    CHANNEL ||--o{ VIDEO : publishes
    CHANNEL ||--o{ AI_GENERATION_AUDIT : tracks
    VIDEO ||--o{ COMMENT : receives
    VIDEO ||--o{ AB_TEST : experiments
```

| Collection | Key Fields & Constraints | Primary Indexes |
| :--- | :--- | :--- |
| `users` | `email`, `name`, `role`, `status`, `emailVerified`, `profile` | `{ email: 1 }` (unique) |
| `workspaces` | `name`, `slug` (`^[a-z0-9-]+$`), `tier`, `ownerId`, `members[]`, `quotaConfig` | `{ slug: 1 }` (unique), `{ ownerId: 1 }` |
| `channels` | `workspaceId`, `youtubeChannelId` (`^UC[a-zA-Z0-9_-]{22}$`), `credentials` (AES-256-GCM), `quotaBudget` | `{ workspaceId: 1, youtubeChannelId: 1 }` (unique) |
| `videos` | `workspaceId`, `channelId`, `youtubeVideoId`, `status`, `metadata` (100-char title, 5000-char desc, 500-char tags) | `{ channelId: 1, status: 1 }`, `{ scheduledPublishTime: 1 }` |
| `ai_generation_audits` | `workspaceId`, `channelId`, `agentType`, `provider`, `model`, `promptSnapshot`, `tokenUsage`, `costMetrics` | `{ workspaceId: 1, createdAt: -1 }` |
| `comments` | `channelId`, `videoId`, `youtubeCommentId`, `category`, `moderationStatus`, `draftReply` | `{ videoId: 1, moderationStatus: 1 }`, `{ youtubeCommentId: 1 }` (unique) |
| `ab_tests` | `workspaceId`, `channelId`, `videoId`, `testType`, `status`, `variants[]`, `winnerVariantId` | `{ channelId: 1, status: 1 }` |
| `audit_logs` | `workspaceId`, `userId`, `action`, `targetType`, `targetId`, `ipAddress`, `metadata` | `{ workspaceId: 1, createdAt: -1 }` |

---

## 4. Redis Keyspaces & Durability

Redis (`infra/docker/redis.conf`) runs with `appendonly yes` (`appendfsync everysec`) and `maxmemory-policy noeviction` so BullMQ queue state and distributed locks are never evicted.

| Key Pattern | Purpose | TTL / Eviction Strategy |
| :--- | :--- | :--- |
| `bull:{queue}:*` | BullMQ jobs, delayed schedules, DLQ entries | Persistent (`noeviction`) |
| `quota:{workspaceId}:{YYYY-MM-DD}` | Atomic YouTube API unit counter (PST day) | 48h TTL |
| `cache:channel:{channelId}` | Cached YouTube channel metadata | 24h TTL |
| `cache:video:{videoId}` | Cached video metadata snapshot | 1h TTL |
| `rl:{scope}:{ipOrUser}` | API & auth rate-limiter sliding windows | Window-scoped TTL |
