# Testing Strategy & Verification Matrix

**Document Version:** 1.1.0  
**Related Documents:** [DEBUGGING.md](DEBUGGING.md) · [FEATURE_DEVELOPMENT.md](FEATURE_DEVELOPMENT.md) · [SETUP.md](SETUP.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [API.md](API.md)

---

## 1. Testing Pyramid & Coverage Policy

Every feature, bug fix, and infrastructure change in YouTube Automation Studio is validated across six complementary layers:

1. **Unit & Contract Tests (`Vitest`):** Domain validators, encryption helpers, RBAC permission matrices, AI agent pipelines, BullMQ worker processors, n8n custom node execution, MCP server tools, and React components (`@testing-library/react`).
2. **Code Coverage Enforcement (`@vitest/coverage-v8`):** Every workspace package enforces `>= 85%` statement and line coverage via `pnpm run test:coverage` (`vitest.config.ts` / `vitest.config.mts`).
3. **Database & API Integration Tests (`MongoMemoryServer`):** Real Mongoose schema/index/transaction tests (`apps/api/src/__tests__/integration-db-repositories.test.ts`) and full Express HTTP multi-tenant workflows (`apps/api/src/__tests__/integration-api-flows.test.ts`) executed via `pnpm run test:integration`.
4. **End-to-End Browser Tests (`Playwright`):** Real browser navigation, auth login/workspace switching, pipeline & queue interactions, and responsive accessibility checks (`apps/web/e2e/critical-flows.spec.ts`, `apps/web/playwright.config.ts`) via `pnpm run test:e2e`.
5. **Quota, Rate-Limit & Worker Stress Tests:** Concurrent throughput, sliding-window rate limits, YouTube API quota circuit-breaker trip (`85%`), and BullMQ queue load assertions (`apps/api/src/__tests__/stress-load-quota.test.ts`) via `pnpm run test:stress`.
6. **Security, Documentation & Infrastructure Gateways:** Automated security regression checks (`apps/api/src/__tests__/security-audit-review.test.ts`), dependency CVE auditing (`pnpm run audit:security`), Compose/CI config validation (`test:compose`, `test:ci`), and Markdown cross-link integrity (`test:docs`, `docs-integrity.test.tsx`, `docs-features.test.tsx`).

---

## 2. Verification Commands Reference

All test commands expect `NODE_ENV=test` (in PowerShell: `$env:NODE_ENV='test'; pnpm run ...`):

| Command | Scope | What It Verifies |
| :--- | :--- | :--- |
| `pnpm run test` | All 7 packages | Runs all Vitest unit, contract, integration, stress, security, and doc-integrity suites |
| `pnpm run test:coverage` | All 7 packages | Runs Vitest with V8 coverage thresholds (`>= 85%` lines/statements per package) |
| `pnpm run test:integration` | `@yt-studio/api` | Runs `MongoMemoryServer` repository & end-to-end API route integration suites |
| `pnpm run test:stress` | `@yt-studio/api` | Runs quota circuit-breaker, rate-limit burst, and BullMQ concurrency stress tests |
| `pnpm run test:e2e` | `@yt-studio/web` | Runs Playwright Chromium specs in `apps/web/e2e/critical-flows.spec.ts` |
| `pnpm run audit:security` | Monorepo root | Runs `pnpm audit --audit-level=critical` against lockfile overrides |
| `pnpm run test:compose` | `infra/` | Validates `docker-compose.yml` structure, healthchecks, and service hardening |
| `pnpm run test:ci` | `.github/` | Validates GitHub Actions CI/CD workflow YAML and job dependencies |
| `pnpm run test:docs` | `docs/` | Validates Markdown formatting and documentation link consistency |
| `pnpm run lint` | All 7 packages | Runs ESLint / Next.js lint checks across TypeScript & TSX sources |
| `pnpm run type-check` | All 7 packages | Runs `tsc --noEmit` strict type-checking across all workspaces |
| `pnpm run build` | All 7 packages | Compiles TypeScript packages and Next.js production bundle |

> **Turbo Caching Note for Documentation Edits:** When editing files in `docs/*.md`, Turbo may cache `@yt-studio/web:test`. Always run `pnpm --filter @yt-studio/web test` directly after documentation updates to force fresh execution of `docs-integrity.test.tsx` and `docs-features.test.tsx`.

---

## 3. Workspace Package Test Matrix

| Package | Primary Test Focus | Config & Runner |
| :--- | :--- | :--- |
| `@yt-studio/shared` | Zod schemas, RBAC permissions, AES-256-GCM encryption, queue topology contracts, YouTube quota weights | `packages/shared/vitest.config.ts` |
| `@yt-studio/mcp-server` | MCP tool registration, Zod input validation, stdio/JSON-RPC resource & tool handlers | `packages/mcp-server/vitest.config.ts` |
| `@yt-studio/n8n-nodes` | Custom YouTube Studio n8n node credentials, trigger/action execution, HMAC signature verification | `packages/n8n-nodes/vitest.config.ts` |
| `@yt-studio/agents` | Gemini/OpenAI provider abstraction, viral research, scriptwriter, SEO optimizer, thumbnail orchestrator | `packages/agents/vitest.config.ts` |
| `@yt-studio/worker` | BullMQ worker lifecycle, retry/backoff policies, DLQ archiving, sliding-window queue metrics | `apps/worker/vitest.config.ts` |
| `@yt-studio/api` | Auth/JWT/RBAC, multi-tenant routes, SSE bus, `MongoMemoryServer` integration, stress & security regression | `apps/api/vitest.config.ts` |
| `@yt-studio/web` | App Router pages, Zustand/TanStack hooks, UI components, doc-integrity/features, Playwright E2E | `apps/web/vitest.config.ts` & `playwright.config.ts` |

---

## 4. Integration, Stress & E2E Execution Details

### 4.1 `MongoMemoryServer` Integration Suites
- Located in `apps/api/src/__tests__/integration-db-repositories.test.ts` and `apps/api/src/__tests__/integration-api-flows.test.ts`.
- Boots an ephemeral in-memory MongoDB replica set so Mongoose transactions (`BaseRepository.withTransaction`), unique compound indexes, TTL indexes, and workspace-scoped queries run against real MongoDB wire semantics without requiring external Docker containers.

### 4.2 Playwright E2E Suites
- Configured in `apps/web/playwright.config.ts` targeting `apps/web/e2e/critical-flows.spec.ts`.
- Install browser binaries once per machine before running locally:
  ```bash
  pnpm --filter @yt-studio/web exec playwright install chromium
  ```

### 4.3 Security Audit & Regression Policy
- `apps/api/src/__tests__/security-audit-review.test.ts` verifies:
  - `.gitignore` excludes `.env*` secrets and `.env.example` contains placeholder-only values.
  - AES-256-GCM token encryption rejects tampered ciphertext or auth tags.
  - Express disables `x-powered-by` and enforces Helmet headers, CORS origins, and CSRF origin checks.
  - `docker-compose.yml` enforces `no-new-privileges:true` and n8n `NODES_EXCLUDE` sandboxing.
- `pnpm-workspace.yaml` pins transitive security `overrides` (`cross-spawn`, `mongodb`, `semver`, `minimatch`), audited via `pnpm run audit:security`.

---

## 5. Pre-Merge Verification Checklist

Before declaring any phase complete or opening a pull request:
1. Run `$env:NODE_ENV='test'; pnpm run audit:security && pnpm run test:compose && pnpm run test:ci`
2. Run `$env:NODE_ENV='test'; pnpm run lint && pnpm run type-check && pnpm run build`
3. Run `$env:NODE_ENV='test'; pnpm run test && pnpm run test:coverage`
4. If `docs/*.md` changed, run `$env:NODE_ENV='test'; pnpm --filter @yt-studio/web test`
5. Ensure `git status` contains zero `.env` files, temporary test artifacts, or untracked build outputs.
