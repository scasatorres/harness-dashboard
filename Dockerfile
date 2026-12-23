# The deployed (cloud) copy. It needs HARNESS_DASHBOARD_DATABASE_URL, HARNESS_DASHBOARD_INGEST_TOKEN,
# HARNESS_DASHBOARD_SESSION_SECRET, GOOGLE_CLIENT_ID and ALLOWED_EMAIL.
FROM node:24-slim AS web
WORKDIR /app
COPY . .
RUN npm ci && npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json config.json ./
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/web/package.json ./apps/web/
RUN npm ci --omit=dev --workspace @harness-dashboard/api --include-workspace-root && npm cache clean --force
COPY --from=web /app/apps/web/dist ./apps/web/dist
USER node
EXPOSE 4319
# Always cloud mode: without its variables it stops and says which one is missing.
CMD ["node", "--import", "tsx", "apps/api/src/start-cloud.ts"]
