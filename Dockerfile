FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV AUTH_SECRET=build-only-secret-not-used-at-runtime
ENV DATABASE_URL=postgres://placeholder:placeholder@127.0.0.1:5432/placeholder

RUN npm run build

FROM node:22-bookworm-slim

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

COPY --from=build /app /app

EXPOSE 3000

CMD ["sh", "-c", "node scripts/migrate.mjs && npm start"]
