# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
# OpenSSL: Prisma's migration engine needs it.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/* && corepack enable
WORKDIR /app

# Only manifests, so the downloaded packages stay cached while the code changes.
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/services/package.json packages/services/
COPY packages/sources/package.json packages/sources/
COPY apps/agent/package.json apps/agent/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/

FROM manifests AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm-store pnpm install --frozen-lockfile --store-dir /pnpm-store
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/api apps/api
COPY apps/worker apps/worker
RUN pnpm run build:libs && pnpm --filter @careerpilot/api --filter @careerpilot/worker run build

FROM build AS build-web
COPY apps/web apps/web
# Next.js writes the address of the API into its build.
RUN API_URL=http://api:4000 pnpm --filter @careerpilot/web run build

FROM manifests AS production-packages
RUN --mount=type=cache,id=pnpm,target=/pnpm-store pnpm install --prod --frozen-lockfile --store-dir /pnpm-store --filter "@careerpilot/api..." --filter "@careerpilot/worker..."

# One image for the API, the worker and the migrations.
FROM base AS server
ENV NODE_ENV=production EMBEDDINGS_CACHE=/models
COPY --from=production-packages /app ./
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/packages/db/prisma packages/db/prisma
COPY --from=build /app/packages/db/prisma.config.ts packages/db/
COPY --from=build /app/packages/services/dist packages/services/dist
COPY --from=build /app/packages/sources/dist packages/sources/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/worker/dist apps/worker/dist
RUN mkdir -p /models /app/private && chown node:node /models /app/private
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM node:24-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build-web --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build-web --chown=node:node /app/apps/web/.next/static apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
