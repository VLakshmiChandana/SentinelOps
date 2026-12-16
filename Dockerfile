FROM node:20-alpine AS base
RUN apk add --no-cache python3 make g++

FROM base AS deps
WORKDIR /app
COPY package.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm --prefix server install && npm --prefix client install

FROM deps AS builder
WORKDIR /app
COPY server ./server
COPY client ./client
RUN npm --prefix server run build && npm --prefix client run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
ENV HOST=0.0.0.0

RUN addgroup -S sentinel && adduser -S sentinel -G sentinel
COPY --from=deps /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/src/db/migrations ./server/dist/db/migrations
COPY --from=builder /app/server/src/db/datasets ./server/dist/db/datasets
COPY --from=builder /app/client/dist ./client/dist
RUN mkdir -p /app/data && chown -R sentinel:sentinel /app

USER sentinel
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/health || exit 1

CMD ["sh", "-c", "node server/dist/db/migrate.js && node server/dist/index.js"]
