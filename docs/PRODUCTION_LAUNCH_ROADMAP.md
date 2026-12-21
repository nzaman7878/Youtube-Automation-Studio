# Production Launch Roadmap, Legal Disclosures & YouTube API Compliance

**Document Version:** 1.1.0  
**Related Documents:** [PRODUCTION_GO_LIVE_SIGNOFF.md](PRODUCTION_GO_LIVE_SIGNOFF.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [INTEGRATIONS.md](INTEGRATIONS.md) · [API.md](API.md) · [TESTING.md](TESTING.md) · [DEBUGGING.md](DEBUGGING.md) · [PRD.md](PRD.md)

---

## 1. Pre-Production Milestones (Phases 99–110)

| Milestone | Scope | Implemented Artifacts & Verification Gate |
| :--- | :--- | :--- |
| **Quality Hardening (99–104)** | Unit/integration coverage (`>= 85%`), `MongoMemoryServer` integration, Playwright E2E, quota stress tests, dependency audit, `TESTING.md` & `DEBUGGING.md` | `pnpm run test:coverage`, `pnpm run test:integration`, `pnpm run test:e2e`, `pnpm run test:stress`, `pnpm run audit:security` |
| **Production Infra & Secrets (105)** | Multi-stage non-root Dockerfiles, `docker-compose.prod.yml` with `/run/secrets/*` mounts, `*_FILE` secret resolution, production secret guardrails | `pnpm run test:compose`, `resolveSecretFiles`, `assertProductionSecrets` |
| **Observability & DR (106–107)** | Structured Pino logs, `/api/v1/health/live|ready|metrics`, Prometheus scrape/alert rules, `SystemAlertService`, `backup.sh` / `restore.sh`, RPO/RTO runbook | `pnpm run test:backup`, `monitoring-observability.test.ts`, `backup-disaster-recovery.test.ts` |
| **Billing & Usage Limits (108)** | 4-tier `PLAN_CATALOG` (`STARTER`, `PRO`, `AGENCY`, `ENTERPRISE`), `/api/v1/billing/plans|usage|plan`, RBAC + `QuotaExceededError` gates | `billing-plans.test.ts` |
| **Legal, Compliance & Go-Live (109–110)** | Privacy Policy, Terms of Service, Google API Limited Use disclosure, YouTube OAuth verification & quota audit prep, Go-Live signoff | Completed [PRODUCTION_GO_LIVE_SIGNOFF.md](PRODUCTION_GO_LIVE_SIGNOFF.md) |

---

## 2. Privacy Policy & Google API User Data Compliance

### 2.1 Data Collected & Purpose
- **Account & Workspace Data:** User email, display name, hashed password (`scrypt` / `bcrypt`), workspace roles, and immutable audit logs.
- **YouTube OAuth Tokens:** Encrypted `accessToken` and `refreshToken` stored strictly with **AES-256-GCM** (`TOKEN_ENCRYPTION_KEY_HEX`) in MongoDB (`channels`), decrypted only in memory during authorized YouTube Data/Analytics API calls.
- **Channel & Video Telemetry:** Channel metadata, video drafts, scripts, scheduled publish timestamps, comment moderation queues, and analytics snapshots synced for creator-authorized workspaces.
- **AI Generation Inputs/Outputs:** Prompts, research briefs, scripts, SEO metadata, and thumbnail briefs persisted per workspace for creator review.

### 2.2 Google API Services User Data Policy ("Limited Use")
YouTube Automation Studio's use and transfer to any other app of information received from Google APIs strictly adheres to the **Google API Services User Data Policy**, including the **Limited Use** requirements:
1. Google user data is used solely to provide and improve creator-facing channel management, scheduling, analytics, and moderation features requested by the authenticated workspace.
2. Google user data is **never** sold, transferred to data brokers, used for targeted advertising, or used to train generalized third-party AI models.
3. Human access to stored OAuth tokens is prohibited; tokens remain encrypted at rest and redacted from Pino structured logs (`logger/index.ts`).

### 2.3 Retention, Revocation & Deletion
- Creators can disconnect any channel immediately via `POST /api/v1/youtube/channels/:channelId/disconnect` or revoke access directly in their Google Account Security settings, which deletes stored OAuth credentials and stops all scheduled sync/upload jobs.
- Workspace soft-deletes and scheduled purges remove associated channel records, AI artifacts, and API keys; backups age out automatically under the configured `RETENTION_DAYS` policy (`14` days default).

---

## 3. Terms of Service (ToS) & Acceptable Use

1. **YouTube Terms Binding:** By connecting a YouTube channel, users explicitly acknowledge and agree to be bound by the **YouTube Terms of Service** (`https://www.youtube.com/t/terms`) and **Google Privacy Policy** (`https://policies.google.com/privacy`).
2. **Prohibited Automation & Anti-Spam:** Workspaces must not use automation workflows, n8n integrations, or AI reply drafting to generate spam, misleading metadata, artificial engagement (fake views/likes/comments), or copyright-infringing uploads.
3. **Human-in-the-Loop Responsibility:** Creators retain sole editorial and legal responsibility for all published videos, metadata, thumbnails, and approved comment replies. Automated AI replies require explicit human approval (`PENDING_APPROVAL` -> `APPROVED`) before posting.
4. **Subscription Plans & Quotas:** Usage is governed by workspace tier limits (`STARTER`, `PRO`, `AGENCY`, `ENTERPRISE`) enforced via `/api/v1/billing/usage` and daily YouTube API quota guardrails.

---

## 4. YouTube API Services Compliance & Quota Audit Prep

Before submitting the **YouTube Data API v3 Quota Extension** and **Google OAuth App Verification** forms:

### 4.1 Restricted & Sensitive OAuth Scope Justifications
| Scope | Why Required | User-Facing Screen / Flow |
| :--- | :--- | :--- |
| `https://www.googleapis.com/auth/youtube.upload` | Resumable multi-chunk video & custom thumbnail uploads | `/upload` Studio & scheduled publish worker |
| `https://www.googleapis.com/auth/youtube.readonly` | Channel hydration (`channels.list`) and upload playlist sync (`playlistItems.list`) | `/channels/onboarding`, `/dashboard`, `/pipeline` |
| `https://www.googleapis.com/auth/youtube.force-ssl` | Publishing creator-approved comment replies and video metadata updates | `/comments` moderation inbox & `/scripts` |
| `https://www.googleapis.com/auth/yt-analytics.readonly` | Ingesting views, watch time, retention curves, and traffic sources | `/analytics` & `/analytics/videos/:videoId` |

### 4.2 Quota Efficiency & Guardrail Evidence
- **1-Unit Sync Optimization:** Channel video sync paginates `playlistItems.list` (`1` quota unit/page) rather than `search.list` (`100` quota units/call).
- **Read-Through Redis Caching:** Channel metadata (`cache:channel:*`) and video metadata (`cache:video:*`) are cached in Redis to eliminate redundant read calls.
- **85% Circuit Breaker:** Non-upload reads/mutations shed cleanly when workspace daily quota hits `85%` (`8,500 / 10,000` default units), preserving reserved quota for scheduled `videos.insert` uploads.
- **Verification Screencast Checklist:** Record end-to-end flow showing Google OAuth consent screen (visible Client ID & requested scopes), channel connection, video draft upload, and HITL comment reply approval before posting.

---

## 5. Phased Production Rollout Plan

1. **Stage 1 — Internal Canary (Day 1–2):** Deploy `docker-compose.prod.yml` with staging/canary YouTube test channel; validate `/api/v1/health/ready`, Prometheus scraping (`/api/v1/health/metrics`), and `backup.sh` -> `restore.sh` drill.
2. **Stage 2 — Invite-Only Creator Beta (Week 1):** Onboard initial `PRO` workspaces; monitor `DeadLetterQueueSurge`, `ApiHigh5xxErrorRate`, and daily quota burn rates.
3. **Stage 3 — General Availability (Post-OAuth & Quota Approval):** Enable public signup after Google OAuth verification approval and quota extension confirmation.
