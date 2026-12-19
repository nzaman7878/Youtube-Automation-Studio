# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/agents/package.json packages/agents/package.json
COPY apps/worker/package.json apps/worker/package.json
RUN pnpm install --frozen-lockfile --filter @yt-studio/worker...

FROM deps AS build
COPY packages/shared packages/shared
COPY packages/agents packages/agents
COPY apps/worker apps/worker
COPY tsconfig.base.json ./
RUN pnpm --filter @yt-studio/shared build \
  && pnpm --filter @yt-studio/agents build \
  && pnpm --filter @yt-studio/worker build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S ytstudio && adduser -S ytstudio -G ytstudio
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/packages/agents ./packages/agents
COPY --from=build /app/apps/worker ./apps/worker
USER ytstudio
CMD ["node", "apps/worker/dist/index.js"]
