# Build-Kontext ist das Repo-Root: docker build -f apps/api/Dockerfile .
FROM node:24.22.3-alpine3.24@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS base
WORKDIR /app

# Nur die Manifeste, damit der Installations-Layer im Cache bleibt
FROM base AS manifests
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared-types/package.json packages/shared-types/

# --legacy-peer-deps: sonst zieht better-auth optionale Peers (next, react, vitest) ins Bild
FROM manifests AS build
RUN npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund \
    --workspace=@printhive/api --workspace=@printhive/shared-types --include-workspace-root=false
COPY tsconfig.base.json ./
COPY packages/shared-types packages/shared-types
COPY apps/api apps/api
RUN npm run build -w packages/shared-types && npm run build -w apps/api

FROM manifests AS prod
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund \
    --workspace=@printhive/api --workspace=@printhive/shared-types --include-workspace-root=false \
    && mkdir -p apps/api/node_modules

# Ordnerstruktur wie im Repo: config.ts und migrate.ts rechnen mit relativen Pfaden
FROM base
ENV NODE_ENV=production UPLOAD_DIR=/uploads
COPY --from=prod /app/package.json ./
COPY --from=prod /app/node_modules node_modules
COPY --from=prod /app/apps/api/package.json apps/api/
COPY --from=prod /app/apps/api/node_modules apps/api/node_modules
COPY --from=prod /app/packages/shared-types/package.json packages/shared-types/
COPY --from=build /app/packages/shared-types/dist packages/shared-types/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/drizzle apps/api/drizzle
RUN mkdir /uploads && chown node:node /uploads
WORKDIR /app/apps/api
USER node
EXPOSE 5000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/api/v1/health', { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# node ist Prozess 1 und behandelt SIGTERM selbst. Migration: node dist/db/migrate.js
CMD ["node", "dist/index.js"]
