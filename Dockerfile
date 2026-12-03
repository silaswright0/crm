FROM node:22.23.5-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV AUTH_SECRET=build-only-secret-not-used-at-runtime
ENV DATABASE_URL=postgres://placeholder:placeholder@127.0.0.1:5432/placeholder

RUN npm run build

# Runtime: only the standalone server Next traced, its static files, and the migrator.
# No source, no dev dependencies, and no root.
FROM node:22.23.5-bookworm-slim

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Docker sets HOSTNAME to the container id; the standalone server binds to it, so pin all interfaces.
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --from=build --chown=node:node /app/scripts/migrate.mjs ./scripts/migrate.mjs
# Next bundles the postgres client into the server chunks, so the migrator needs its own copy (no dependencies).
COPY --from=build --chown=node:node /app/node_modules/postgres ./node_modules/postgres

USER node

EXPOSE 3000

CMD ["sh", "-c", "node scripts/migrate.mjs && node server.js"]
