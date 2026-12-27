# syntax=docker/dockerfile:1.7
# Multi-stage production container for @kalrion/api (Cloud Run ready)

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app

# 1. Production-only dependencies (cached layer)
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contracts/package.json ./packages/contracts/
COPY apps/api/package.json ./apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --prod --frozen-lockfile --filter @kalrion/api...

# 2. Full deps + TypeScript build
FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY apps/api/package.json ./apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @kalrion/api...
COPY packages/contracts ./packages/contracts
COPY apps/api ./apps/api
RUN pnpm --filter @kalrion/contracts build && pnpm --filter @kalrion/api build

# 3. Minimal non-root runtime image preserving pnpm workspace symlink layout
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
WORKDIR /app

RUN addgroup -S kalrion && adduser -S kalrion -G kalrion
COPY --from=prod-deps --chown=kalrion:kalrion /app/node_modules ./node_modules
COPY --from=prod-deps --chown=kalrion:kalrion /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=prod-deps --chown=kalrion:kalrion /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=kalrion:kalrion /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=builder --chown=kalrion:kalrion /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder --chown=kalrion:kalrion /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder --chown=kalrion:kalrion /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=kalrion:kalrion /app/apps/api/drizzle ./apps/api/drizzle

USER kalrion
WORKDIR /app/apps/api
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
