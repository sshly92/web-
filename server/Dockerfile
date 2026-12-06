FROM node:24-alpine AS check
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/ ./
RUN npm run typecheck

FROM node:24-alpine AS runtime
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=check /app/src ./src
COPY --from=check /app/scripts ./scripts
COPY --from=check /app/drizzle ./drizzle
USER node
EXPOSE 3000
CMD ["node", "src/server.ts"]
