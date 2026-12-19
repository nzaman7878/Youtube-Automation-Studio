# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/agents/package.json packages/agents/package.json
COPY apps/api/package.json apps/api/package.json
RUN pnpm install --frozen-lockfile --filter @yt-studio/api...

FROM deps AS build
COPY packages/shared packages/shared
COPY packages/agents packages/agents
COPY apps/api apps/api
COPY tsconfig.base.json ./
RUN pnpm --filter @yt-studio/shared build \
  && pnpm --filter @yt-studio/agents build \
  && pnpm --filter @yt-studio/api build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S ytstudio && adduser -S ytstudio -G ytstudio
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/packages/agents ./packages/agents
COPY --from=build /app/apps/api ./apps/api
USER ytstudio
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4000/api/v1/health >/dev/null 2>&1 || exit 1
CMD ["node", "apps/api/dist/index.js"]
