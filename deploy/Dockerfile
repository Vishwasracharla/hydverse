# One image holds the web page, the server and the map, so they always match.
FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app
RUN corepack enable pnpm
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY apps/voice/package.json apps/voice/
COPY packages/sim/package.json packages/sim/
COPY packages/protocol/package.json packages/protocol/

FROM base AS web
RUN pnpm install --frozen-lockfile
COPY . .
RUN test -f apps/web/public/maps/hyd-bridge/manifest.json || (echo "Run pnpm map:build first." && exit 1)
ARG BUILD_ID
ENV BUILD_ID=$BUILD_ID
RUN pnpm build

FROM base AS server
RUN pnpm install --frozen-lockfile --prod --filter "@hydverse/server..."
COPY apps/server/src apps/server/src
COPY apps/voice/src apps/voice/src
COPY packages packages
COPY tools/build-info.mjs tools/
COPY --from=web /app/apps/web/dist apps/web/dist
RUN mkdir -p apps/web/public && ln -s ../dist/maps apps/web/public/maps && mkdir /reports && chown node /reports
ARG BUILD_ID
ENV BUILD_ID=$BUILD_ID NODE_ENV=production REPORTS_DIR=/reports
USER node
WORKDIR /app/apps/server
# Node runs directly, so it receives the stop signal and can warn players.
CMD ["node", "--import", "tsx", "src/main.ts"]
