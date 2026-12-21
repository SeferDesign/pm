ARG NODE_VERSION_MAJOR=26
ARG BUILD_ENV=prod

# Shared base for every stage so local and production run the same runtime.
FROM node:${NODE_VERSION_MAJOR}-bookworm-slim AS node-base
ARG BUILD_ENV
ARG TZ
RUN apt-get update \
	&& DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tzdata \
	&& rm -rf /var/lib/apt/lists/*
ENV BUILD_ENV=${BUILD_ENV} \
	NODE_ENV=production \
	TZ=${TZ} \
	NEXT_PUBLIC_TIMEZONE=${TZ} \
	NPM_CONFIG_UPDATE_NOTIFIER=false \
	NPM_CONFIG_FUND=false
WORKDIR /app
COPY docker/api-entrypoint.sh /usr/local/bin/pm-entrypoint.sh
RUN chmod +x /usr/local/bin/pm-entrypoint.sh

# Dependency layer: cached until a manifest changes.
FROM node-base AS deps
COPY package.json package-lock.json .npmrc ./
COPY api/package.json ./api/package.json
COPY web/package.json ./web/package.json
COPY mcp/package.json ./mcp/package.json
RUN --mount=type=cache,target=/root/.npm \
	npm ci --include=dev --no-audit --no-fund

# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------

FROM node-base AS api-local
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json .npmrc ./
COPY api ./api
COPY mcp ./mcp
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/pm-entrypoint.sh"]
CMD ["node", "--watch", "api/src/server.js"]

FROM node-base AS api-production
COPY package.json package-lock.json .npmrc ./
COPY api/package.json ./api/package.json
COPY web/package.json ./web/package.json
COPY mcp/package.json ./mcp/package.json
RUN --mount=type=cache,target=/root/.npm \
	npm ci --omit=dev --workspace @seferpm/api --workspace @seferpm/mcp --include-workspace-root --no-audit --no-fund
COPY api ./api
COPY mcp ./mcp
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/pm-entrypoint.sh"]
CMD ["node", "api/src/server.js"]

# ---------------------------------------------------------------------------
# Web (Next.js)
# ---------------------------------------------------------------------------

FROM node-base AS web-local
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json .npmrc ./
COPY web ./web
WORKDIR /app/web
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/pm-entrypoint.sh"]
# Invoked directly rather than through npm so Next.js receives container signals.
CMD ["node", "/app/node_modules/next/dist/bin/next", "dev", "--hostname", "0.0.0.0"]

# The build needs only the web app's own packages (dev ones included), not the API's, the MCP server's or the lint tools'.
FROM node-base AS web-deps
COPY package.json package-lock.json .npmrc ./
COPY api/package.json ./api/package.json
COPY web/package.json ./web/package.json
COPY mcp/package.json ./mcp/package.json
RUN --mount=type=cache,target=/root/.npm \
	npm ci --include=dev --workspace @seferpm/web --no-audit --no-fund

FROM web-deps AS web-builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY web ./web
WORKDIR /app/web
RUN --mount=type=cache,target=/app/web/.next/cache \
	npm run build

FROM node-base AS web-production
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc ./
COPY api/package.json ./api/package.json
COPY web/package.json ./web/package.json
COPY mcp/package.json ./mcp/package.json
RUN --mount=type=cache,target=/root/.npm \
	npm ci --omit=dev --workspace @seferpm/web --include-workspace-root --no-audit --no-fund
COPY web ./web
COPY --from=web-builder /app/web/.next ./web/.next
WORKDIR /app/web
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/pm-entrypoint.sh"]
CMD ["node", "/app/node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]
