# Testing Strategy & Verification Matrix

**Document Version:** 1.0.0  
**Related Documents:** [DEBUGGING.md](DEBUGGING.md) · [FEATURE_DEVELOPMENT.md](FEATURE_DEVELOPMENT.md) · [SETUP.md](SETUP.md)

---

## 1. Testing Pyramid & Toolchain

| Layer | Framework / Tools | Scope & Location |
| :--- | :--- | :--- |
| **Shared Contracts** | Vitest | `packages/shared/src/**/*.test.ts` — Zod env validation & domain constraints |
| **API & Persistence** | Vitest + Supertest | `apps/api/src/__tests__/*.test.ts` — Express middlewares, errors, Mongoose plugins, repositories |
| **Frontend UI & Docs** | Vitest + React Testing Library + jsdom | `apps/web/src/__tests__/*.test.tsx` — Routing, theme toggle, Markdown/Mermaid, search, TOC |
| **Infrastructure & CI** | Node YAML Validators | `infra/docker/validate-compose.mjs` & `infra/ci/validate-ci.mjs` |
| **E2E & API Mocking** | Playwright + MSW (Phase 101) | Critical OAuth, Kanban pipeline, upload, and moderation flows |

---

## 2. Running Verification Commands

```powershell
# Run all unit & component tests across the monorepo
pnpm run test

# Run package-specific suites
pnpm --filter @yt-studio/shared test
pnpm --filter @yt-studio/api test
pnpm --filter @yt-studio/web test

# Validate Docker Compose & GitHub Actions CI configs
pnpm run test:compose
pnpm run test:ci

# Full CI-equivalent quality gate
pnpm run lint && pnpm run type-check && pnpm run test && pnpm run build
```

---

## 3. Current Suite Coverage Summary

- **Shared Package (`24 tests`):**
  - `config.test.ts`: Defaults, numeric coercion, 32-char JWT secret minimums, 64-hex AES-256-GCM key validation, MongoDB URI checks, descriptive `ConfigValidationError` formatting.
  - `domain-schemas.test.ts`: User, Workspace slug, Channel ID regex, Video title/description/tag limits, AI audit cost/tokens, Comment `PENDING_APPROVAL` defaults, A/B testing, Audit logs, and n8n webhooks.
- **API Service (`18 tests`):**
  - `app.test.ts`: Health metrics, `/health` redirect, `X-Request-Id` preservation, 404 envelope, `AppError` / `QuotaExceededError` / `ZodError` / malformed JSON / 500 error handling.
  - `database.test.ts`: `DatabaseConnection` singleton state, `toJSONPlugin` secret stripping, `softDeletePlugin` lifecycle, `BaseRepository` interface, live DB health reflection.
- **Web Application (`22+ tests`):**
  - `docs-shell.test.tsx`, `markdown-renderer.test.tsx`, `docs-navigation.test.tsx`, `docs-features.test.tsx`, and Docs link integrity suite.
