FROM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/schema/package.json packages/schema/
COPY packages/content/package.json packages/content/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# better-sqlite3 ships prebuilt binaries, so no install scripts (and no compiler) are needed
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build
# The only dependency that isn't bundled: it contains a native module
RUN npm install --prefix /runtime --ignore-scripts --no-audit --no-fund \
  "better-sqlite3@$(node -p "require('better-sqlite3/package.json').version")"

FROM node:24-slim
ENV NODE_ENV=production DATA_DIR=/data BACKUP_DIR=/backups WEB_DIR=/app/web MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /runtime/node_modules ./node_modules
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/migrations ./migrations
COPY --from=build /src/apps/web/dist ./web
RUN echo '{"type":"module"}' > package.json && mkdir /data /backups && chown node:node /data /backups
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
