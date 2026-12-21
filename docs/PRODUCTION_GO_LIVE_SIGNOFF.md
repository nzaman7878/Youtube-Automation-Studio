# Production Go-Live Signoff Checklist

**Document Version:** 1.1.0  
**Release Gate:** Phase 110 Final Verification  
**Related Documents:** [PRODUCTION_LAUNCH_ROADMAP.md](PRODUCTION_LAUNCH_ROADMAP.md) · [TESTING.md](TESTING.md) · [DEBUGGING.md](DEBUGGING.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)

---

## 1. Automated Engineering & CI Gates (Verified in Release Build)

Run the full pre-release verification pipeline prior to tagging a production release:

```bash
NODE_ENV=test pnpm run test:backup
NODE_ENV=test pnpm run test:compose
NODE_ENV=test pnpm run test:ci
NODE_ENV=test pnpm run audit:security
NODE_ENV=test pnpm run lint
NODE_ENV=test pnpm run type-check
NODE_ENV=test pnpm run build
NODE_ENV=test pnpm run test
NODE_ENV=test pnpm run test:coverage
NODE_ENV=test pnpm --filter @yt-studio/web test
```

- [x] **7-Package Build & Strict Type Safety:** `lint`, `type-check`, and `build` pass across `@yt-studio/shared`, `@yt-studio/mcp-server`, `@yt-studio/n8n-nodes`, `@yt-studio/agents`, `@yt-studio/worker`, `@yt-studio/api`, and `@yt-studio/web`.
- [x] **Coverage, Integration & Stress Suites:** `>= 85%` V8 statement/line coverage enforced (`test:coverage`), `MongoMemoryServer` API+DB integration tests green (`test:integration`), Playwright E2E critical flows (`test:e2e`), and API/Worker load & quota stress tests (`test:stress`).
- [x] **Security & Dependency Audit:** `pnpm run audit:security` reports zero critical CVEs; `security-audit-review.test.ts` passes (AES-256-GCM tamper detection, Helmet/CORS/CSRF, n8n `NODES_EXCLUDE` & `no-new-privileges:true`).
- [x] **Infrastructure, Monitoring & DR Validators:** `test:compose` (`docker-compose.yml`, `docker-compose.prod.yml`, non-root Dockerfiles), `test:ci`, and `test:backup` (`backup.sh`, `restore.sh`, `DISASTER_RECOVERY.md`) pass.
- [x] **Documentation Integrity:** All 15 docs in `docs/` match `DOCS_REGISTRY` and cross-link cleanly (`docs-integrity.test.tsx`, `docs-navigation.test.tsx`, `docs-features.test.tsx`).

---

## 2. Host Secrets, Cryptography & Security Cutover (Operator Gate)

- [ ] `infra/secrets/*.txt` populated with unique production random values (`openssl rand -hex 32`) for `redis_password`, `jwt_access_secret`, `jwt_refresh_secret`, `token_encryption_key_hex`, `n8n_encryption_key`, `n8n_webhook_secret`, `n8n_api_key`, `google_client_secret`, and `gemini_api_key`.
- [ ] `assertProductionSecrets(loadConfig())` passes with `NODE_ENV=production` and an explicit non-wildcard `CORS_ORIGIN`.
- [ ] Pino structured log redaction verified active; zero plaintext secrets or OAuth tokens in container stdout logs.
- [ ] `N8N_SECURE_COOKIE=true`, `N8N_PROTOCOL=https`, and `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` confirmed in production environment.

---

## 3. YouTube API Compliance, Billing & Quota Safety (Operator Gate)

- [ ] Privacy Policy, Terms of Service, and Google API Limited Use disclosure published (see [PRODUCTION_LAUNCH_ROADMAP.md](PRODUCTION_LAUNCH_ROADMAP.md)).
- [ ] Google OAuth App Verification approved for `youtube.upload`, `youtube.readonly`, `youtube.force-ssl`, and `yt-analytics.readonly`.
- [ ] Daily quota tracker and **85% circuit breaker** active; upload budget preserved ahead of scheduled releases.
- [ ] Human-in-the-loop (`PENDING_APPROVAL`) gate verified enabled on AI comment reply workflows.
- [ ] `/api/v1/billing/plans`, `/api/v1/billing/usage`, and `/api/v1/billing/plan` verified enforcing tier entitlements (`STARTER`, `PRO`, `AGENCY`, `ENTERPRISE`).

---

## 4. Monitoring, Backups & Disaster Recovery Cutover (Operator Gate)

- [ ] `GET /api/v1/health/live` and `GET /api/v1/health/ready` returning `200` on production load balancer.
- [ ] Prometheus scraping `/api/v1/health/metrics` and `/api/v1/jobs/metrics` with `alert-rules.yml` loaded (`MongoDisconnected`, `ApiHigh5xxErrorRate`, `ApiHighMemoryUsage`, `DeadLetterQueueSurge`).
- [ ] MongoDB replica set (`rs0`) oplog backups (`infra/backup/backup.sh`) scheduled and one full `restore.sh --confirm-restore` drill verified against staging.
- [ ] Redis `appendonly yes` and `maxmemory-policy noeviction` active in production `redis.conf`.

---

## 5. Final Release Signoff Matrix

| Role | Verification Scope | Status | Approver & Timestamp |
| :--- | :--- | :---: | :--- |
| **Principal Architect** | Architecture parity, 110/110 phase completion, CI & coverage gates | Ready | _Pending cutover signoff_ |
| **Security Lead** | Secrets provisioning, AES-256-GCM key hygiene, CVE audit, n8n sandboxing | Ready | _Pending host secrets check_ |
| **Operations / SRE** | `docker-compose.prod.yml` health, Prometheus alerts, backup/restore drill | Ready | _Pending cutover drill_ |
| **Product / Compliance** | Google OAuth verification, YouTube API ToS & Limited Use disclosures | Ready | _Pending Google approval_ |
