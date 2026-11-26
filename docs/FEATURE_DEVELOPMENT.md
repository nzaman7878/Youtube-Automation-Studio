# Feature Development & Engineering Guide

**Document Version:** 1.0.0  
**Related Documents:** [ARCHITECTURE.md](ARCHITECTURE.md) · [DESIGN.md](DESIGN.md) · [TESTING.md](TESTING.md) · [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)

---

## 1. End-to-End Feature Workflow

Every new capability in YT Automation Studio follows a strict full-stack contract anchored by `@yt-studio/shared`:

```mermaid
flowchart LR
    Schema["1. Zod Schema<br/>(@yt-studio/shared)"] --> Model["2. Mongoose Model &<br/>BaseRepository"]
    Model --> Service["3. Service &<br/>Quota/RBAC Checks"]
    Service --> Controller["4. Controller &<br/>Express Route"]
    Controller --> Worker["5. BullMQ Job /<br/>LangGraph Agent"]
    Controller --> UI["6. React + Stitch UI<br/>(@yt-studio/web)"]
```

### 1.1 Implementation Checklist per Feature
1. **Shared Contracts (`packages/shared/src/schemas/`):** Define Zod schemas and inferred TypeScript types first. Enforce YouTube API constraints (e.g. 100-char title, 5,000-char description, 500-char tags) at the schema layer.
2. **Persistence (`apps/api/src/`):** Apply `toJSONPlugin` and `softDeletePlugin` to new Mongoose schemas and extend `BaseRepository<T>`.
3. **API Layer (`apps/api/src/`):** Keep controllers thin (`sendSuccess`, `sendCreated`), place business logic and transactions in services, and throw typed `AppError` subclasses (`NotFoundError`, `ForbiddenError`, `QuotaExceededError`).
4. **Async & AI (`apps/worker/`, `packages/agents/`):** Offload long-running media or LLM work to BullMQ queues with idempotency keys and record `AIGenerationAudit` cost/token telemetry.
5. **Frontend (`apps/web/src/`):** Match Google Stitch exports and Studio Obsidian CSS variables defined in [DESIGN.md](DESIGN.md). Never fall back to generic unstyled templates.

---

## 2. TypeScript & Code Quality Standards

- **Strict Compiler Mode (`tsconfig.base.json`):** `strict: true`, `noImplicitAny: true`, `noUncheckedIndexedAccess: true`, `noUnusedLocals: true`.
- **Zero `any` Policy:** `@typescript-eslint/no-explicit-any` is set to `error` in `eslint.config.mjs`.
- **No Duplicated Logic:** Extract shared utilities rather than duplicating validation, transforms, or error envelopes across services.
- **Verification Gate:** Every phase concludes with clean `pnpm run lint`, `pnpm run type-check`, `pnpm run test`, and `pnpm run build`, plus an updated status in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
