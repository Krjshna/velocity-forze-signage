# Velocity Forze Digital Signage: one container serves the API, the dashboard (/app/) and the player (/player/).
FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app

# Install dependencies first (better layer caching).
COPY platform/package.json platform/package-lock.json ./
COPY platform/apps/api/package.json apps/api/
COPY platform/apps/dashboard/package.json apps/dashboard/
COPY platform/apps/player-web/package.json apps/player-web/
COPY platform/packages/shared/package.json packages/shared/
COPY platform/packages/renderer/package.json packages/renderer/
RUN npm ci

# Copy the source and build the dashboard and the player.
COPY platform/ ./
RUN npm run build

# Cloud defaults. Set VF_APP_SECRET in the hosting provider. Mount a persistent volume at /data.
ENV PORT=8080 \
    HOST=0.0.0.0 \
    VF_COOKIE_SECURE=true \
    VF_TRUST_PROXY=true \
    VF_DATA_DIR=/data/data \
    VF_STORAGE_DIR=/data/storage
EXPOSE 8080

CMD ["node", "apps/api/src/server.ts"]
