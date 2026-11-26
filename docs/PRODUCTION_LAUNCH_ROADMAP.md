# Production Launch Roadmap

**Document Version:** 1.0.0  
**Related Documents:** [PRODUCTION_GO_LIVE_SIGNOFF.md](PRODUCTION_GO_LIVE_SIGNOFF.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [PRD.md](PRD.md)

---

## 1. Pre-Production Milestones (Phases 99–110)

| Milestone | Scope | Verification Gate |
| :--- | :--- | :--- |
| **Quality Hardening (99–104)** | Unit/integration coverage, Playwright E2E, quota stress tests, dependency audit | Green CI + zero critical CVEs |
| **Production Infra (105)** | Managed MongoDB Atlas replica set, TLS Redis cluster, isolated n8n container, KMS/Secrets Manager | Zero plaintext `.env` secrets on hosts |
| **Observability & DR (106–107)** | Centralized Pino log aggregation, alerting on DLQ spikes & 5xx errors, automated PITR backups | Tested backup restore drill |
| **Billing & Limits (108)** | Plan enforcement (`STARTER`, `PRO`, `AGENCY`, `ENTERPRISE`) for channels, seats, and AI tokens | Verified tier limit gates |
| **Legal & YouTube Audit (109–110)** | Privacy Policy, ToS, Google OAuth app verification, YouTube API quota increase application | Approved Google OAuth & Go-Live signoff |

---

## 2. YouTube API Services Compliance & Quota Audit Prep

Before requesting a YouTube Data API quota increase above the default **10,000 units/day**:
1. **Google OAuth App Verification:** Publish verified Privacy Policy, Terms of Service, and OAuth consent screen screencast demonstrating exact scope usage (`youtube.upload`, `youtube.readonly`, `youtube.force-ssl`, `yt-analytics.readonly`).
2. **Quota Architecture Evidence:** Present Redis atomic quota budgeting, 85% circuit breaker protection, `playlistItems.list` optimization (`1` unit vs `100`-unit search), and metadata caching strategy.
3. **Policy Compliance Proof:** Demonstrate human-in-the-loop approval gates (`PENDING_APPROVAL`) for AI-drafted comment replies and absence of any artificial engagement features.
