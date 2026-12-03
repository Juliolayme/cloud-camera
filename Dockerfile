# syntax=docker/dockerfile:1
# Production image: Next.js standalone server + ffprobe for post-upload validation.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Build-time placeholders: real values are injected at runtime via env vars.
ENV R2_ACCOUNT_ID=build R2_ACCESS_KEY_ID=build R2_SECRET_ACCESS_KEY=build R2_BUCKET=build \
    SESSION_SECRET=build-placeholder-build-placeholder-build-placeholder APP_ORIGIN=http://localhost:3000
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/data /var/tmp/cloud-camera && chown -R node:node /app /var/tmp/cloud-camera
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/app/data/cloud-camera.db VALIDATION_TMP_DIR=/var/tmp/cloud-camera FFPROBE_PATH=ffprobe
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Operator scripts (create-user, cleanup, validate) need tsx + sources.
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/lib ./lib
COPY --from=build --chown=node:node /app/tsconfig.json ./tsconfig.json
COPY --from=deps --chown=node:node /app/node_modules/tsx ./node_modules/tsx
COPY --from=deps --chown=node:node /app/node_modules/get-tsconfig ./node_modules/get-tsconfig
COPY --from=deps --chown=node:node /app/node_modules/resolve-pkg-maps ./node_modules/resolve-pkg-maps
COPY --from=deps --chown=node:node /app/node_modules/esbuild ./node_modules/esbuild
COPY --from=deps --chown=node:node /app/node_modules/@esbuild ./node_modules/@esbuild
USER node
EXPOSE 3000
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/auth/me').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
