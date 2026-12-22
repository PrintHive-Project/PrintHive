# Build-Kontext ist das Repo-Root: docker build -f apps/web/Dockerfile .
FROM node:24.22.3-alpine3.24@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
# Nur die Manifeste, damit der Installations-Layer im Cache bleibt
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared-types/package.json packages/shared-types/
RUN npm ci --ignore-scripts --no-audit --no-fund \
    --workspace=@printhive/web --workspace=@printhive/shared-types --include-workspace-root=false
COPY tsconfig.base.json ./
COPY packages/shared-types packages/shared-types
COPY apps/web apps/web
# Leer (nicht ungesetzt): der Browser ruft relativ /api/v1 auf, im Bild steht kein Hostname
ENV NEXT_PUBLIC_API_URL="" NEXT_OUTPUT=standalone
RUN npm run build -w packages/shared-types && npm run build -w apps/web

# standalone bringt nur die zur Laufzeit gebrauchten Pakete mit
FROM base
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static apps/web/.next/static
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/', { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web/server.js"]
