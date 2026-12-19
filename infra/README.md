# Infrastructure Overview

This directory holds orchestration templates, Docker configurations, secrets documentation, and automation manifests:
- `docker/`: Multi-stage non-root Dockerfiles (`api.Dockerfile`, `worker.Dockerfile`, `web.Dockerfile`), MongoDB replica set init script, Redis `noeviction` config, and Compose validator (`validate-compose.mjs`).
- `secrets/`: Production Docker Compose / Swarm secret mount instructions (`*.txt` secret payloads are gitignored).
- `ci/`: GitHub Actions CI workflow validation (`validate-ci.mjs`).
- `n8n/`: Pre-configured n8n workflow blueprints, custom community nodes, and webhook integration definitions.

## Production Stack (`docker-compose.prod.yml`)
1. Generate all secret files listed in `infra/secrets/README.md`.
2. Configure `.env` / deployment variables (`CORS_ORIGIN`, `MONGODB_URI`, `N8N_HOST`, `N8N_WEBHOOK_URL`, `NEXT_PUBLIC_API_URL`).
3. Validate Compose & Dockerfiles:
   ```bash
   pnpm run test:compose
   ```
4. Build and boot production services:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
